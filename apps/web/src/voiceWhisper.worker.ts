// Whisper inference, off the main thread. Loaded only after the user agrees to the
// model download. Audio arrives as 16 kHz mono samples and never leaves this worker.

import { env, pipeline } from '@huggingface/transformers';

export type WhisperRequest =
  | { type: 'load'; id: number; model: string }
  | {
      type: 'transcribe';
      id: number;
      model: string;
      audio: Float32Array;
      /** Two-letter code for multilingual models, omitted for English-only ones. */
      language: string | undefined;
    };

export type WhisperResponse =
  | { type: 'progress'; id: number; fraction: number }
  | { type: 'done'; id: number; text: string }
  | { type: 'error'; id: number; message: string };

type Asr = ((
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{ text: string } | { text: string }[]>) & { dispose?: () => Promise<void> };

// The declared return type of `pipeline` is a union too large for the compiler.
const createPipeline = pipeline as unknown as (
  task: string,
  model: string,
  options: Record<string, unknown>,
) => Promise<Asr>;

interface ProgressEvent {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
}

// Models come from the Hugging Face Hub and are kept in the browser's Cache Storage.
env.allowLocalModels = false;
env.useBrowserCache = true;

// Leave at least half of the cores to the page. Without cross-origin isolation the
// runtime uses one thread whatever this says.
const wasm = env.backends?.onnx?.wasm;
if (wasm) {
  // Let the bundled runtime resolve its own Vite asset, without a CDN.
  delete wasm.wasmPaths;
  wasm.numThreads = Math.max(1, Math.min(3, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
}

let loaded: { model: string; asr: Asr } | null = null;
let queue: Promise<void> = Promise.resolve();

function reply(message: WhisperResponse): void {
  (self as unknown as { postMessage(message: WhisperResponse): void }).postMessage(message);
}

async function ensureModel(model: string, id: number): Promise<Asr> {
  if (loaded?.model === model) return loaded.asr;
  if (loaded) {
    await loaded.asr.dispose?.();
    loaded = null;
  }

  const files = new Map<string, { loaded: number; total: number }>();
  let best = 0;
  const asr = await createPipeline('automatic-speech-recognition', model, {
    device: 'wasm',
    dtype: 'q8',
    progress_callback: (event: ProgressEvent) => {
      if (event.status !== 'progress' || !event.file || !event.total) return;
      files.set(event.file, { loaded: event.loaded ?? 0, total: event.total });
      let done = 0;
      let total = 0;
      for (const file of files.values()) {
        done += file.loaded;
        total += file.total;
      }
      const fraction = total > 0 ? done / total : 0;
      if (fraction > best) {
        best = fraction;
        reply({ type: 'progress', id, fraction });
      }
    },
  });
  loaded = { model, asr };
  return asr;
}

async function transcribe(asr: Asr, audio: Float32Array, language?: string): Promise<string> {
  const base = { chunk_length_s: 30, stride_length_s: 5, return_timestamps: false };
  let output: { text: string } | { text: string }[];
  if (language) {
    try {
      output = await asr(audio, { ...base, language, task: 'transcribe' });
    } catch {
      // A language Whisper does not know by that code: let the model decide.
      output = await asr(audio, base);
    }
  } else {
    output = await asr(audio, base);
  }
  const parts = Array.isArray(output) ? output : [output];
  return parts.map((part) => part.text).join(' ');
}

async function handle(request: WhisperRequest): Promise<void> {
  try {
    const asr = await ensureModel(request.model, request.id);
    const text = request.type === 'transcribe' ? await transcribe(asr, request.audio, request.language) : '';
    reply({ type: 'done', id: request.id, text });
  } catch (error) {
    reply({
      type: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

self.addEventListener('message', (event: MessageEvent<WhisperRequest>) => {
  // One job at a time: a second model load or inference would double the memory in use.
  queue = queue.then(() => handle(event.data));
});

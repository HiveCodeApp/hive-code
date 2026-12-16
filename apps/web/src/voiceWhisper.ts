// Main-thread side of in-browser Whisper: consent, microphone capture and the worker.
// Nothing here sends audio anywhere. The only network use is the one-time model and
// runtime download, which starts only after `grantWhisperConsent()`.

import type { WhisperRequest, WhisperResponse } from './voiceWhisper.worker';

/** Longest single recording. Two minutes of 16 kHz mono audio is about 8 MB. */
export const WHISPER_MAX_SECONDS = 120;
/** Approximate one-time download: quantized model plus the WebAssembly runtime. */
export const WHISPER_DOWNLOAD_MB = 65;

const SAMPLE_RATE = 16_000;
const CONSENT_KEY = 'hive.voice.whisperConsent';
const MODEL_CACHE = 'transformers-cache';
const IDLE_UNLOAD_MS = 5 * 60_000;

export interface WhisperModel {
  id: string;
  /** Language hint for multilingual models. */
  language?: string;
}

export function whisperModelFor(lang: string): WhisperModel {
  const code = lang.toLowerCase().split('-')[0] || 'en';
  return code === 'en'
    ? { id: 'onnx-community/whisper-tiny.en' }
    : { id: 'onnx-community/whisper-tiny', language: code };
}

/** A reason this browser cannot run Whisper dictation, or null when it can. */
export function whisperUnsupportedReason(): string | null {
  if (!globalThis.isSecureContext) {
    return 'Dictation needs a secure page. Open Hive over HTTPS or on localhost.';
  }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    return 'This browser cannot record from a microphone.';
  }
  if (
    typeof Worker === 'undefined' ||
    typeof WebAssembly === 'undefined' ||
    typeof OfflineAudioContext === 'undefined'
  ) {
    return 'This browser cannot run speech recognition on the device.';
  }
  return null;
}

export function hasWhisperConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === 'granted';
  } catch {
    return false;
  }
}

export function grantWhisperConsent(): void {
  try {
    localStorage.setItem(CONSENT_KEY, 'granted');
  } catch {
    // Private mode: consent lasts until the page is closed and is asked again later.
  }
}

/** Forget consent, stop the worker and delete the downloaded model files. */
export async function removeWhisperModel(): Promise<void> {
  cancelWhisper();
  try {
    localStorage.removeItem(CONSENT_KEY);
  } catch {
    // Nothing was stored.
  }
  if (typeof caches !== 'undefined') await caches.delete(MODEL_CACHE);
}

// --- Worker -------------------------------------------------------------------------

interface Pending {
  resolve(text: string): void;
  reject(error: Error): void;
  onProgress: ((fraction: number) => void) | undefined;
}

let worker: Worker | null = null;
let nextId = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const pending = new Map<number, Pending>();

function stopWorker(reason: Error): void {
  clearTimeout(idleTimer);
  worker?.terminate();
  worker = null;
  for (const job of pending.values()) job.reject(reason);
  pending.clear();
}

function settle(id: number): Pending | undefined {
  const job = pending.get(id);
  pending.delete(id);
  if (pending.size === 0) {
    // Free the model's memory once dictation has been unused for a while.
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => stopWorker(new Error('Speech model unloaded.')), IDLE_UNLOAD_MS);
  }
  return job;
}

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL('./voiceWhisper.worker.ts', import.meta.url), {
    type: 'module',
    name: 'hive-whisper',
  });
  created.addEventListener('message', (event: MessageEvent<WhisperResponse>) => {
    const message = event.data;
    if (message.type === 'progress') {
      pending.get(message.id)?.onProgress?.(message.fraction);
    } else if (message.type === 'done') {
      settle(message.id)?.resolve(message.text);
    } else {
      settle(message.id)?.reject(new Error(message.message));
    }
  });
  created.addEventListener('error', (event) => {
    stopWorker(new Error(event.message || 'The speech recognition worker failed to start.'));
  });
  worker = created;
  return created;
}

type RequestBody =
  | { type: 'load'; model: string }
  | { type: 'transcribe'; model: string; audio: Float32Array; language: string | undefined };

function request(body: RequestBody, onProgress?: (fraction: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    let target: Worker;
    try {
      target = getWorker();
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    clearTimeout(idleTimer);
    nextId += 1;
    pending.set(nextId, { resolve, reject, onProgress });
    const message: WhisperRequest = { ...body, id: nextId };
    target.postMessage(message, message.type === 'transcribe' ? [message.audio.buffer] : []);
  });
}

/** Download (first time) and load the model. Resolves when it is ready to transcribe. */
export async function loadWhisper(
  model: WhisperModel,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  await request({ type: 'load', model: model.id }, onProgress);
}

/** Transcribe 16 kHz mono samples. The buffer is transferred and no longer usable. */
export async function transcribe(
  model: WhisperModel,
  audio: Float32Array,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const text = await request(
    { type: 'transcribe', model: model.id, audio, language: model.language },
    onProgress,
  );
  // Whisper writes markers such as [BLANK_AUDIO] for sound that is not speech.
  return text
    .replace(/\[[A-Z_ ]+\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Stop any download or inference in progress. Inference cannot be interrupted, so the
 * worker is terminated; the next use starts a new one from the cached model.
 */
export function cancelWhisper(): void {
  stopWorker(new DOMException('Dictation was cancelled.', 'AbortError'));
}

// --- Microphone ---------------------------------------------------------------------

export interface Recording {
  /** Reuse this input for metering. The recorder owns its lifetime. */
  readonly stream: MediaStream;
  /** Stop and return the samples, or null when nothing audible was captured. */
  stop(): Promise<Float32Array | null>;
  /** Stop and throw the audio away. */
  cancel(): void;
}

export function describeMicrophoneError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access is blocked. Allow it for this site in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone was found. Connect one and try again.';
  }
  if (name === 'NotReadableError') {
    return 'The microphone is in use by another app or could not be opened.';
  }
  return 'The microphone could not be started.';
}

async function decode(blob: Blob): Promise<Float32Array | null> {
  if (blob.size === 0) return null;
  // Decoding in a 16 kHz context resamples to the rate Whisper expects.
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const buffer = await context.decodeAudioData(await blob.arrayBuffer());
  const limit = Math.min(buffer.length, WHISPER_MAX_SECONDS * SAMPLE_RATE);
  const samples = new Float32Array(limit);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < limit; i += 1) samples[i] = (samples[i] ?? 0) + (data[i] ?? 0);
  }
  let energy = 0;
  for (let i = 0; i < limit; i += 1) {
    const value = (samples[i] ?? 0) / buffer.numberOfChannels;
    samples[i] = value;
    energy += value * value;
  }
  // Whisper invents words for silence, so near-silent clips are not transcribed.
  if (limit < SAMPLE_RATE * 0.3 || Math.sqrt(energy / limit) < 0.003) return null;
  return samples;
}

/** Start recording. `onLimit` fires once when the recording reaches the maximum length. */
export async function startRecording(onLimit: () => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const release = () => {
    for (const track of stream.getTracks()) track.stop();
  };

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream);
  } catch (error) {
    release();
    throw error;
  }
  const chunks: Blob[] = [];
  recorder.addEventListener('dataavailable', (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  const stopped = new Promise<void>((resolve) => {
    recorder.addEventListener('stop', () => resolve(), { once: true });
    recorder.addEventListener('error', () => resolve(), { once: true });
  });
  try {
    recorder.start();
  } catch (e) {
    release();
    throw e;
  }
  const limit = setTimeout(onLimit, WHISPER_MAX_SECONDS * 1000);

  const halt = async () => {
    clearTimeout(limit);
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    release();
  };

  return {
    stream,
    async stop() {
      await halt();
      const audio = await decode(new Blob(chunks, { type: recorder.mimeType }));
      chunks.length = 0;
      return audio;
    },
    cancel() {
      void halt().then(() => {
        chunks.length = 0;
      });
    },
  };
}

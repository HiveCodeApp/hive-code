// Bounded local render benchmark. Fixed choices, none of them caller-controlled:
// - Source: lavfi testsrc2, 1280x720, 30 fps, exactly 90 frames, yuv420p, no audio. No files, no network.
// - Codecs: libx264 (veryfast) first, then at most TWO names from the H.264 hardware allowlist below, in
//   the order given by the caller (the verified list from encoder.ts). Anything else is ignored.
// - Each codec gets 3 measured passes at 4 Mbit/s, GOP 30, as an H.264 elementary stream written to stdout
//   and held in memory (16 MiB cap). There is no warm-up pass, so the first value includes driver start-up.
// - ms is the wall time of the encode process from spawn to exit, including FFmpeg start-up and frame
//   generation. The decode check is never timed.
// - The first pass's bytes are piped back into a second FFmpeg and must decode to exactly 90 video frames.
//   `bytes` is the size of that checked stream. A codec row is returned only if all three passes and the
//   check succeed, so a failed codec simply has no row.
// - Filter, encoder and decoder threads are capped at 2. Runs are sequential, never parallel.
// - Limits: 20 s per encode, 10 s per decode check, 60 s wall-clock budget including failed
//   attempts and verification. Abort and timeouts SIGKILL the child; the promise settles only after it exits.
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export type EncoderTiming = { codec: string; ms: number[]; bytes: number };
export type RenderBench = {
  status: 'ok' | 'missing' | 'unavailable' | 'cancelled';
  samples: EncoderTiming[];
};
export type RenderRun = { out: Buffer; ms: number };
export type RenderExecute = (
  args: string[],
  signal: AbortSignal,
  limitMs: number,
  input?: Buffer,
) => Promise<RenderRun>;

const hardwareAllowed = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'];
const frames = 90;
const passes = 3;
const maxBytes = 16 * 1024 * 1024;
const encodeLimitMs = 20_000;
const verifyLimitMs = 10_000;
const totalLimitMs = 60_000;
const quiet = ['-nostdin', '-hide_banner', '-loglevel', 'error'];

function encodeArgs(codec: string) {
  return [
    ...quiet,
    '-filter_threads',
    '2',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=1280x720:rate=30',
    '-an',
    '-frames:v',
    String(frames),
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '2',
    '-c:v',
    codec,
    '-b:v',
    '4M',
    '-g',
    '30',
    ...(codec === 'libx264' ? ['-preset', 'veryfast'] : []),
    ...(codec === 'h264_videotoolbox' ? ['-allow_sw', '0'] : []),
    '-f',
    'h264',
    'pipe:1',
  ];
}
const verifyArgs = [
  ...quiet,
  '-xerror',
  '-err_detect',
  'explode',
  '-progress',
  'pipe:1',
  '-threads',
  '2',
  '-f',
  'h264',
  '-i',
  'pipe:0',
  '-map',
  '0:v:0',
  '-an',
  '-f',
  'null',
  '-',
];

// Runs FFmpeg without a shell. Resolves or rejects only once the child has gone, so nothing is left behind.
function ffmpeg(args: string[], signal: AbortSignal, limitMs: number, input?: Buffer) {
  return new Promise<RenderRun>((resolve, reject) => {
    const started = performance.now();
    const child = spawn('ffmpeg', args, {
      shell: false,
      windowsHide: true,
      signal,
      timeout: limitMs,
      killSignal: 'SIGKILL',
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'ignore'],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let failure: Error | undefined;
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve({ out: Buffer.concat(chunks), ms: performance.now() - started });
    };
    child.stdout!.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        failure ??= Error('FFmpeg output exceeded the size limit');
        child.kill('SIGKILL');
      } else chunks.push(chunk);
    });
    child.on('error', (error) => {
      failure ??= error;
      if (child.pid === undefined) finish(failure); // never started (e.g. ENOENT), so no close to wait for
    });
    child.on('close', (code, killed) =>
      finish(failure ?? (code === 0 ? undefined : Error(`FFmpeg ended with ${killed ?? code}`))),
    );
    if (input) {
      child.stdin!.on('error', () => {}); // the exit code reports a decoder that stopped reading
      child.stdin!.end(input);
    }
  });
}

export async function benchmarkRender(
  signal: AbortSignal,
  hardware: readonly string[],
  execute: RenderExecute = ffmpeg,
  now = () => performance.now(),
): Promise<RenderBench> {
  const codecs = [
    'libx264',
    ...hardwareAllowed
      .filter((codec) => hardware.includes(codec))
      .sort((a, b) => hardware.indexOf(a) - hardware.indexOf(b)),
  ].slice(0, 3);
  const samples: EncoderTiming[] = [];
  const deadline = now() + totalLimitMs;
  const remaining = () => Math.floor(deadline - now());
  const runBounded = (args: string[], max: number, input?: Buffer) => {
    signal.throwIfAborted();
    const limit = Math.min(remaining(), max);
    if (limit < 1) throw Error('Benchmark deadline');
    return execute(args, signal, limit, input);
  };
  let missing = false;
  for (const codec of codecs) {
    if (signal.aborted || remaining() < 1) break;
    try {
      const ms: number[] = [];
      let first: Buffer | undefined;
      for (let pass = 0; pass < passes; pass++) {
        signal.throwIfAborted();
        const run = await runBounded(encodeArgs(codec), encodeLimitMs);
        signal.throwIfAborted();
        if (!Number.isFinite(run.ms) || run.ms <= 0 || run.ms > encodeLimitMs) throw Error('elapsed limit');
        if (!run.out.length || run.out.length > maxBytes) throw Error('size limit');
        ms.push(run.ms);
        first ??= run.out;
      }
      const progress = (await runBounded(verifyArgs, verifyLimitMs, first!)).out.toString('latin1');
      signal.throwIfAborted();
      const decoded = [...progress.matchAll(/^frame=\s*(\d+)\s*$/gm)].at(-1)?.[1];
      if (decoded === String(frames) && /^progress=end\s*$/m.test(progress))
        samples.push({ codec, ms, bytes: first!.length });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        missing = true;
        break;
      }
      /* a codec that fails, stalls or produces an undecodable stream gets no row */
    }
  }
  if (signal.aborted) return { status: 'cancelled', samples };
  if (missing) return { status: 'missing', samples: [] };
  return { status: samples.length ? 'ok' : 'unavailable', samples };
}

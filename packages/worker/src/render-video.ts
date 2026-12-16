// Bounded FFmpeg work for the render trial. Nothing here is caller-controlled except the bytes of
// the source clip and the name of an allowlisted encoder.
// - FFmpeg is started without a shell, with fixed arguments. Media goes in on stdin and comes out on
//   stdout: no file is named, read or written, and stderr is discarded.
// - Source clips are read by the MOV/MP4 demuxer only, with the protocol list cut down to `pipe` and
//   external data references switched off, so a clip cannot make FFmpeg open another file or a URL.
// - A pipe cannot seek, so a clip whose index (moov) follows its media is rearranged in memory first.
// - Every encode has the same shape on every host: first video stream, no audio, 1280x720 (letterboxed),
//   30 fps, H.264 at 4 Mbit/s, GOP 30, fragmented MP4, at most 300 frames.
// - Verification reads the container itself (codec, size, track timing, sample count) and then has
//   FFmpeg decode every frame with errors made fatal. Both must agree with the expected frame count.
// - Limits: 10 MiB in, 10 MiB out, 2 filter threads and 2 codec threads, 45 s per process. Abort and
//   timeout SIGKILL the child, and the promise settles only once it has gone, with no output.
// - Errors are one of the fixed messages below. Tool output, arguments and paths never reach them.
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export type VideoInfo = { frames: number; ms: number };
export type VideoJob = { args: string[]; input?: Buffer; maxOutput: number };
export type VideoRun = { out: Buffer; ms: number };
export type VideoRunner = (job: VideoJob, signal: AbortSignal) => Promise<VideoRun>;

const messages = {
  cancelled: 'Video job was cancelled',
  timeout: 'Video job exceeded the time limit',
  missing: 'FFmpeg is not installed',
  failed: 'Video job failed',
  size: 'Video exceeds the size limit',
  input: 'Video input is not a usable MP4',
  codec: 'Video encoder is not allowed',
  frames: 'Video has more than 300 frames',
  empty: 'Video has no frames',
  invalid: 'Video failed verification',
} as const;
export type VideoErrorCode = keyof typeof messages;
export class VideoError extends Error {
  readonly code: VideoErrorCode;
  constructor(code: VideoErrorCode) {
    super(messages[code]);
    this.name = 'VideoError';
    this.code = code;
  }
}

export const VIDEO_CODECS = ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'];
export const VIDEO_MAX_BYTES = 10 * 1024 * 1024;
export const VIDEO_MAX_FRAMES = 300;
export const VIDEO_LIMIT_MS = 45_000;
const width = 1280;
const height = 720;
const fps = 30;
const generatedFrames = 90;
const rawFrameBytes = (width * height * 3) / 2; // one decoded 8-bit 4:2:0 picture
const reportBytes = 256 * 1024;
const quiet = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-nostats'];
const demux = ['-f', 'mov', '-protocol_whitelist', 'pipe', '-enable_drefs', '0', '-use_absolute_path', '0'];
const container = [
  '-map_metadata',
  '-1',
  '-map_chapters',
  '-1',
  '-fflags',
  '+bitexact',
  '-movflags',
  '+frag_keyframe+empty_moov+default_base_moof',
  '-f',
  'mp4',
  'pipe:1',
];

function encoder(codec: string): string[] {
  return [
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '2',
    '-c:v',
    codec,
    ...(codec === 'libx264' ? ['-preset', 'veryfast'] : []),
    ...(codec === 'h264_videotoolbox' ? ['-allow_sw', '0'] : []),
    '-b:v',
    '4M',
    '-g',
    '30',
  ];
}

const generateArgs = [
  ...quiet,
  '-filter_threads',
  '2',
  '-f',
  'lavfi',
  '-i',
  `testsrc2=size=${width}x${height}:rate=${fps}`,
  '-an',
  '-frames:v',
  String(generatedFrames),
  ...encoder('libx264'),
  ...container,
];

function encodeArgs(codec: string): string[] {
  return [
    ...quiet,
    '-xerror',
    '-filter_threads',
    '2',
    '-threads',
    '2',
    ...demux,
    '-i',
    'pipe:0',
    '-map',
    '0:v:0',
    '-an',
    '-sn',
    '-dn',
    '-vf',
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}`,
    // One more than the limit, so an over-long clip stops early and is then refused.
    '-frames:v',
    String(VIDEO_MAX_FRAMES + 1),
    ...encoder(codec),
    ...container,
  ];
}

// Decodes every picture and prints one checksum line per frame. Any decode error ends the run.
const verifyArgs = [
  ...quiet,
  '-xerror',
  '-filter_threads',
  '2',
  '-threads',
  '2',
  '-err_detect',
  'explode',
  '-noautorotate',
  ...demux,
  '-i',
  'pipe:0',
  '-map',
  '0:v:0',
  '-an',
  '-sn',
  '-dn',
  '-threads',
  '2',
  '-f',
  'framecrc',
  'pipe:1',
];

// The child gets the host environment (hardware encoders need their driver variables) minus the
// one variable that makes FFmpeg write a log file of its own choosing.
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env))
    if (name.toUpperCase() !== 'FFREPORT' && value !== undefined) env[name] = value;
  env.AV_LOG_FORCE_NOCOLOR = '1';
  return env;
}

/** Runs one tool process. Settles only after the child has closed, and never with partial output. */
export function spawnRunner(command = 'ffmpeg', limitMs = VIDEO_LIMIT_MS): VideoRunner {
  return (job, signal) =>
    new Promise<VideoRun>((resolve, reject) => {
      if (signal.aborted) return reject(new VideoError('cancelled'));
      const started = performance.now();
      const chunks: Buffer[] = [];
      let size = 0;
      let failure: VideoError | undefined;
      let settled = false;
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(command, job.args, {
          shell: false,
          windowsHide: true,
          env: childEnv(),
          stdio: [job.input ? 'pipe' : 'ignore', 'pipe', 'ignore'],
        });
      } catch {
        return reject(new VideoError('failed'));
      }
      const stop = (code: VideoErrorCode) => {
        failure ??= new VideoError(code);
        chunks.length = 0;
        child.kill('SIGKILL');
      };
      const onAbort = () => stop('cancelled');
      const timer = setTimeout(() => stop('timeout'), limitMs);
      const finish = (error?: VideoError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        if (error) {
          chunks.length = 0;
          reject(error);
        } else resolve({ out: Buffer.concat(chunks), ms: performance.now() - started });
      };
      signal.addEventListener('abort', onAbort, { once: true });
      child.stdout!.on('data', (chunk: Buffer) => {
        if (failure) return;
        size += chunk.length;
        if (size > job.maxOutput) stop('size');
        else chunks.push(chunk);
      });
      child.on('error', (error) => {
        failure ??= new VideoError((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed');
        if (child.pid === undefined) finish(failure); // never started, so there is no close to wait for
      });
      child.on('close', (code) => finish(failure ?? (code === 0 ? undefined : new VideoError('failed'))));
      if (job.input && child.stdin) {
        child.stdin.on('error', () => {}); // the tool may stop reading early; its exit code tells the story
        child.stdin.end(job.input);
      }
    });
}

const ffmpeg = spawnRunner();

// One guarded run: fixed errors only, and nothing is returned once the job has been cancelled.
async function execute(run: VideoRunner, job: VideoJob, signal: AbortSignal): Promise<VideoRun> {
  if (signal.aborted) throw new VideoError('cancelled');
  let result: VideoRun;
  try {
    result = await run(job, signal);
  } catch (error) {
    if (signal.aborted) throw new VideoError('cancelled');
    if (error instanceof VideoError) throw error;
    throw new VideoError((error as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? 'missing' : 'failed');
  }
  if (signal.aborted) throw new VideoError('cancelled');
  if (!Buffer.isBuffer(result?.out) || !Number.isFinite(result.ms) || result.ms < 0)
    throw new VideoError('failed');
  if (result.out.length > job.maxOutput) throw new VideoError('size');
  return result;
}

// ---- MP4 structure. Every read is bounds-checked: a bad length throws and is reported as a fixed error.

type Box = { type: string; start: number; data: number; end: number };
const malformed = () => new RangeError('malformed');

function parseBoxes(buf: Buffer, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at < to) {
    if (to - at < 8 || found.length >= 4096) throw malformed();
    let length = buf.readUInt32BE(at);
    let head = 8;
    if (length === 1) {
      if (to - at < 16) throw malformed();
      const large = buf.readBigUInt64BE(at + 8);
      if (large > BigInt(to - at)) throw malformed();
      length = Number(large);
      head = 16;
    } else if (length === 0) length = to - at; // runs to the end of its parent
    if (length < head || length > to - at) throw malformed();
    found.push({
      type: buf.toString('latin1', at + 4, at + 8),
      start: at,
      data: at + head,
      end: at + length,
    });
    at += length;
  }
  return found;
}
const kids = (buf: Buffer, box: Box) => parseBoxes(buf, box.data, box.end);
const find = (buf: Buffer, parent: Box, ...path: string[]): Box[] =>
  path.reduce<Box[]>(
    (level, type) => level.flatMap((box) => kids(buf, box).filter((kid) => kid.type === type)),
    [parent],
  );
function one(list: Box[], type?: string): Box {
  const matches = type ? list.filter((box) => box.type === type) : list;
  if (matches.length !== 1) throw malformed();
  return matches[0]!;
}

// Returns the clip with its index ahead of its media, which is what reading from a pipe needs.
// Chunk offsets are absolute, so the ones pointing at data that moves are shifted by the index size.
function streamable(clip: Buffer): Buffer {
  const top = parseBoxes(clip, 0, clip.length);
  if (top[0]?.type !== 'ftyp') throw malformed();
  const moov = one(top, 'moov');
  const mdat = top.find((box) => box.type === 'mdat');
  if (!mdat || moov.start < mdat.start) return clip;
  if (top.some((box) => box.type === 'moof')) throw malformed();
  const insert = top[0].end;
  const shift = moov.end - moov.start;
  const moved = Buffer.from(clip.subarray(moov.start, moov.end));
  const root = one(parseBoxes(moved, 0, moved.length));
  if (kids(moved, root).some((box) => box.type === 'cmov')) throw malformed();
  const adjust = (offset: number) => (offset >= insert && offset < moov.start ? offset + shift : offset);
  for (const wide of [false, true]) {
    const step = wide ? 8 : 4;
    for (const table of find(moved, root, 'trak', 'mdia', 'minf', 'stbl', wide ? 'co64' : 'stco')) {
      const count = moved.readUInt32BE(table.data + 4);
      if (table.data + 8 + count * step > table.end) throw malformed();
      for (let i = 0; i < count; i++) {
        const at = table.data + 8 + i * step;
        if (wide) {
          const offset = moved.readBigUInt64BE(at);
          if (offset > BigInt(clip.length)) throw malformed();
          moved.writeBigUInt64BE(BigInt(adjust(Number(offset))), at);
        } else moved.writeUInt32BE(adjust(moved.readUInt32BE(at)), at);
      }
    }
  }
  return Buffer.concat([
    clip.subarray(0, insert),
    moved,
    clip.subarray(insert, moov.start),
    clip.subarray(moov.end),
  ]);
}

type Layout = {
  codec: string;
  width: number;
  height: number;
  timescale: number;
  frames: number;
  units: number;
};
const fragmentBoxes = new Set(['ftyp', 'moov', 'moof', 'mdat', 'mfra', 'free', 'skip', 'styp', 'sidx']);

// Reads what a fragmented MP4 says about itself: one video track, and the samples its fragments carry.
function layout(buf: Buffer): Layout {
  const top = parseBoxes(buf, 0, buf.length);
  if (top[0]?.type !== 'ftyp' || top.some((box) => !fragmentBoxes.has(box.type))) throw malformed();
  const moov = one(top, 'moov');
  const fragments = top.filter((box) => box.type === 'moof');
  if (fragments.some((box) => box.start < moov.start)) throw malformed();
  const trak = one(kids(buf, moov), 'trak');
  const tkhd = one(kids(buf, trak), 'tkhd');
  const track = buf.readUInt32BE(tkhd.data + (buf.readUInt8(tkhd.data) === 1 ? 20 : 12));
  const mdia = one(kids(buf, trak), 'mdia');
  const mdhd = one(kids(buf, mdia), 'mdhd');
  const timescale = buf.readUInt32BE(mdhd.data + (buf.readUInt8(mdhd.data) === 1 ? 20 : 12));
  const hdlr = one(kids(buf, mdia), 'hdlr');
  if (hdlr.end - hdlr.data < 12 || buf.toString('latin1', hdlr.data + 8, hdlr.data + 12) !== 'vide')
    throw malformed();
  const stsd = one(find(buf, mdia, 'minf', 'stbl', 'stsd'));
  const entry = stsd.data + 8;
  if (buf.readUInt32BE(stsd.data + 4) !== 1 || entry + 36 > stsd.end) throw malformed();
  const trex = find(buf, moov, 'mvex', 'trex').filter((box) => buf.readUInt32BE(box.data + 4) === track);
  const trackDefault = trex[0] ? buf.readUInt32BE(trex[0].data + 12) : 0;
  let frames = 0;
  let units = 0;
  for (const moof of fragments)
    for (const traf of kids(buf, moof).filter((box) => box.type === 'traf')) {
      const tfhd = one(kids(buf, traf), 'tfhd');
      const flags = buf.readUIntBE(tfhd.data + 1, 3);
      if (buf.readUInt32BE(tfhd.data + 4) !== track) throw malformed();
      const at = tfhd.data + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
      const fallback = flags & 8 ? buf.readUInt32BE(at) : trackDefault;
      for (const trun of kids(buf, traf).filter((box) => box.type === 'trun')) {
        const fields = buf.readUIntBE(trun.data + 1, 3);
        const count = buf.readUInt32BE(trun.data + 4);
        frames += count;
        if (frames > VIDEO_MAX_FRAMES) throw new VideoError('frames');
        const first = trun.data + 8 + (fields & 1 ? 4 : 0) + (fields & 4 ? 4 : 0);
        const step = 4 * [0x100, 0x200, 0x400, 0x800].filter((bit) => fields & bit).length;
        if (first + count * step > trun.end) throw malformed();
        if (fields & 0x100) for (let i = 0; i < count; i++) units += buf.readUInt32BE(first + i * step);
        else units += count * fallback;
      }
    }
  return {
    codec: buf.toString('latin1', entry + 4, entry + 8),
    width: buf.readUInt16BE(entry + 32),
    height: buf.readUInt16BE(entry + 34),
    timescale,
    frames,
    units,
  };
}

// H.264 at 1280x720 whose samples add up to 30 fps, to within half a frame over the whole clip.
function conforms(clip: Layout): boolean {
  return (
    (clip.codec === 'avc1' || clip.codec === 'avc3') &&
    clip.width === width &&
    clip.height === height &&
    clip.timescale > 0 &&
    Math.abs(clip.units * fps - clip.frames * clip.timescale) * 2 <= clip.timescale
  );
}

function inspect(buf: Buffer, problem: VideoErrorCode): Layout {
  let clip: Layout;
  try {
    clip = layout(buf);
  } catch (error) {
    throw error instanceof VideoError ? error : new VideoError(problem);
  }
  if (clip.frames === 0) throw new VideoError('empty');
  if (!conforms(clip)) throw new VideoError(problem);
  return clip;
}

/** A 3 second 1280x720 30 fps H.264 test pattern as fragmented MP4. */
export async function generateClip(signal: AbortSignal, run: VideoRunner = ffmpeg): Promise<Buffer> {
  const made = await execute(run, { args: [...generateArgs], maxOutput: VIDEO_MAX_BYTES }, signal);
  if (inspect(made.out, 'failed').frames !== generatedFrames) throw new VideoError('failed');
  return made.out;
}

/** Transcodes the first video stream of a short MP4 to the fixed trial format with an allowlisted encoder. */
export async function encodeClip(
  signal: AbortSignal,
  source: Buffer,
  codec: string,
  run: VideoRunner = ffmpeg,
): Promise<{ data: Buffer; frames: number; ms: number }> {
  if (typeof codec !== 'string' || !VIDEO_CODECS.includes(codec)) throw new VideoError('codec');
  if (!Buffer.isBuffer(source) || source.length === 0) throw new VideoError('input');
  if (source.length > VIDEO_MAX_BYTES) throw new VideoError('size');
  let input: Buffer;
  try {
    input = streamable(source);
  } catch {
    throw new VideoError('input');
  }
  const made = await execute(run, { args: encodeArgs(codec), input, maxOutput: VIDEO_MAX_BYTES }, signal);
  if (made.out.length === 0) throw new VideoError('empty');
  const clip = inspect(made.out, 'failed');
  return { data: made.out, frames: clip.frames, ms: made.ms };
}

const frameLine = /^0,\s*-?\d+,\s*-?\d+,\s*\d+,\s*(\d+),\s*0x[0-9a-f]{8}(,.*)?$/;

/** Decodes a returned clip in full and checks codec, picture size, frame rate, duration and frame count. */
export async function verifyClip(
  signal: AbortSignal,
  output: Buffer,
  expectedFrames: number,
  run: VideoRunner = ffmpeg,
): Promise<VideoInfo> {
  if (!Number.isInteger(expectedFrames) || expectedFrames < 1 || expectedFrames > VIDEO_MAX_FRAMES)
    throw new VideoError('invalid');
  if (!Buffer.isBuffer(output) || output.length === 0) throw new VideoError('invalid');
  if (output.length > VIDEO_MAX_BYTES) throw new VideoError('size');
  if (signal.aborted) throw new VideoError('cancelled');
  if (inspect(output, 'invalid').frames !== expectedFrames) throw new VideoError('invalid');
  let report: VideoRun;
  try {
    report = await execute(run, { args: [...verifyArgs], input: output, maxOutput: reportBytes }, signal);
  } catch (error) {
    // A decode failure is a verdict on the clip. A missing tool, a timeout or a cancel is not.
    throw error instanceof VideoError && error.code === 'failed' ? new VideoError('invalid') : error;
  }
  let decoded = 0;
  for (const raw of report.out.toString('latin1').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const size = /^#dimensions 0:\s*(\S+)/.exec(line);
      if (size && size[1] !== `${width}x${height}`) throw new VideoError('invalid');
      continue;
    }
    const frame = frameLine.exec(line);
    if (!frame || Number(frame[1]) !== rawFrameBytes) throw new VideoError('invalid');
    decoded++;
  }
  if (decoded !== expectedFrames) throw new VideoError('invalid');
  return { frames: decoded, ms: report.ms };
}

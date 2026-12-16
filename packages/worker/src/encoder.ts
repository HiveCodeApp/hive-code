import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const options = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'];
export type EncodeResult = {
  status: 'missing' | 'unsupported' | 'unavailable' | 'verified';
  verified: string[];
};
async function ffmpeg(args: string[], signal: AbortSignal) {
  const { stdout } = await run('ffmpeg', args, {
    encoding: 'utf8',
    windowsHide: true,
    signal,
    timeout: 5000,
    killSignal: 'SIGKILL',
    maxBuffer: 512 * 1024,
  });
  return stdout;
}

// Verify a small H.264 job. No media files, custom arguments or user-supplied paths.
export async function probeEncoders(signal: AbortSignal, execute = ffmpeg): Promise<EncodeResult> {
  let list: string;
  try {
    list = await execute(['-nostdin', '-hide_banner', '-encoders'], signal);
  } catch (error) {
    return {
      status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unavailable',
      verified: [],
    };
  }
  const names = list.split('\n').map((line) => /^\s*V\S*\s+(\S+)/.exec(line)?.[1]);
  const supported = options.filter((codec) => names.includes(codec));
  if (!supported.length) return { status: 'unsupported', verified: [] };
  const verified: string[] = [];
  for (const codec of supported) {
    if (signal.aborted) break;
    try {
      const progress = await execute(
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-progress',
          'pipe:1',
          '-filter_threads',
          '1',
          '-f',
          'lavfi',
          '-i',
          'color=black:s=640x360:r=24:d=0.5',
          '-an',
          '-frames:v',
          '12',
          '-threads',
          '1',
          '-c:v',
          codec,
          ...(codec === 'h264_videotoolbox' ? ['-allow_sw', '0'] : []),
          '-f',
          'null',
          '-',
        ],
        signal,
      );
      if (/^frame=12\s*$/m.test(progress) && /^progress=end\s*$/m.test(progress)) verified.push(codec);
    } catch {
      /* drivers can be absent despite the encoder being compiled into FFmpeg */
    }
  }
  return { status: verified.length ? 'verified' : 'unavailable', verified };
}

import { spawnRunner, VIDEO_MAX_FRAMES, VIDEO_MAX_BYTES } from './render-video.ts';
// Compare corresponding, downsampled frames in memory only. This detects a substituted clip
// or large visual changes. It is not a perceptual quality score or proof of pixel equality.
export const previewWidth = 32;
export const previewHeight = 18;
export const frameBytes = previewWidth * previewHeight * 3;
export function compareFrames(local: Buffer, remote: Buffer, frames: number) {
  if (
    !Number.isSafeInteger(frames) ||
    frames < 1 ||
    frames > 300 ||
    local.length !== frames * frameBytes ||
    remote.length !== local.length
  )
    throw Error('Frame samples are incomplete.');
  let worst = 0;
  for (let i = 0; i < local.length; i += frameBytes) {
    let delta = 0;
    for (let j = i; j < i + frameBytes; j++) delta += Math.abs(local[j] - remote[j]);
    worst = Math.max(worst, delta / frameBytes);
  }
  if (worst > 12) throw Error('Frames differ from the local baseline.');
  return Math.round(worst * 100) / 100;
}

// Decode at low resolution only after the full MP4/codec/dimension checks have succeeded.
const run = spawnRunner('ffmpeg', 15000);
export async function sampleFrames(signal: AbortSignal, input: Buffer, expected: number) {
  if (
    !Number.isInteger(expected) ||
    expected < 1 ||
    expected > VIDEO_MAX_FRAMES ||
    input.length > VIDEO_MAX_BYTES
  )
    throw Error('Invalid frame sample.');
  const args = [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-xerror',
    '-filter_threads',
    '2',
    '-threads',
    '2',
    '-noautorotate',
    '-f',
    'mov',
    '-protocol_whitelist',
    'pipe',
    '-enable_drefs',
    '0',
    '-use_absolute_path',
    '0',
    '-i',
    'pipe:0',
    '-map',
    '0:v:0',
    '-an',
    '-sn',
    '-dn',
    '-vf',
    `scale=${previewWidth}:${previewHeight}:flags=area`,
    '-threads',
    '2',
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
    'pipe:1',
  ];
  const { out } = await run({ args, input, maxOutput: expected * frameBytes }, signal);
  if (out.length !== expected * frameBytes) throw Error('Incomplete frame sample.');
  return out;
}

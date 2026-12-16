import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VideoError,
  encodeClip,
  generateClip,
  spawnRunner,
  verifyClip,
  type VideoJob,
  type VideoRunner,
} from '../packages/worker/src/render-video.ts';

const live = () => new AbortController().signal;
const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
};
const ftyp = box('ftyp', Buffer.from('isom'), u32(0));

// A minimal fragmented MP4 with one video track, shaped like FFmpeg's empty_moov output.
function clip(
  o: { frames?: number; w?: number; h?: number; codec?: string; timescale?: number; each?: number } = {},
) {
  const { frames = 90, w = 1280, h = 720, codec = 'avc1', timescale = 15360, each = 512 } = o;
  const entry = box(codec, Buffer.alloc(24), u16(w), u16(h), Buffer.alloc(8));
  const trak = box(
    'trak',
    box('tkhd', u32(0), u32(0), u32(0), u32(1)),
    box(
      'mdia',
      box('mdhd', u32(0), u32(0), u32(0), u32(timescale)),
      box('hdlr', u32(0), u32(0), Buffer.from('vide')),
      box('minf', box('stbl', box('stsd', u32(0), u32(1), entry))),
    ),
  );
  const moov = box('moov', trak, box('mvex', box('trex', u32(0), u32(1), u32(1), u32(0))));
  // Two fragments: one relying on the default duration, one listing a duration per sample.
  const second = Math.floor(frames / 2);
  const listed = Buffer.concat(Array.from({ length: second }, () => u32(each)));
  const moofs = [
    box(
      'moof',
      box('traf', box('tfhd', u32(0x08), u32(1), u32(each)), box('trun', u32(0), u32(frames - second))),
    ),
    box('mdat', Buffer.alloc(4)),
    box('moof', box('traf', box('tfhd', u32(0), u32(1)), box('trun', u32(0x100), u32(second), listed))),
    box('mdat', Buffer.alloc(4)),
  ];
  return Buffer.concat([ftyp, moov, ...moofs]);
}

function report(frames: number, size = 1382400, dimensions = '1280x720') {
  const head = `#software: Lavf\n#tb 0: 1/30\n#media_type 0: video\n#codec_id 0: rawvideo\n#dimensions 0: ${dimensions}\n#sar 0: 1/1\n`;
  let lines = '';
  for (let i = 0; i < frames; i++)
    lines += `0, ${String(i).padStart(10)}, ${String(i).padStart(10)},        1, ${size}, 0x0000abcd\n`;
  return Buffer.from(head + lines);
}

function fake(out: Buffer, ms = 12) {
  const jobs: VideoJob[] = [];
  const run: VideoRunner = async (job) => {
    jobs.push(job);
    return { out, ms };
  };
  return { jobs, run };
}
const fails = (work: Promise<unknown>, code: string) =>
  assert.rejects(work, (error: unknown) => {
    assert.ok(error instanceof VideoError);
    assert.equal(error.code, code);
    assert.doesNotMatch(error.message, /[\\/]|pipe|private/);
    return true;
  });

test('generates the test pattern with fixed arguments and no input', async () => {
  const good = clip();
  const { jobs, run } = fake(good);
  assert.equal(await generateClip(live(), run), good);
  const [job] = jobs;
  assert.equal(job!.input, undefined);
  assert.equal(job!.maxOutput, 10 * 1024 * 1024);
  const { args } = job!;
  assert.equal(args[args.indexOf('-i') + 1], 'testsrc2=size=1280x720:rate=30');
  assert.equal(args[args.indexOf('-frames:v') + 1], '90');
  assert.deepEqual(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 4), [
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
  ]);
  assert.equal(args[args.indexOf('-filter_threads') + 1], '2');
  assert.equal(args[args.indexOf('-threads') + 1], '2');
  assert.match(args[args.indexOf('-movflags') + 1]!, /frag_keyframe\+empty_moov/);
  assert.deepEqual(args.slice(-3), ['-f', 'mp4', 'pipe:1']);
  assert.ok(args.includes('-an') && args.includes('-nostdin'));
  await fails(generateClip(live(), fake(clip({ frames: 60 })).run), 'failed');
  await fails(generateClip(live(), fake(Buffer.from('not video')).run), 'failed');
});

test('encodes through pipes only, with the same settings for every allowlisted encoder', async () => {
  const input = clip({ frames: 30 });
  for (const codec of ['libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox']) {
    const out = clip({ frames: 30 });
    const { jobs, run } = fake(out, 41);
    assert.deepEqual(await encodeClip(live(), input, codec, run), { data: out, frames: 30, ms: 41 });
    const { args } = jobs[0]!;
    assert.equal(jobs[0]!.input, input);
    const at = args.indexOf('-i');
    assert.equal(args[at + 1], 'pipe:0');
    const before = args.slice(0, at);
    assert.equal(before[before.indexOf('-f') + 1], 'mov');
    assert.equal(before[before.indexOf('-protocol_whitelist') + 1], 'pipe');
    assert.equal(before[before.indexOf('-enable_drefs') + 1], '0');
    assert.equal(args[args.indexOf('-map') + 1], '0:v:0');
    assert.ok(args.includes('-an'));
    assert.match(args[args.indexOf('-vf') + 1]!, /^scale=1280:720:.*fps=30$/);
    assert.equal(args[args.indexOf('-frames:v') + 1], '301');
    assert.equal(args[args.indexOf('-c:v') + 1], codec);
    assert.equal(args[args.indexOf('-b:v') + 1], '4M');
    assert.equal(args.includes('-preset'), codec === 'libx264');
    assert.equal(args.includes('-allow_sw'), codec === 'h264_videotoolbox');
    if (codec === 'h264_videotoolbox') assert.equal(args[args.indexOf('-allow_sw') + 1], '0');
    assert.deepEqual(args.slice(-3), ['-f', 'mp4', 'pipe:1']);
    // Nothing but the two pipes is ever named as a file or address.
    assert.ok(!args.some((arg) => /^(\/|[a-z]+:\/\/|file:|\.\.?\/)/i.test(arg)));
  }
});

test('refuses other encoders and unusable input before starting anything', async () => {
  const { jobs, run } = fake(clip());
  for (const codec of ['libx265', 'h264', 'libx264 -i /etc/passwd', '', 'hevc_nvenc'])
    await fails(encodeClip(live(), clip(), codec, run), 'codec');
  await fails(encodeClip(live(), Buffer.alloc(0), 'libx264', run), 'input');
  await fails(encodeClip(live(), Buffer.from('RIFF....AVI LIST'), 'libx264', run), 'input');
  await fails(encodeClip(live(), box('ftyp', Buffer.from('isom')), 'libx264', run), 'input');
  await fails(
    encodeClip(live(), Buffer.concat([ftyp, u32(4000), Buffer.from('moov')]), 'libx264', run),
    'input',
  );
  await fails(encodeClip(live(), Buffer.alloc(10 * 1024 * 1024 + 1), 'libx264', run), 'size');
  assert.equal(jobs.length, 0);
});

test('rejects empty, over-long, oversized and off-format results', async () => {
  const input = clip();
  await fails(encodeClip(live(), input, 'libx264', fake(Buffer.alloc(0)).run), 'empty');
  await fails(encodeClip(live(), input, 'libx264', fake(clip({ frames: 0 })).run), 'empty');
  await fails(encodeClip(live(), input, 'libx264', fake(clip({ frames: 301 })).run), 'frames');
  await fails(encodeClip(live(), input, 'libx264', fake(clip({ w: 640, h: 360 })).run), 'failed');
  await fails(encodeClip(live(), input, 'libx264', fake(clip({ codec: 'hvc1' })).run), 'failed');
  await fails(encodeClip(live(), input, 'libx264', fake(clip({ each: 640 })).run), 'failed');
  await fails(encodeClip(live(), input, 'libx264', fake(Buffer.alloc(10 * 1024 * 1024 + 1)).run), 'size');
  assert.equal((await encodeClip(live(), input, 'libx264', fake(clip({ frames: 300 })).run)).frames, 300);
});

test('moves a trailing index ahead of the media so real footage can be read from a pipe', async () => {
  const mdat = box('mdat', Buffer.from('frame'));
  const moov = box(
    'moov',
    box('trak', box('mdia', box('minf', box('stbl', box('stco', u32(0), u32(1), u32(ftyp.length + 8)))))),
  );
  const { jobs, run } = fake(clip({ frames: 30 }));
  await encodeClip(live(), Buffer.concat([ftyp, mdat, moov]), 'libx264', run);
  const sent = jobs[0]!.input!;
  assert.equal(sent.length, ftyp.length + mdat.length + moov.length);
  assert.equal(sent.toString('latin1', ftyp.length + 4, ftyp.length + 8), 'moov');
  const offset = sent.readUInt32BE(ftyp.length + moov.length - 4);
  assert.equal(offset, ftyp.length + moov.length + 8);
  assert.equal(sent.toString('latin1', offset, offset + 5), 'frame');
  // An index that already leads is passed through untouched.
  const ready = Buffer.concat([ftyp, moov, mdat]);
  await encodeClip(live(), ready, 'libx264', run);
  assert.equal(jobs[1]!.input, ready);
});

test('verifies by reading the container and decoding every frame', async () => {
  const good = clip();
  const { jobs, run } = fake(report(90), 7);
  assert.deepEqual(await verifyClip(live(), good, 90, run), { frames: 90, ms: 7 });
  const { args, input, maxOutput } = jobs[0]!;
  assert.equal(input, good);
  assert.ok(maxOutput <= 1024 * 1024);
  assert.ok(args.includes('-xerror'));
  assert.equal(args[args.indexOf('-err_detect') + 1], 'explode');
  assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'pipe');
  assert.deepEqual(args.slice(-3), ['-f', 'framecrc', 'pipe:1']);
  // Old FFmpeg prints no header and no trailing fields: the frame lines alone are enough.
  const bare = Buffer.from(
    report(90)
      .toString()
      .replace(/^#.*\n/gm, ''),
  );
  assert.equal((await verifyClip(live(), good, 90, fake(bare).run)).frames, 90);
});

test('rejects damaged, mislabelled and mismatched clips', async () => {
  const good = clip();
  const ok = fake(report(90));
  await fails(verifyClip(live(), good, 89, ok.run), 'invalid');
  await fails(verifyClip(live(), good, 0, ok.run), 'invalid');
  await fails(verifyClip(live(), good, 301, ok.run), 'invalid');
  await fails(verifyClip(live(), good, 1.5, ok.run), 'invalid');
  await fails(verifyClip(live(), Buffer.alloc(0), 90, ok.run), 'invalid');
  await fails(verifyClip(live(), good.subarray(0, good.length - 3), 90, ok.run), 'invalid');
  await fails(verifyClip(live(), Buffer.concat([good, Buffer.from('trailing')]), 90, ok.run), 'invalid');
  await fails(verifyClip(live(), clip({ w: 1920, h: 1080 }), 90, ok.run), 'invalid');
  await fails(verifyClip(live(), clip({ codec: 'hev1' }), 90, ok.run), 'invalid');
  await fails(verifyClip(live(), clip({ timescale: 12800 }), 90, ok.run), 'invalid');
  await fails(verifyClip(live(), Buffer.alloc(10 * 1024 * 1024 + 1), 90, ok.run), 'size');
  assert.equal(ok.jobs.length, 0); // none of the above reached the decoder
  await fails(verifyClip(live(), good, 90, fake(report(89)).run), 'invalid');
  await fails(verifyClip(live(), good, 90, fake(report(91)).run), 'invalid');
  await fails(verifyClip(live(), good, 90, fake(report(90, 345600)).run), 'invalid');
  await fails(verifyClip(live(), good, 90, fake(report(90, 1382400, '720x1280')).run), 'invalid');
  await fails(
    verifyClip(live(), good, 90, fake(Buffer.concat([report(90), Buffer.from('garbage\n')])).run),
    'invalid',
  );
  await fails(verifyClip(live(), good, 90, fake(Buffer.alloc(0)).run), 'invalid');
  const broken: VideoRunner = async () => {
    throw new VideoError('failed');
  };
  await fails(verifyClip(live(), good, 90, broken), 'invalid');
});

test('errors are fixed, and a cancelled job returns nothing', async () => {
  const leaky: VideoRunner = async () => {
    throw Error('Invalid data found in /home/someone/private/clip.mp4');
  };
  await fails(generateClip(live(), leaky), 'failed');
  await fails(encodeClip(live(), clip(), 'libx264', leaky), 'failed');
  await fails(verifyClip(live(), clip(), 90, leaky), 'invalid'); // an unexplained decode failure condemns the clip
  const absent: VideoRunner = async () => {
    throw Object.assign(Error('spawn ffmpeg ENOENT'), { code: 'ENOENT' });
  };
  await fails(generateClip(live(), absent), 'missing');
  await fails(verifyClip(live(), clip(), 90, absent), 'missing');

  const done = new AbortController();
  done.abort();
  const never = fake(clip());
  await fails(generateClip(done.signal, never.run), 'cancelled');
  await fails(encodeClip(done.signal, clip(), 'libx264', never.run), 'cancelled');
  await fails(verifyClip(done.signal, clip(), 90, never.run), 'cancelled');
  assert.equal(never.jobs.length, 0);

  // Cancelled while running: the result is dropped even if the runner hands one back.
  const late = new AbortController();
  const finishing: VideoRunner = async () => {
    late.abort();
    return { out: clip(), ms: 1 };
  };
  await fails(encodeClip(late.signal, clip(), 'libx264', finishing), 'cancelled');
});

// The process runner itself, driven with Node standing in for FFmpeg.
const node = (script: string, input?: Buffer, maxOutput = 4096): VideoJob => ({
  args: ['-e', script],
  input,
  maxOutput,
});

test('the runner pipes bytes through, hides FFREPORT and reports fixed failures', async () => {
  const kept = process.env.FFREPORT;
  process.env.FFREPORT = 'file=leak.log';
  try {
    const run = spawnRunner(process.execPath, 20_000);
    const env = await run(node('process.stdout.write(String(process.env.FFREPORT))'), live());
    assert.equal(env.out.toString(), 'undefined');
    assert.ok(env.ms > 0);
    const echo = await run(node('process.stdin.pipe(process.stdout)', Buffer.from('clip bytes')), live());
    assert.equal(echo.out.toString(), 'clip bytes');
    await fails(run(node('process.stderr.write("secret path");process.exit(3)'), live()), 'failed');
    await fails(run(node('process.stdout.write(Buffer.alloc(1 << 20))', undefined, 1024), live()), 'size');
    await fails(spawnRunner('hive-no-such-video-tool')(node(''), live()), 'missing');
  } finally {
    if (kept === undefined) delete process.env.FFREPORT;
    else process.env.FFREPORT = kept;
  }
});

test('the runner kills the child on cancel and on timeout, and only then settles', async () => {
  const hang = 'process.stdout.write("partial");setInterval(()=>{},1000)';
  const stop = new AbortController();
  const cancelled = spawnRunner(process.execPath, 20_000)(node(hang), stop.signal);
  setTimeout(() => stop.abort(), 300);
  await fails(cancelled, 'cancelled');
  await fails(spawnRunner(process.execPath, 300)(node(hang), live()), 'timeout');
  const before = new AbortController();
  before.abort();
  await fails(spawnRunner(process.execPath)(node(hang), before.signal), 'cancelled');
});

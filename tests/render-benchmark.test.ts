import { test } from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkRender, type RenderExecute } from '../packages/worker/src/render-benchmark.ts';

const done = Buffer.from('frame=45\nprogress=continue\nframe=90\nprogress=end\n');
const codecOf = (args: string[]) => args[args.indexOf('-c:v') + 1];
const isVerify = (args: string[]) => args.includes('pipe:0');
// A fake FFmpeg: every encode yields `size` bytes in `ms`, every decode check reports `progress`.
function fake(overrides: Partial<Record<string, { ms?: number; size?: number; progress?: Buffer }>> = {}) {
  const calls: { args: string[]; limitMs: number; input?: Buffer }[] = [];
  let codec = '';
  const execute: RenderExecute = async (args, _signal, limitMs, input) => {
    calls.push({ args, limitMs, input });
    if (isVerify(args)) return { out: overrides[codec]?.progress ?? done, ms: 5 };
    codec = codecOf(args);
    return {
      out: Buffer.alloc(overrides[codec]?.size ?? 1000 + calls.length),
      ms: overrides[codec]?.ms ?? 40,
    };
  };
  return { calls, execute };
}

test('benchmarks libx264 and at most two allowlisted hardware encoders with fixed arguments', async () => {
  const { calls, execute } = fake();
  const result = await benchmarkRender(
    new AbortController().signal,
    ['h264_qsv', 'libx265', '-i /etc/passwd', 'h264_nvenc', 'h264_qsv', 'h264_amf'],
    execute,
  );
  assert.equal(result.status, 'ok');
  assert.deepEqual(
    result.samples.map((row) => row.codec),
    ['libx264', 'h264_qsv', 'h264_nvenc'],
  );
  for (const row of result.samples) assert.deepEqual(row.ms, [40, 40, 40]);
  // bytes is the size of the first pass, the stream that was decoded
  assert.deepEqual(
    result.samples.map((row) => row.bytes),
    [1001, 1005, 1009],
  );
  assert.equal(calls.length, 12);
  const encodes = calls.filter((call) => !isVerify(call.args));
  assert.equal(encodes.length, 9);
  for (const { args, limitMs, input } of encodes) {
    assert.equal(input, undefined);
    assert.equal(limitMs, 20_000);
    assert.equal(args[args.indexOf('-i') + 1], 'testsrc2=size=1280x720:rate=30');
    assert.equal(args[args.indexOf('-f') + 1], 'lavfi');
    assert.equal(args[args.indexOf('-frames:v') + 1], '90');
    assert.equal(args[args.indexOf('-pix_fmt') + 1], 'yuv420p');
    assert.equal(args[args.indexOf('-filter_threads') + 1], '2');
    assert.equal(args[args.indexOf('-threads') + 1], '2');
    assert.ok(args.includes('-an') && args.includes('-nostdin'));
    assert.deepEqual(args.slice(-3), ['-f', 'h264', 'pipe:1']);
    assert.equal(args.filter((arg) => arg === '-i').length, 1);
  }
  const checks = calls.filter((call) => isVerify(call.args));
  assert.deepEqual(
    checks.map((call) => call.input?.length),
    [1001, 1005, 1009],
  );
  for (const { args, limitMs } of checks) {
    assert.equal(limitMs, 10_000);
    assert.ok(args.includes('-xerror') && args.includes('explode'));
    assert.equal(args[args.indexOf('-threads') + 1], '2');
    assert.deepEqual(args.slice(-3), ['-f', 'null', '-']);
  }
  assert.ok(!JSON.stringify(calls.map((call) => call.args)).match(/passwd|libx265|h264_amf|https?:/));
});

test('rows that fail the decode check or a limit are dropped without hiding the others', async () => {
  const signal = new AbortController().signal;
  const short = await benchmarkRender(
    signal,
    ['h264_nvenc', 'h264_amf'],
    fake({
      h264_nvenc: { progress: Buffer.from('frame=89\nprogress=end\n') },
      h264_amf: { progress: Buffer.from('frame=90\nprogress=continue\n') },
    }).execute,
  );
  assert.deepEqual(
    short.samples.map((row) => row.codec),
    ['libx264'],
  );
  assert.equal(short.status, 'ok');
  const limits = await benchmarkRender(
    signal,
    ['h264_nvenc', 'h264_qsv'],
    fake({ libx264: { ms: 0 }, h264_nvenc: { size: 0 }, h264_qsv: { size: 16 * 1024 * 1024 + 1 } }).execute,
  );
  assert.deepEqual(limits, { status: 'unavailable', samples: [] });
  assert.deepEqual(await benchmarkRender(signal, ['h264_nvenc'], fake({ libx264: { ms: 20_001 } }).execute), {
    status: 'ok',
    samples: [{ codec: 'h264_nvenc', ms: [40, 40, 40], bytes: 1002 }],
  });
});

test('a failing encoder gets no row and the total time budget stops later codecs', async () => {
  const signal = new AbortController().signal;
  const failing = fake();
  const result = await benchmarkRender(signal, ['h264_nvenc'], async (args, ...rest) => {
    if (codecOf(args) === 'h264_nvenc') throw Error('no driver');
    return failing.execute(args, ...rest);
  });
  assert.deepEqual(
    result.samples.map((row) => row.codec),
    ['libx264'],
  );
  let now = 0;
  const limits: number[] = [];
  const spent = await benchmarkRender(
    signal,
    ['h264_nvenc', 'h264_qsv'],
    async (_args, _signal, limit) => {
      limits.push(limit);
      now += limit;
      if (now === 20_000) throw Error('first codec timed out');
      return { out: Buffer.alloc(10), ms: limit };
    },
    () => now,
  );
  assert.deepEqual(spent, { status: 'unavailable', samples: [] });
  assert.deepEqual(limits, [20_000, 20_000, 20_000]);
});

test('missing and cancelled runs are reported without starting more work', async () => {
  let started = 0;
  const missing = await benchmarkRender(new AbortController().signal, ['h264_nvenc'], async () => {
    started++;
    throw Object.assign(Error('spawn ffmpeg ENOENT'), { code: 'ENOENT' });
  });
  assert.deepEqual(missing, { status: 'missing', samples: [] });
  assert.equal(started, 1);

  const before = new AbortController();
  before.abort();
  const idle = fake();
  assert.deepEqual(await benchmarkRender(before.signal, ['h264_nvenc'], idle.execute), {
    status: 'cancelled',
    samples: [],
  });
  assert.equal(idle.calls.length, 0);

  // Aborting during the second codec keeps the finished row and discards the partial one.
  const during = new AbortController();
  const running = fake();
  const cancelled = await benchmarkRender(
    during.signal,
    ['h264_nvenc', 'h264_qsv'],
    async (args, ...rest) => {
      const run = await running.execute(args, ...rest);
      if (running.calls.length === 6) during.abort();
      return run;
    },
  );
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(
    cancelled.samples.map((row) => row.codec),
    ['libx264'],
  );
  assert.equal(running.calls.length, 6);
});

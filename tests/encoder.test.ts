import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeEncoders } from '../packages/worker/src/encoder.ts';
test('encoder listing is insufficient without completed frames', async () => {
  const result = await probeEncoders(new AbortController().signal, async (args) => {
    if (args.includes('-encoders'))
      return ' V..... h264_nvenc test\n V..... h264_amf test\n V..... h264_qsv test\n V..... libx264 test';
    assert.ok(!args.includes('libx264'));
    assert.deepEqual(args.slice(-3), ['-f', 'null', '-']);
    if (args.includes('h264_nvenc')) throw Error('no driver');
    return args.includes('h264_qsv') ? 'frame=12\nprogress=end\n' : 'frame=0\nprogress=end\n';
  });
  assert.deepEqual(result, { status: 'verified', verified: ['h264_qsv'] });
});
test('unavailable, missing and cancelled tools are never credited', async () => {
  const c = new AbortController();
  assert.equal(
    (
      await probeEncoders(c.signal, async () => {
        throw Object.assign(Error(), { code: 'ENOENT' });
      })
    ).status,
    'missing',
  );
  assert.equal((await probeEncoders(c.signal, async () => '')).status, 'unsupported');
  c.abort();
  assert.equal((await probeEncoders(c.signal, async () => ' V..... h264_nvenc test')).status, 'unavailable');
});

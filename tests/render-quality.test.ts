import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareFrames, frameBytes } from '../packages/worker/src/render-quality.ts';
test('render verification permits small encoder differences but checks every frame separately', () => {
  const local = Buffer.alloc(90 * frameBytes, 127);
  const other = Buffer.alloc(local.length, 126);
  assert.equal(compareFrames(local, other, 90), 1);
  other.fill(32, 45 * frameBytes, 46 * frameBytes);
  assert.throws(() => compareFrames(local, other, 90), /differ/);
  assert.throws(() => compareFrames(local, local.subarray(1), 90), /incomplete/);
  assert.throws(() => compareFrames(Buffer.alloc(0), Buffer.alloc(0), 0), /incomplete/);
});

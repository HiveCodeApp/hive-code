import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareOutput,
  referenceInput,
  referenceOutput,
  type CheckJob,
} from '../packages/worker/src/compute-reference.ts';

// The fixed numbers below were derived once by a separate naive calculation
// (nested arrays, textbook loops), not by the module under test.

/** FNV-1a over the values as unsigned 32-bit words. */
function fingerprint(values: Int32Array): number {
  let hash = 0x811c9dc5;
  for (const value of values) hash = Math.imul(hash ^ (value >>> 0), 0x01000193) >>> 0;
  return hash;
}

function summary(values: Int32Array) {
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    sum += value;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { sum, min, max, distinct: new Set(values).size };
}

test('matrix input is A then B, varied and within [-8, 8]', () => {
  const input = referenceInput('matrix');
  assert.ok(input instanceof Int32Array);
  assert.equal(input.length, 2 * 128 * 128);
  const a = input.subarray(0, 128 * 128);
  const b = input.subarray(128 * 128);
  assert.deepEqual(summary(a), { sum: 5, min: -8, max: 8, distinct: 17 });
  assert.deepEqual(summary(b), { sum: -14, min: -8, max: 8, distinct: 17 });
  // [0][0], [0][1], [1][0], [37][91], [127][127]
  assert.deepEqual([a[0], a[1], a[128], a[37 * 128 + 91], a[127 * 128 + 127]], [-8, -5, -3, 8, 6]);
  assert.deepEqual([b[0], b[1], b[128], b[37 * 128 + 91], b[127 * 128 + 127]], [-6, 3, 6, 2, 2]);
});

test('matrix output matches known products', () => {
  const output = referenceOutput('matrix');
  assert.ok(output instanceof Int32Array);
  assert.equal(output.length, 128 * 128);
  const known: [row: number, col: number, value: number][] = [
    [0, 0, 77],
    [0, 127, 705],
    [1, 2, -501],
    [37, 91, -59],
    [64, 64, 496],
    [100, 3, 247],
    [127, 0, -453],
    [127, 127, 252],
  ];
  for (const [row, col, value] of known) assert.equal(output[row * 128 + col], value, `C[${row}][${col}]`);
  const { sum, min, max } = summary(output);
  assert.deepEqual({ sum, min, max }, { sum: -3357, min: -1590, max: 1076 });
  assert.equal(fingerprint(output), 1121100536);
});

test('matrix output equals a textbook multiplication of the input', () => {
  const input = referenceInput('matrix');
  const n = 128;
  const expected = new Int32Array(n * n);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum += input[row * n + k] * input[n * n + k * n + col];
      expected[row * n + col] = sum;
    }
  }
  assert.deepEqual(referenceOutput('matrix'), expected);
});

test('stencil input is varied, signed and small', () => {
  const input = referenceInput('stencil');
  assert.ok(input instanceof Int32Array);
  assert.equal(input.length, 256 * 256);
  assert.deepEqual(summary(input), { sum: 24930, min: -20, max: 20, distinct: 41 });
  // [0][0], [0][1], [1][0], [57][200], [255][255]
  assert.deepEqual(
    [input[0], input[1], input[256], input[57 * 256 + 200], input[255 * 256 + 255]],
    [-20, -12, -17, 10, -7],
  );
});

test('stencil output matches known Laplacian values', () => {
  const output = referenceOutput('stencil');
  assert.ok(output instanceof Int32Array);
  assert.equal(output.length, 256 * 256);
  const known: [row: number, col: number, value: number][] = [
    [1, 1, 8],
    [1, 254, -74],
    [2, 3, -74],
    [57, 200, -33],
    [128, 128, 8],
    [200, 17, 8],
    [254, 1, -74],
    [254, 254, 49],
  ];
  for (const [row, col, value] of known) assert.equal(output[row * 256 + col], value, `L[${row}][${col}]`);
  const { sum, min, max } = summary(output);
  assert.deepEqual({ sum, min, max }, { sum: 758, min: -115, max: 90 });
  assert.equal(fingerprint(output), 3067460023);
});

test('stencil output edges are exactly zero and the interior follows the formula', () => {
  const input = referenceInput('stencil');
  const output = referenceOutput('stencil');
  const n = 256;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const at = row * n + col;
      const edge = row === 0 || col === 0 || row === n - 1 || col === n - 1;
      const expected = edge
        ? 0
        : input[at - n] + input[at + n] + input[at + 1] + input[at - 1] - 4 * input[at];
      if (output[at] !== expected || Object.is(output[at], -0)) {
        assert.fail(`cell [${row}][${col}] is ${output[at]}, expected ${expected}`);
      }
    }
  }
});

for (const job of ['matrix', 'stencil'] satisfies CheckJob[]) {
  test(`${job} results are repeatable and never share a buffer`, () => {
    const input = referenceInput(job);
    const output = referenceOutput(job);
    assert.notEqual(referenceInput(job), input);
    assert.notEqual(referenceOutput(job), output);
    assert.notEqual(referenceInput(job).buffer, input.buffer);
    assert.notEqual(referenceOutput(job).buffer, output.buffer);

    const inputPrint = fingerprint(input);
    const outputPrint = fingerprint(output);
    input.fill(7);
    output.fill(7);
    assert.equal(fingerprint(referenceInput(job)), inputPrint);
    assert.equal(fingerprint(referenceOutput(job)), outputPrint);
    assert.equal(compareOutput(job, referenceOutput(job)), true);
  });

  test(`${job} comparison accepts only the exact output`, () => {
    const good = referenceOutput(job);
    assert.equal(compareOutput(job, good), true);
    assert.equal(compareOutput(job, Int32Array.from(good)), true);

    for (const at of [0, 1, good.length >> 1, good.length - 1]) {
      const wrong = Int32Array.from(good);
      wrong[at] += 1;
      assert.equal(compareOutput(job, wrong), false, `changed value at ${at}`);
    }
    assert.equal(compareOutput(job, good.subarray(0, good.length - 1)), false);
    const longer = new Int32Array(good.length + 1);
    longer.set(good);
    assert.equal(compareOutput(job, longer), false);
    assert.equal(compareOutput(job, new Int32Array(0)), false);
    assert.equal(compareOutput(job, new Int32Array(good.length)), false);
    assert.equal(compareOutput(job, referenceInput(job)), false);
    const other: CheckJob = job === 'matrix' ? 'stencil' : 'matrix';
    assert.equal(compareOutput(job, referenceOutput(other)), false);
  });
}

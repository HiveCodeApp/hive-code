// A small CPU correctness check: two fixed integer workloads whose inputs and
// expected outputs are derived from closed-form formulas, so any device can
// reproduce them exactly. Pure arithmetic with no platform dependencies.

export type CheckJob = 'matrix' | 'stencil';

/** Matrix job: A and B are MATRIX_SIZE x MATRIX_SIZE, row-major. */
export const MATRIX_SIZE = 128;
/** Stencil job: the grid is STENCIL_SIZE x STENCIL_SIZE, row-major. */
export const STENCIL_SIZE = 256;

// Matrix entries lie in [-8, 8], so each output entry is bounded by
// 128 * 8 * 8 = 8192. Stencil cells lie in [-20, 20], so each output cell is
// bounded by 8 * 20 = 160. Both are far inside the Int32 range.

function matrixA(row: number, col: number): number {
  return ((row * 5 + col * 3 + ((row * col) % 7)) % 17) - 8;
}

function matrixB(row: number, col: number): number {
  return ((row * 11 + col * 7 + (((row + 2) * (col + 1)) % 5)) % 17) - 8;
}

function stencilCell(row: number, col: number): number {
  return ((col * col + 3 * row * row + 5 * row * col + 7 * col) % 41) - 20;
}

function matrixInput(): Int32Array {
  const n = MATRIX_SIZE;
  const input = new Int32Array(2 * n * n);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      input[row * n + col] = matrixA(row, col);
      input[n * n + row * n + col] = matrixB(row, col);
    }
  }
  return input;
}

function stencilInput(): Int32Array {
  const n = STENCIL_SIZE;
  const input = new Int32Array(n * n);
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) input[row * n + col] = stencilCell(row, col);
  }
  return input;
}

function multiply(input: Int32Array): Int32Array {
  const n = MATRIX_SIZE;
  const b = n * n;
  const output = new Int32Array(n * n);
  for (let row = 0; row < n; row++) {
    for (let k = 0; k < n; k++) {
      const a = input[row * n + k];
      if (a === 0) continue;
      for (let col = 0; col < n; col++) output[row * n + col] += a * input[b + k * n + col];
    }
  }
  return output;
}

function laplacian(input: Int32Array): Int32Array {
  const n = STENCIL_SIZE;
  // Edge cells keep the zero the array is created with.
  const output = new Int32Array(n * n);
  for (let row = 1; row < n - 1; row++) {
    for (let col = 1; col < n - 1; col++) {
      const at = row * n + col;
      output[at] = input[at - n] + input[at + n] + input[at + 1] + input[at - 1] - 4 * input[at];
    }
  }
  return output;
}

/**
 * The job's input, built fresh on every call.
 * - `matrix`: A followed by B, each 128x128 row-major (32768 values in [-8, 8]).
 * - `stencil`: one 256x256 row-major grid (65536 values in [-20, 20]).
 */
export function referenceInput(job: CheckJob): Int32Array {
  return job === 'matrix' ? matrixInput() : stencilInput();
}

/**
 * The job's expected output, built fresh on every call.
 * - `matrix`: A*B, 128x128 row-major.
 * - `stencil`: one step of north + south + east + west - 4*center on interior
 *   cells, 256x256 row-major, with every edge cell exactly 0.
 */
export function referenceOutput(job: CheckJob): Int32Array {
  return job === 'matrix' ? multiply(matrixInput()) : laplacian(stencilInput());
}

/** True only when `actual` has the expected length and every value matches. */
export function compareOutput(job: CheckJob, actual: Int32Array): boolean {
  const expected = referenceOutput(job);
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

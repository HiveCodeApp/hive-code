import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workloadBudget } from '../packages/worker/src/workload-budget.ts';
import { inferCompute } from '../packages/worker/src/task-compute.ts';

const GiB = 1024 ** 3;
const host = { cores: 16, memoryTotal: 32 * GiB, memoryAvailable: 20 * GiB };
test('automatic heavy limits leave room for chat and adapt to cores, memory and the global limit', () => {
  assert.deepEqual(workloadBudget(host, 8, null), { configured: null, automatic: 4, limit: 4, capacity: 4 });
  assert.equal(workloadBudget(host, 4, null).limit, 3);
  assert.equal(workloadBudget(host, 1, null).limit, 1);
  assert.equal(workloadBudget({ ...host, cores: 3 }, 8, null).limit, 1);
  assert.equal(
    workloadBudget({ ...host, memoryTotal: 16 * GiB, memoryAvailable: 12 * GiB }, 8, null).limit,
    2,
  );
  assert.equal(workloadBudget({ ...host, cores: NaN }, 8, null).limit, 1);
  assert.deepEqual(workloadBudget(host, 3, 8), { configured: 8, automatic: 2, limit: 3, capacity: 3 });
});
test('even manual limits respect protected memory and reject missing or inconsistent readings', () => {
  for (const memoryAvailable of [0, 4 * GiB, NaN, Infinity, 33 * GiB, -1]) {
    assert.equal(workloadBudget({ ...host, memoryAvailable }, 8, 8).capacity, 0);
  }
  assert.equal(workloadBudget({ ...host, memoryAvailable: 6 * GiB }, 8, 8).capacity, 2);
  assert.equal(workloadBudget({ ...host, memoryTotal: 4 * GiB, memoryAvailable: 2 * GiB }, 8, 8).capacity, 1);
});
test('direct builds and test commands count without treating normal authoring as execution', () => {
  for (const prompt of [
    'cargo build --release',
    'pnpm run build',
    'cmake --build .',
    'make -j2',
    'dotnet build',
  ])
    assert.equal(inferCompute(prompt).workload, 'build', prompt);
  for (const prompt of [
    'node --test',
    'pnpm test',
    'go test ./...',
    'pytest -q',
    'Run the script. Then run tests.',
    'Run it and compile the project.',
  ])
    assert.notEqual(inferCompute(prompt).workload, 'general', prompt);
  for (const prompt of [
    'Make a green button',
    'Explain cargo build',
    'pnpm test failed yesterday',
    'pytest --help',
    'npm test\noutput',
    'Write a test plan',
  ])
    assert.equal(inferCompute(prompt).workload, 'general', prompt);
});

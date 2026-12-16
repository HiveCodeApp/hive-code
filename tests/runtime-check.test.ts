import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { runtimeCheck } from '../apps/server/src/runtime-check.ts';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { runtimeMaxAge, type CardRuntime } from '../packages/worker/src/runtime-evidence.ts';
import { appleAdapters, type Inventory } from '../packages/worker/src/inventory.ts';
import { taskIntent } from '../packages/contracts/src/compute.ts';

const card = { name: 'NVIDIA test GPU', vramBytes: 12 * 2 ** 30, driver: null };
const good: CardRuntime = { backend: 'cuda', driver: true, torch: true };
const inventory: Inventory = {
  os: 'Windows',
  arch: 'x64',
  cpu: 'test',
  physicalCores: 4,
  logicalCores: 8,
  memoryBytes: 16 * 2 ** 30,
  gpus: [card],
  graphicsStatus: 'detected',
  battery: null,
  warnings: [],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

async function until(ready: () => boolean | Promise<boolean>) {
  // Counting attempts would give a faster machine less time.
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (await ready()) return;
    await wait(15);
  }
  assert.fail('check did not settle');
}

test('GPU results expire at the boundary, refresh and clock rollback invalidate old results', async () => {
  let now = 1_800_000_000_000;
  const service = runtimeCheck(
    '.',
    () => {},
    async () => [good],
    () => now,
  );
  for (const step of [runtimeMaxAge, -1, 0]) {
    assert.equal(service.start(inventory), true);
    await until(() => !service.busy());
    assert.deepEqual(service.state().runtime, { checkedAt: now, cards: [good] });
    now += step;
    if (!step) service.reset();
    assert.equal(service.state().runtime, undefined);
    now -= step;
    assert.equal(service.state().runtime, undefined);
  }
  assert.equal(service.start({ ...inventory, gpus: [] }), false);
  assert.equal(service.start(null), false);
  await service.close();
});

test('a recheck withdraws the old result, including when interrupted or unavailable', async () => {
  const held = deferred<(CardRuntime | null)[]>();
  let calls = 0;
  const check = runtimeCheck(
    '.',
    () => {},
    async () => {
      if (++calls === 1) return [good];
      if (calls === 2) return held.promise;
      if (calls === 3) return null;
      if (calls === 4) return [null];
      throw Error('private error');
    },
  );
  const run = async () => {
    assert.ok(check.start(inventory));
    await until(() => !check.busy());
    return check.state().phase;
  };
  assert.equal(await run(), 'complete');
  assert.ok(check.start(inventory));
  assert.equal(check.state().runtime, undefined);
  assert.equal(check.start(inventory), false);
  check.cancel();
  held.resolve([good]);
  await until(() => !check.busy());
  assert.equal(check.state().phase, 'cancelled');
  assert.equal(await run(), 'missing');
  assert.equal(await run(), 'unknown');
  assert.equal(await run(), 'unknown');
  assert.equal(check.state().runtime, undefined);
  await check.close();
});

test('the authenticated host check gates work, releases a queued PyTorch job and drains on update', async (t) => {
  let held = deferred<CardRuntime[]>();
  let signal: AbortSignal | undefined;
  const app = await serve({
    // Real CPU load would hold the job this test waits for.
    sampleHost: () => syntheticSample(),
    db: ':memory:',
    cwd: process.cwd(),
    available: ['demo'],
    limit: 1,
    port: 0,
    discover: async () => inventory,
    sampleGpu: async () => [],
    checkRuntimes: async (_, names, s) => {
      assert.deepEqual(names, [card.name]);
      signal = s;
      return held.promise;
    },
  });
  t.after(async () => {
    held.resolve([]);
    await app.close();
  });
  const { origin } = app;
  const cookie = 'hive=' + app.createSession();
  const state = async () => (await fetch(origin + '/api/state', { headers: { cookie } })).json();
  const post = async (data: unknown, path = '/api/runtimes', auth = cookie) =>
    (
      await fetch(origin + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, cookie: auth },
        body: JSON.stringify(data),
      })
    ).status;
  await until(async () => (await state()).inventoryStatus === 'ready');
  assert.equal(await post('start', '/api/runtimes', ''), 401);
  assert.equal(await post({ path: 'untrusted' }), 400);
  assert.equal(
    await post(
      {
        key: randomUUID(),
        command: { kind: 'create', provider: 'demo', prompt: 'Train the PyTorch model on CUDA' },
      },
      '/api/command',
    ),
    200,
  );
  await until(async () => /PyTorch GPU check/.test((await state()).threads[0].reason));
  assert.equal(signal, undefined);
  assert.equal(await post('start'), 202);
  assert.equal(await post('start'), 409);
  assert.equal(await post('start', '/api/inventory'), 409);
  assert.equal(await post('start', '/api/encoder'), 409);
  assert.equal((await state()).hardware.phase, 'checking');
  held.resolve([good]);
  await until(async () => (await state()).threads[0].status === 'idle');
  const done = await state();
  assert.equal(done.threads[0].lastCompute.use, 'gpu');
  assert.deepEqual(done.hardware.local.gpus[0].runtime, good);
  assert.equal(await post('start', '/api/inventory'), 202);
  assert.equal((await state()).hardware.runtime, undefined);

  held = deferred<CardRuntime[]>();
  assert.equal(await post('start'), 202);
  app.setDraining(true);
  assert.equal((signal as AbortSignal | undefined)?.aborted, true);
  assert.equal(app.readyToRestart(), false);
  held.resolve([good]);
  await until(app.readyToRestart);
  assert.equal((await state()).hardware.runtime, undefined);
  assert.equal(await post('start'), 409);
});

test('PyTorch intent follows a short continuation, and drops on a topic change', () => {
  const task = taskIntent('Train the PyTorch model locally using CUDA');
  assert.ok(task.torch);
  assert.ok(taskIntent('Try that again', 'auto', task).torch);
  assert.equal(taskIntent('Compile the app', 'auto', task).torch, undefined);
  assert.equal(taskIntent('Explain the PyTorch CUDA implementation').demand, 'cpu');
});

test('Apple inventory reads adapter names without estimating dedicated VRAM from shared memory', () => {
  assert.deepEqual(
    appleAdapters(
      JSON.stringify({ SPDisplaysDataType: [{ sppci_model: ' Apple M3 ', private: 'discard' }] }),
    ),
    [{ name: 'Apple M3', driver: null, vramBytes: null }],
  );
  assert.throws(() => appleAdapters('{"SPDisplaysDataType":[{}]}'));
});

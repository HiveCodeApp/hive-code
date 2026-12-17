import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { serve } from '../apps/server/src/server.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';
import { defaultLimits, type MachineLimits } from '../packages/contracts/src/machine-limits.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const card = { name: 'NVIDIA test GPU', vramBytes: 8 * 2 ** 30, driver: null };
const load = { utilization: 0.6, freeBytes: 2048 * 2 ** 20 };
const configured = {
  maxGpuPercent: 61,
  minGpuFreeMiB: 2048,
  batteryFloor: 30,
};

async function until(read: () => boolean | Promise<boolean>, label: string) {
  for (let i = 0; i < 500; i++) {
    if (await read()) return;
    await wait(20);
  }
  assert.fail('Timed out waiting for ' + label);
}

async function fixture(t: TestContext, onBattery = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-machine-limits-')));
  const accountRoot = join(root, 'home');
  const cwd = join(root, 'project');
  for (const path of [accountRoot, cwd]) mkdirSync(path, { mode: 0o700 });
  const desktop = { onBattery };
  const open = () =>
    serve({
      accountRoot,
      cwd,
      db: ':memory:',
      port: 0,
      limit: 2,
      available: ['demo'],
      simulation: demo(0),
      sampleHost: () => syntheticSample(),
      sampleGpu: async () => [{ name: card.name, totalBytes: card.vramBytes, ...load }],
      sampleUse: async () => ({ sampledAt: Date.now(), onBattery, batteryPercent: 30 }),
      desktopUse: () => desktop,
      discover: async () => ({
        os: 'Windows',
        arch: 'x64',
        cpu: 'Fixture',
        physicalCores: 4,
        logicalCores: 8,
        memoryBytes: 16 * 2 ** 30,
        graphicsStatus: 'detected',
        gpus: [card],
        battery: null,
        warnings: [],
      }),
    });
  let app: Awaited<ReturnType<typeof serve>> | undefined;
  let cookie = '';
  t.after(async () => {
    try {
      await app?.close();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  async function state(): Promise<Snapshot> {
    const response = await fetch(app!.origin + '/api/state', {
      headers: { cookie },
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const hardware = async () => (await state()).hardware!;
  async function restart() {
    await app?.close();
    app = undefined;
    app = await open();
    cookie = 'hive=' + app.createSession();
    await until(async () => (await state()).inventoryStatus === 'ready', 'fixture inventory');
  }
  await restart();
  async function post(path: string, data: unknown, auth = cookie) {
    const { origin } = app!;
    const response = await fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: auth },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(12000),
    });
    return { status: response.status, body: await response.json() };
  }
  async function request(path: string, data: unknown) {
    const result = await post(path, data);
    assert.equal(result.status, 200, path);
    return result.body;
  }
  const save = (previous: MachineLimits, limits: MachineLimits) =>
    request('machine-limits', { previous, limits });
  async function submit(compute?: 'gpu') {
    const id = await request('command', {
      key: randomUUID(),
      command: { kind: 'create', provider: 'demo', prompt: 'Summarize the notes', isolated: false, compute },
    });
    return async () => (await state()).threads.find((item) => item.id === id)!;
  }
  async function local(compute?: 'gpu') {
    const thread = await submit(compute);
    await until(async () => (await thread()).status === 'idle', 'local demo turn');
    assert.equal((await thread()).lastCompute?.use, compute ?? 'cpu');
  }
  return {
    accountRoot,
    cwd,
    desktop,
    restart,
    state,
    hardware,
    post,
    request,
    save,
    submit,
    local,
    session: () => 'hive=' + app!.createSession(),
  };
}

test('only an authenticated owner can save valid limits and one concurrent edit survives restart', async (t) => {
  const host = await fixture(t);
  const update = { previous: defaultLimits, limits: configured };
  assert.equal((await host.post('machine-limits', update, '')).status, 401);
  for (const data of [
    { limits: configured },
    { ...update, extra: true },
    { ...update, previous: { ...defaultLimits, batteryFloor: -1 } },
    ...[
      { maxGpuPercent: 91 },
      { minGpuFreeMiB: 255 },
      { batteryFloor: 101 },
      { batteryFloor: 1.5 },
      { workerIdleMinutes: 2 },
      { unknown: true },
    ].map((fields) => ({ ...update, limits: { ...configured, ...fields } })),
  ])
    assert.equal((await host.post('machine-limits', data)).status, 400);
  assert.deepEqual((await host.hardware()).control?.limits, defaultLimits);

  const choices = [configured, { ...configured, batteryFloor: 50 }];
  const edits = await Promise.all(
    choices.map((limits) => host.post('machine-limits', { previous: defaultLimits, limits }, host.session())),
  );
  assert.deepEqual(edits.map((edit) => edit.status).sort(), [200, 409]);
  const winner = choices[edits.findIndex((edit) => edit.status === 200)];
  assert.deepEqual((await host.hardware()).control?.limits, winner);
  await host.restart();
  assert.equal((await host.post('machine-limits', update)).status, 409);
  assert.deepEqual((await host.hardware()).control?.limits, winner);
});

test('damaged settings hold the GPU until an owner repairs them', async (t) => {
  const host = await fixture(t);
  writeFileSync(join(host.accountRoot, 'machine-limits.json'), '{');
  await host.restart();
  const { local, control } = await host.hardware();
  assert.equal(local.gpuPause, 'settings');
  assert.ok(control);
  assert.equal(control.paused, 'unknown');
  assert.equal(control.damaged, true);
  await host.local();
  await host.save(control.limits, defaultLimits);
  assert.equal((await host.hardware()).control?.damaged, undefined);
  assert.equal((await host.hardware()).local.gpuBusy, false);
});

test('live battery, GPU load and free memory limits leave ordinary CPU work available', async (t) => {
  const host = await fixture(t, true);
  await host.save(defaultLimits, configured);
  const battery = await host.hardware();
  assert.equal(battery.control?.batteryPercent, 30);
  assert.equal(battery.control?.paused, 'battery');
  assert.equal(battery.local.onBattery, true);
  assert.equal(battery.local.gpuPause, 'battery');
  assert.equal(battery.local.gpuBusy, true);
  const queued = await host.submit('gpu');
  await until(async () => /battery/i.test((await queued()).reason ?? ''), 'battery hold');
  await host.local();
  assert.equal((await queued()).status, 'queued');

  const safe = { ...configured, batteryFloor: 29 };
  await host.save(configured, safe);
  await until(async () => (await queued()).status === 'idle', 'GPU turn after lowering battery floor');
  assert.equal((await queued()).lastCompute?.use, 'gpu');
  assert.equal((await host.hardware()).control?.paused, undefined);
  assert.equal((await host.hardware()).local.gpuBusy, false);
  const busy = { ...safe, maxGpuPercent: 60 };
  const low = { ...safe, minGpuFreeMiB: 2049 };
  for (const limits of [busy, low]) {
    await host.save(safe, limits);
    const state = await host.hardware();
    assert.deepEqual(state.cards, [load]);
    assert.equal(state.local.gpuPause, 'limits');
    assert.equal(state.local.gpuBusy, true);
    assert.equal(state.control?.paused, undefined);
    await host.save(limits, safe);
    assert.equal((await host.hardware()).local.gpuBusy, false);
  }
  host.desktop.onBattery = false;
  await host.save(safe, configured);
  const plugged = await host.hardware();
  assert.equal(plugged.control?.batteryPercent, null);
  assert.equal(plugged.local.gpuBusy, false);
  await host.local('gpu');
});

test('limits saved with the paired worker settings still load', async (t) => {
  const host = await fixture(t);
  writeFileSync(
    join(host.accountRoot, 'machine-limits.json'),
    JSON.stringify({ ...configured, workerIdleMinutes: 2, preferFaster: false }),
  );
  await host.restart();
  const { control } = await host.hardware();
  assert.deepEqual(control?.limits, configured);
  assert.equal(control?.damaged, undefined);
  await host.save(configured, defaultLimits);
  assert.deepEqual((await host.hardware()).control?.limits, defaultLimits);
});

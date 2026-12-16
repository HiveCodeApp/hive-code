import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { serve } from '../apps/server/src/server.ts';
import type { DeviceState } from '../packages/contracts/src/device-link.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';
import { defaultLimits, type MachineLimits } from '../packages/contracts/src/machine-limits.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import type { MachineActivity } from '../packages/worker/src/pairing.ts';

const card = { name: 'NVIDIA test GPU', vramBytes: 8 * 2 ** 30, driver: null };
const load = { utilization: 0.6, freeBytes: 2048 * 2 ** 20 };
const configured = {
  maxGpuPercent: 61,
  minGpuFreeMiB: 2048,
  batteryFloor: 30,
  workerIdleMinutes: 2,
  preferFaster: false,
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
  const folder = join(root, 'sync');
  for (const path of [accountRoot, cwd, folder]) mkdirSync(path, { mode: 0o700 });
  const desktop = { onBattery, idleSeconds: 120 as number | null };
  const packets: { packet: Buffer; port: number; address: string }[] = [];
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
      sampleUse: async () => ({ sampledAt: Date.now(), onBattery, batteryPercent: 30, idleSeconds: null }),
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
      wakeOptions: {
        interfaces: () => ({ test: [{ family: 'IPv4', address: '192.168.3.4', internal: false }] }),
        createSocket: () => ({
          on() {},
          bind(_port, _address, ready) {
            ready();
          },
          setBroadcast() {},
          send(packet, port, address, done) {
            packets.push({ packet, port, address });
            done(null);
          },
          close() {},
        }),
      },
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
  const pair = (data: unknown): Promise<DeviceState> => request('pairing', data);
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
    folder,
    desktop,
    packets,
    restart,
    state,
    hardware,
    post,
    request,
    pair,
    save,
    submit,
    local,
    session: () => 'hive=' + app!.createSession(),
  };
}
type Host = Awaited<ReturnType<typeof fixture>>;

async function trust(owner: Host, peer: Host) {
  const invite = await owner.pair({ kind: 'invite' });
  const joined = await peer.pair({ kind: 'join', code: invite.code, name: 'Test desktop' });
  const submitted = await owner.pair({ kind: 'submit', code: joined.code });
  const id = submitted.devices[0].id;
  await owner.pair({ kind: 'approve', id });
  return { id, target: joined.targets[0] };
}

test('only an authenticated owner can save valid limits and one concurrent edit survives restart', async (t) => {
  const host = await fixture(t);
  const update = { previous: defaultLimits, limits: configured };
  assert.equal((await host.post('machine-limits', update, '')).status, 401);
  for (const data of [
    { limits: configured },
    { ...update, extra: true },
    { ...update, previous: { ...defaultLimits, workerIdleMinutes: -1 } },
    ...[
      { maxGpuPercent: 91 },
      { minGpuFreeMiB: 255 },
      { batteryFloor: 101 },
      { workerIdleMinutes: 1.5 },
      { preferFaster: 'yes' },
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

test('damaged settings hold the GPU and worker until an owner repairs them', async (t) => {
  const host = await fixture(t);
  writeFileSync(join(host.accountRoot, 'machine-limits.json'), '{');
  await host.restart();
  const { local, control } = await host.hardware();
  assert.equal(local.gpuPause, 'settings');
  assert.ok(control);
  assert.equal(control.paused, 'unknown');
  assert.equal(control.damaged, true);
  assert.equal(control.limits.preferFaster, false);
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

test('recent input hides an incoming offer without spending it or blocking local GPU work', async (t) => {
  const worker = await fixture(t);
  const sender = await fixture(t);
  // The handoff service requires a clean revision before it can offer one task.
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: worker.cwd, timeout: 10000, stdio: 'ignore' });
  git('init', '-q');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--allow-empty',
    '-qm',
    'test',
  );
  const { id: peer } = await trust(worker, sender);
  const { id, target } = await trust(sender, worker);
  await worker.pair({ kind: 'sync', folder: worker.folder });
  const file = join(worker.folder, `hive-v1-${target}-${id}.json`);
  const activity = (): MachineActivity => JSON.parse(JSON.parse(readFileSync(file, 'utf8')).payload).activity;
  await until(() => existsSync(file), 'initial report');
  await worker.request('task-handoff', { kind: 'allow', peer, provider: 'demo' });
  await until(() => !!activity().taskGrant, 'worker grant');
  const grant = activity().taskGrant!;
  assert.equal(grant.forDevice, peer);

  worker.desktop.idleSeconds = 119;
  await worker.save(defaultLimits, configured);
  await until(() => !activity().taskGrant, 'withdrawn offer');
  assert.equal((await worker.hardware()).control?.paused, 'interactive');
  assert.equal((await worker.state()).handoff?.state?.phase, 'waiting');
  assert.doesNotMatch(JSON.stringify(activity()), /idleSeconds|batteryPercent|workerIdleMinutes/);
  await worker.local('gpu');
  worker.desktop.idleSeconds = null;
  const unknown = await worker.hardware();
  assert.equal(unknown.control?.idleSupported, false);
  assert.equal(unknown.control?.paused, 'unknown');
  worker.desktop.idleSeconds = 120;
  assert.equal((await worker.hardware()).control?.paused, undefined);
  // Publish immediately instead of sleeping through the normal sync interval.
  await worker.save(configured, { ...configured, preferFaster: true });
  await until(() => !!activity().taskGrant, 'restored offer');
  const restored = activity().taskGrant!;
  assert.ok(restored.code === grant.code);
  assert.equal(restored.expiresAt, grant.expiresAt);
  assert.deepEqual(restored.gpuLimits, { maxGpuPercent: 61, minGpuFreeMiB: 2048 });
});

test('only an owner can configure and explicitly wake a trusted peer', async (t) => {
  const host = await fixture(t);
  const { id } = await trust(host, await fixture(t));
  const mac = '02:AB:CD:01:23:45';
  const set = { kind: 'set', id, mac };
  const wake = { kind: 'wake', id };
  const forget = { kind: 'forget', id };
  for (const data of [set, wake, forget]) assert.equal((await host.post('peer-wake', data, '')).status, 401);
  assert.equal((await host.post('peer-wake', { ...wake, port: 7 })).status, 400);
  assert.equal((await host.post('peer-wake', { ...set, mac: 'ff:ff:ff:ff:ff:ff' })).status, 409);
  assert.equal((await host.post('peer-wake', wake)).status, 409);
  await host.request('peer-wake', set);
  await host.restart();
  const state = await host.state();
  assert.deepEqual(state.wakeConfigured, [id]);
  assert.doesNotMatch(JSON.stringify(state), /02:?ab:?cd:?01:?23:?45/i);
  assert.equal(host.packets.length, 0);
  await host.request('peer-wake', wake);
  assert.equal((await host.post('peer-wake', wake)).status, 409);
  assert.deepEqual(host.packets, [
    {
      packet: Buffer.from('ff'.repeat(6) + '02abcd012345'.repeat(16), 'hex'),
      port: 9,
      address: '255.255.255.255',
    },
  ]);
  await host.request('peer-wake', forget);
  assert.deepEqual((await host.state()).wakeConfigured, []);
  await host.request('peer-wake', set);
  await host.pair({ kind: 'revoke', id });
  assert.deepEqual((await host.state()).wakeConfigured, []);
  assert.equal((await host.post('peer-wake', set)).status, 409);
  assert.equal((await host.post('peer-wake', wake)).status, 409);
  assert.equal(host.packets.length, 1);
});

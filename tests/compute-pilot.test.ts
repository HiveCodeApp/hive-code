// Offline field trial. Pairing, signed reports, task delivery and CPU calculations are real.
// The GPU, driver check, project revision and provider are simulated. No accelerator is used.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { openMachinePool } from '../apps/server/src/pool.ts';
import { availableCards } from '../packages/contracts/src/compute.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';
import { referenceOutput, type CheckJob } from '../packages/worker/src/compute-reference.ts';
import { taskResult } from '../packages/worker/src/task-proof.ts';

const GiB = 1024 ** 3;
const jobs = ['matrix', 'stencil'] as const;
// Independent textbook results from compute-reference.test.ts, condensed to fit a task reply.
const known = { matrix: '1121100536', stencil: '3067460023' };
function calculate(job: CheckJob) {
  let hash = 0x811c9dc5;
  for (const value of referenceOutput(job)) hash = Math.imul(hash ^ value, 0x01000193) >>> 0;
  return String(hash);
}

async function until(done: () => boolean) {
  for (let i = 0; i < 1200; i++) {
    if (done()) return;
    await wait(5);
  }
  assert.fail('The compute trial did not settle.');
}

async function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-compute-pilot-'));
  function dir(name: string) {
    const path = join(root, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  }
  const folder = dir('mail');
  const gpus = [{ name: 'NVIDIA simulated GPU', vramBytes: 16 * GiB }];
  const gpuLoad = [{ freeBytes: 8 * GiB, utilization: 0.05 }];
  const runtime = { checkedAt: Date.now(), cards: [{ backend: 'cuda' as const, driver: true }] };
  const activity = {
    agents: 0,
    cpuPercent: 8,
    memoryAvailable: 12 * GiB,
    diskAvailable: 80 * GiB,
    diskTotal: 120 * GiB,
    gpuBusy: false,
    onBattery: false,
  };
  function side(name: string, cards: ComputeHost['gpus']) {
    const home = dir(name);
    const cwd = dir(name + '-project');
    const link = openDeviceLink(home);
    const pool = openMachinePool(home);
    const hardware = (): ComputeHost => ({
      ...activity,
      local: true,
      id: 'local',
      ageMs: 0,
      memoryTotal: 16 * GiB,
      gpus: cards,
    });
    const runs: CheckJob[] = [];
    const engine = new Engine({
      cwd,
      db: join(home, 'threads.db'),
      available: ['demo'],
      autoTitles: () => false,
      hardware,
      blocked: () => null,
      run: async ({ prompt, emit }) => {
        const job = jobs.find((name) => prompt.includes(name));
        assert.ok(job);
        runs.push(job);
        emit({ type: 'text', text: calculate(job) });
      },
    });
    const service = link.tasks({
      cwd,
      engine,
      folder: () => folder,
      pool: () => pool.machines(),
      local: hardware,
      blocked: () => false,
      notify: () => {},
      stamp: async () => 'a'.repeat(40),
      intervalMs: 5,
    });
    return { link, pool, engine, service, runs };
  }
  const sender = side('sender', []);
  const worker = side('worker', availableCards(gpus, gpuLoad, runtime));
  t.after(async () => {
    for (const side of [sender, worker]) {
      await side.service.close();
      await side.engine.close();
      side.pool.close();
      side.link.close();
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  function pair(host: typeof sender, device: typeof sender) {
    const { code } = host.link.request({ kind: 'invite' });
    const reply = device.link.request({ kind: 'join', code, name: 'pilot' });
    host.link.request({ kind: 'submit', code: reply.code });
    host.link.request({ kind: 'approve', id: device.link.deviceId });
    return reply.targets[0];
  }
  const hub = pair(sender, worker);
  pair(worker, sender);
  const peer = worker.link.deviceId;
  await sender.service.request({ kind: 'placement', id: peer, enabled: true });
  async function offer() {
    await worker.service.request({ kind: 'allow', peer: sender.link.deviceId, provider: 'demo' });
    const taskGrant = worker.service.grant();
    assert.ok(taskGrant);
    const report = worker.link.report(
      hub,
      { os: 'linux', arch: 'x64', logicalCores: 8, memoryBytes: 16 * GiB, gpus, encoders: [] },
      { ...activity, gpuLoad, runtime, taskGrant },
    );
    assert.ok(sender.link.accept(report));
    return { kind: 'send', provider: 'demo', peer, code: taskGrant.code, compute: 'auto', automatic: true };
  }
  return { sender, worker, offer };
}

test('each simulated CUDA assignment delivers its own CPU reference result exactly once', async (t) => {
  const { sender, worker, offer } = await setup(t);
  for (const job of jobs) {
    const prompt = `Run the ${job} simulation on CUDA`;
    const id = await sender.service.request({ ...(await offer()), prompt });
    await until(() => !sender.service.busy() && !worker.service.busy());
    const record = sender.engine.list.find((thread) => thread.id === id);
    assert.ok(record?.paired?.delivered, sender.service.state()?.message);
    const execution = worker.engine.list.find((thread) => thread.transferId === record.transferId);
    assert.ok(execution?.paired?.delivered, worker.service.state()?.message);
    assert.equal(execution.lastCompute?.use, 'gpu');
    assert.equal(execution.lastCompute?.intent.backend, 'cuda');
    const expected = taskResult(execution.paired.proof, 'gpu', known[job]);
    assert.deepEqual(record.paired.proof, expected.proof);
    assert.equal(record.paired.use, expected.use);
    assert.equal(record.paired.digest, expected.digest);
    assert.equal(execution.paired.digest, expected.digest);
    assert.deepEqual(
      record.messages.filter((m) => m.role === 'assistant').map((m) => m.text),
      [known[job]],
    );
  }
  assert.deepEqual(worker.runs, jobs);
  assert.deepEqual(sender.runs, []);
  assert.equal(sender.engine.list.length, jobs.length);
});

test('a CUDA job waits for enough free VRAM while independent matrix tests run locally', async (t) => {
  const { sender, worker, offer } = await setup(t);
  const send = await offer();
  const gpu = 'Run the stencil simulation on CUDA. It needs 12 GiB of VRAM.';
  const cpu = 'Run the matrix unit tests';
  for (const prompt of [gpu, cpu])
    await assert.rejects(sender.service.request({ ...send, prompt }), /Placement changed/);
  const create = (key: string, prompt: string) => {
    const id = sender.engine.command(key, { kind: 'create', provider: 'demo', prompt });
    return sender.engine.list.find((thread) => thread.id === id)!;
  };
  const queued = create('simulation', gpu);
  const local = create('tests', cpu);
  sender.engine.tick();
  await until(() => local.status === 'idle');
  assert.equal(queued.status, 'queued');
  assert.match(queued.reason!, /GPU required/);
  assert.equal(local.lastCompute?.use, 'cpu');
  assert.deepEqual(
    local.messages.filter((m) => m.role === 'assistant').map((m) => m.text),
    [known.matrix],
  );
  assert.deepEqual(sender.runs, ['matrix']);
  assert.deepEqual(worker.runs, []);
  assert.equal(worker.service.grant()?.code, send.code);
});

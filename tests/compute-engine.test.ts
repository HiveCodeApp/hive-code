import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Engine } from '../packages/core/src/engine.ts';
import { command, type Command } from '../packages/contracts/src/index.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';
import { gpuMonitor } from '../apps/server/src/compute.ts';
import type { Inventory } from '../packages/worker/src/inventory.ts';
import { syntheticSample, type HostSample } from '../packages/worker/src/host.ts';
import { AdmissionGate } from '../packages/worker/src/admission.ts';

const GiB = 1024 ** 3;
const card = { name: 'NVIDIA private machine label', vramBytes: 16 * GiB };
async function until(done: () => boolean) {
  for (let i = 0; i < 150; i++) {
    if (done()) return;
    await wait(5);
  }
  assert.fail('turn did not settle');
}
function harness(t: TestContext, gate?: AdmissionGate) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-compute-'));
  const host: ComputeHost = {
    local: true,
    id: 'local',
    ageMs: 0,
    agents: 0,
    gpus: [card],
    cpuPercent: 8,
    memoryAvailable: 12 * GiB,
    memoryTotal: 16 * GiB,
    diskAvailable: 80 * GiB,
    diskTotal: 120 * GiB,
    gpuBusy: false,
    onBattery: null,
  };
  const commands: string[] = [];
  const holds: (() => void)[] = [];
  let hold = false;
  const open = () =>
    new Engine({
      db: join(cwd, 'db'),
      cwd,
      available: ['codex'],
      autoTitles: () => false,
      hardware: () => host,
      blocked: (active) => gate?.assess(syntheticSample(host), active) ?? null,
      workspace: async (id) => join(cwd, id),
      run: async ({ prompt, emit, signal, onSteer }) => {
        onSteer?.(async () => {});
        commands.push(prompt);
        if (hold)
          await new Promise<void>((resolve) => {
            holds.push(resolve);
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
        emit({ type: 'text', text: 'ok' });
      },
    });
  let engine = open();
  t.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const cmd = (c: Command) => engine.command(randomUUID(), command.parse(c));
  return {
    get engine() {
      return engine;
    },
    cmd,
    host,
    commands,
    holds,
    hold() {
      hold = true;
    },
    async restart(update = false) {
      if (update) {
        engine.setDraining(true);
        await engine.closeForUpdate();
      } else await engine.close();
      engine = open();
    },
  };
}
test('CPU override admits one local turn past the job limit without bypassing hardware or memory', async (t) => {
  const gate = new AdmissionGate({ limit: 2 });
  const h = harness(t, gate);
  h.hold();
  h.host.cpuPercent = 98;
  h.host.gpus = [];
  const create = (compute: 'cpu' | 'gpu') => {
    const id = h.cmd({ kind: 'create', provider: 'codex', prompt: 'Explain this', compute, isolated: true });
    return { kind: 'startNow', id, item: h.engine.list.find((x) => x.id === id)!.queue[0].id } as const;
  };
  const cpu = create('cpu');
  const gpu = create('gpu');
  const other = create('cpu');
  create('cpu');
  const [selected, needsGpu, waiting, later] = h.engine.list;
  h.cmd(cpu);
  h.cmd({ ...cpu, skipRecovery: true });
  assert.match(selected.reason!, /CPU pressure/);
  h.cmd({ ...gpu, overrideCpu: true });
  assert.match(needsGpu.reason!, /GPU required/);
  h.host.memoryAvailable = 0;
  h.cmd({ ...cpu, overrideCpu: true });
  assert.match(selected.reason!, /memory pressure/);
  h.host.memoryAvailable = 12 * GiB;
  h.engine.tick();
  assert.match(selected.reason!, /CPU pressure/);
  assert.equal(h.engine.liveCount, 0);
  h.cmd({ ...cpu, overrideCpu: true });
  await until(() => h.holds.length === 1);
  assert.equal(selected.lastCompute?.use, 'cpu');
  assert.match(waiting.reason!, /CPU pressure/);
  gate.setLimit(1);
  h.cmd({ ...other, overrideCpu: true });
  await until(() => h.holds.length === 2);
  assert.equal(h.engine.liveCount, 2);
  assert.match(later.reason!, /CPU pressure/);
  assert.match(needsGpu.reason!, /GPU required/);
  h.host.cpuPercent = 20;
  h.engine.tick();
  assert.match(later.reason!, /recovering from pressure/);
});

test('GPU work waits across restarts and only a matching queued item can be changed', async (t) => {
  const h = harness(t);
  h.host.gpus = [];
  const id = h.cmd({ kind: 'create', provider: 'codex', prompt: 'Run my job', compute: 'gpu' });
  h.engine.tick();
  assert.equal(h.commands.length, 0);
  const item = h.engine.list[0].queue[0].id;
  assert.match(h.engine.list[0].reason!, /GPU/);
  await h.restart();
  h.engine.tick();
  assert.equal(h.commands.length, 0);
  assert.throws(() => h.cmd({ kind: 'setCompute', id, item: randomUUID(), compute: 'cpu' }));
  h.cmd({ kind: 'setCompute', id, item, compute: 'cpu' });
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  assert.match(h.commands[0], /selected CPU/);
  assert.equal(h.engine.list[0].messages[0].text, 'Run my job');
  assert.throws(() => h.cmd({ kind: 'setCompute', id, item, compute: 'gpu' }));
});
test('one GPU reservation across isolated turns, CPU work proceeds, release waits for teardown', async (t) => {
  const h = harness(t);
  h.hold();
  const create = (prompt: string, compute: 'cpu' | 'gpu') =>
    h.cmd({ kind: 'create', provider: 'codex', isolated: true, prompt, compute });
  const first = create('first', 'gpu');
  const second = create('second', 'gpu');
  create('third', 'cpu');
  h.engine.tick();
  await until(() => h.holds.length === 2);
  assert.equal(h.engine.gpuBusy, true);
  assert.match(h.commands[0], /reserved the local GPU/);
  assert.doesNotMatch(h.commands.join(' '), /private machine label/);
  assert.match(h.commands[1], /third$/);
  assert.match(h.engine.list.find((x) => x.id === second)!.reason!, /GPU/);
  h.cmd({ kind: 'stop', id: first });
  h.engine.tick();
  assert.equal(h.engine.gpuBusy, true);
  await until(() => !h.engine.gpuBusy);
  h.engine.tick();
  await until(() => h.holds.length === 3);
  assert.match(h.commands[2], /second$/);
  h.holds.forEach((release) => release());
  await until(() => !h.engine.gpuBusy);
});
test('scheduled GPU choice survives an update, with a fresh capacity check', async (t) => {
  const h = harness(t);
  h.hold();
  h.cmd({ kind: 'create', provider: 'codex', compute: 'gpu', prompt: 'run job', at: 1 });
  h.engine.tick();
  await until(() => h.engine.gpuBusy);
  await h.restart(true);
  h.host.gpuBusy = true;
  h.engine.tick();
  assert.equal(h.commands.length, 1);
  assert.equal(h.engine.list[0].queue[0].compute, 'gpu');
  h.host.gpuBusy = false;
  h.engine.tick();
  await until(() => h.commands.length === 2);
  assert.match(h.commands[1], /reserved the local GPU/);
  h.holds.forEach((release) => release());
});
test('monitor uses per-device headroom, drops stale samples, and never polls a CPU-only computer', async () => {
  let time = 50000;
  let calls = 0;
  const monitor = gpuMonitor(
    new AbortController().signal,
    async () => {
      calls++;
      return [0.98, 0.1].map((utilization, i) => ({
        name: card.name,
        totalBytes: card.vramBytes,
        freeBytes: (14 - i * 9) * GiB,
        utilization,
      }));
    },
    () => time,
  );
  const specs = { gpus: [card, card] } as Inventory;
  const host = { sampledAt: time } as HostSample;
  await monitor.refresh({ gpus: [] } as unknown as Inventory);
  assert.equal(calls, 0);
  await monitor.refresh(specs);
  await monitor.refresh(specs);
  assert.equal(calls, 1);
  const snapshot = monitor.snapshot(host, specs, 1, false);
  assert.deepEqual(snapshot.local.gpus, [{ name: card.name, vramBytes: 5 * GiB, utilization: 0.1 }]);
  time += 20001;
  const stale = monitor.snapshot(host, specs, 1, false);
  assert.deepEqual(stale.cards, [null, null]);
  assert.deepEqual(stale.local.gpus, [card, card]);
});

test('automatic routing remembers a GPU requirement across restart, then resets for new work', async (t) => {
  const h = harness(t);
  const id = h.cmd({
    kind: 'create',
    provider: 'codex',
    prompt: 'Train the model on CUDA. It needs 12 GiB of VRAM.',
  });
  const run = async (count: number) => {
    h.engine.tick();
    await until(() => h.commands.length === count && h.engine.list[0].status === 'idle');
  };
  const queue = (prompt: string) => h.cmd({ kind: 'send', id, mode: 'queue', prompt });
  await run(1);
  assert.match(h.commands[0], /CUDA support.*12.00 GiB/);
  await h.restart();
  h.host.gpus = [{ ...card, vramBytes: 8 * GiB }];
  queue('Run that again');
  h.engine.tick();
  assert.equal(h.commands.length, 1);
  assert.match(h.engine.list[0].reason!, /GPU memory/);
  h.host.gpus = [card];
  await run(2);
  assert.match(h.commands[1], /CUDA support.*12.00 GiB/);
  h.host.gpus = [];
  queue('Explain how CUDA works');
  await run(3);
  assert.match(h.commands[2], /assigned CPU/);
  queue('Run inference locally');
  await run(4);
  assert.equal(h.engine.list[0].lastCompute?.intent.demand, 'prefer-gpu');
  assert.equal(h.engine.list[0].lastCompute?.use, 'cpu');
});

test('live steering cannot skip a required GPU check or consume a blocked message', async (t) => {
  const h = harness(t);
  h.host.gpus = [];
  h.hold();
  const id = h.cmd({ kind: 'create', provider: 'codex', prompt: 'Review a change' });
  h.engine.tick();
  await until(() => !!h.engine.list[0].canSteer);
  const prompt = 'Train the model on CUDA';
  assert.throws(() => h.cmd({ kind: 'send', id, mode: 'steer', prompt }), /hardware check/);
  h.cmd({ kind: 'send', id, mode: 'queue', prompt });
  const thread = h.engine.list[0];
  const item = thread.queue[0].id;
  assert.throws(() => h.cmd({ kind: 'steerQueued', id, turn: thread.active!.id, item }), /hardware check/);
  assert.equal(h.engine.list[0].queue[0].id, item);
  h.cmd({ kind: 'send', id, mode: 'steer', prompt: 'Explain CUDA too' });
  h.holds.forEach((release) => release());
  await until(() => !h.engine.list[0].active);
});

test('final worker admission checks the automatic handoff rule again', async (t) => {
  const h = harness(t);
  const task = {
    provider: 'codex' as const,
    prompt: 'Run inference on CUDA',
    revision: 'a'.repeat(40),
    compute: 'auto' as const,
    automatic: true as const,
  };
  assert.throws(() => h.engine.beginHandoff('worker', randomUUID(), task), /Worker unavailable/);
  assert.deepEqual(h.commands, []);
  h.host.gpus = [{ ...card, runtime: { backend: 'cuda', driver: true } }];
  const thread = h.engine.beginHandoff('worker', randomUUID(), task);
  await until(() => h.commands.length === 1);
  assert.equal(thread.lastCompute?.use, 'gpu');
});

test('a different live GPU invalidates both runtime checks until hardware discovery runs again', async () => {
  let time = 1800000000000;
  let reported = 'NVIDIA replacement';
  const monitor = gpuMonitor(
    new AbortController().signal,
    async () => [
      {
        name: reported,
        totalBytes: card.vramBytes,
        freeBytes: 14 * GiB,
        utilization: 0.02,
      },
    ],
    () => time,
  );
  const specs = { gpus: [card] } as Inventory;
  const runtime = { checkedAt: time, cards: [{ backend: 'cuda' as const, torch: true }] };
  const state = () =>
    monitor.snapshot({ ...syntheticSample(), sampledAt: time }, specs, 0, false, {
      runtime,
      phase: 'complete',
      projectCheck: { phase: 'complete', runtime },
    });
  await monitor.refresh(specs);
  for (const phase of ['contradictory reading', 'stale', 'same name again']) {
    if (phase !== 'contradictory reading') time += 25000;
    if (phase === 'same name again') {
      reported = card.name;
      await monitor.refresh(specs);
    }
    const value = state();
    assert.equal(value.local.gpuPause, 'inventory', phase);
    assert.equal(value.local.gpuBusy, true);
    assert.equal(value.runtime, undefined);
    assert.equal(value.projectCheck?.runtime, undefined);
  }
  await monitor.refresh(specs, true);
  assert.equal(state().local.gpuPause, undefined);
  assert.equal(state().local.gpus[0].utilization, 0.02);
});

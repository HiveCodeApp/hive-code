import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { setImmediate as settle } from 'node:timers/promises';
import { command, type Command } from '../packages/contracts/src/index.ts';
import { threadCode } from '../packages/contracts/src/coordination.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

const GiB = 1024 ** 3;

// Synthetic host and held adapters. Aborting a turn requests teardown, but the
// adapter remains live until the fixture confirms it has actually exited.
function harness(ctx: TestContext, coordination = false) {
  const turns: { input: AdapterInput; release: () => void }[] = [];
  const engine = new Engine({
    db: ':memory:',
    cwd: tmpdir(),
    available: ['codex', 'claude', 'demo'],
    autoTitles: () => false,
    coordination: () => coordination,
    parallelShared: () => true,
    permission: () => 'ask',
    workspace: async (id) => join(tmpdir(), id),
    blocked: () => null,
    peerBlocked: (active) => (active ? 'Machine busy' : null),
    hardware: () => ({
      local: true,
      id: 'local',
      ageMs: 0,
      agents: 0,
      cpuPercent: 10,
      memoryAvailable: 24 * GiB,
      memoryTotal: 32 * GiB,
      diskAvailable: 80 * GiB,
      diskTotal: 120 * GiB,
      gpus: [{ name: 'NVIDIA test card', vramBytes: 16 * GiB }],
      gpuBusy: false,
      onBattery: false,
    }),
    run: (input) =>
      new Promise<void>((release) => {
        turns.push({ input, release });
      }),
  });
  ctx.after(() => {
    for (const turn of turns) turn.release();
    return engine.close();
  });
  const cmd = (c: Command) => engine.command(randomUUID(), command.parse(c));
  const thread = (id: string) => engine.list.find((t) => t.id === id)!;
  const turn = (id: string) => turns.find((t) => t.input.model === thread(id).model)!;
  return {
    engine,
    turns,
    cmd,
    thread,
    turn,
    create: (prompt: string, compute?: 'cpu' | 'gpu') =>
      cmd({ kind: 'create', provider: 'codex', model: randomUUID(), prompt, compute }),
    tick: async () => {
      engine.tick();
      await settle();
    },
    finish: async (id: string) => {
      const { input, release } = turn(id);
      if (!input.signal.aborted) input.emit({ type: 'text', text: 'Done.' });
      release();
      await settle();
    },
  };
}

test('a paired request is refused while a local turn runs and never starts after refusal', async (ctx) => {
  const h = harness(ctx);
  const id = h.cmd({
    kind: 'create',
    provider: 'claude',
    prompt: 'Build the library',
    model: 'local',
    isolated: true,
  });
  await h.tick();
  const input = {
    provider: 'codex',
    compute: 'cpu',
    prompt: 'Run the tests',
    revision: 'a'.repeat(40),
  } as const;
  const transfer = randomUUID();
  assert.throws(() => h.engine.beginHandoff('worker', transfer, input), /Worker unavailable/);
  assert.equal(h.engine.providerCount, 1);
  await h.finish(id);
  await h.tick();
  assert.equal(h.engine.liveCount, 0);
  assert.equal(h.turns.length, 1);
  assert.throws(() => h.engine.beginHandoff('worker', transfer, input), /already used/);
  const worker = h.engine.beginHandoff('worker', randomUUID(), input);
  // Isolated checkout acquisition completes before the provider is called.
  await settle();
  assert.ok(h.turn(worker.id));
  h.engine.finishHandoff(worker.id, 'Stopped');
  assert.equal(h.engine.providerCount, 1);
  await h.finish(worker.id);
  assert.equal(h.engine.providerCount, 0);
});

test('a read-only report summary needs no GPU', async (ctx) => {
  const h = harness(ctx);
  const lead = h.cmd({
    kind: 'create',
    provider: 'codex',
    model: 'lead',
    prompt: 'Run a CUDA simulation on the GPU',
    compute: 'gpu',
    chatMode: 'swarm',
    isolated: true,
    separateWorkers: true,
    reviewers: [{ provider: 'claude', model: 'simulation', focus: 'Simulate a fluid flow' }],
  });
  await h.tick();
  assert.ok(h.engine.gpuBusy);
  await h.finish(h.thread(lead).children[0]);
  await h.tick();
  assert.equal(h.thread(lead).status, 'running');
  assert.equal(h.turn(lead).input.readOnly, true);
  assert.equal(h.engine.gpuBusy, false);
  const other = h.create('Analyze these inputs', 'gpu');
  await h.tick();
  assert.equal(h.thread(other).status, 'running');
  assert.ok(h.engine.gpuBusy);
});

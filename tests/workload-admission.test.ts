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

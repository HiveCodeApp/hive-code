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
  const limits = { heavy: 1, total: 8 };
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
    blocked: (active) => (active >= limits.total ? 'Global capacity exhausted' : null),
    heavyLimit: () => limits.heavy,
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
  const waiting = (id: string) => {
    const t = thread(id);
    assert.equal(t.status, 'queued');
    assert.match(t.reason ?? '', /heavy/i);
    assert.equal(t.active, undefined);
    assert.equal(t.queue.length, 1);
    assert.equal(turn(id), undefined);
  };
  return {
    limits,
    engine,
    turns,
    cmd,
    thread,
    turn,
    waiting,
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

test('a cross-checkout wait continuation still needs its original heavy slot', async (ctx) => {
  const h = harness(ctx, true);
  const peer = h.create('Read the docs');
  const id = h.cmd({
    kind: 'create',
    provider: 'codex',
    model: 'builder',
    prompt: 'Run the unit tests',
    isolated: true,
  });
  await h.tick();
  const { input, release } = h.turn(id);
  const intent = h.thread(id).lastCompute!.intent;
  assert.equal(h.engine.heavyCount, 1);
  input.emit({ type: 'text', text: 'HIVE_WAIT: ' + threadCode(peer) });
  release();
  await settle();
  h.limits.heavy = 0;
  await h.tick();
  assert.match(h.thread(id).reason!, /heavy/);
  assert.equal(h.thread(id).waitFor, undefined);
  assert.deepEqual(h.engine.snapshotThreads().find((t) => t.id === id)!.queue[0].displayIntent, intent);
  assert.equal(h.turns.length, 2);
  h.limits.heavy = 1;
  await h.tick();
  assert.equal(h.thread(peer).status, 'running');
  assert.equal(h.thread(id).status, 'running');
  assert.equal(h.engine.heavyCount, 1);
  assert.deepEqual(h.thread(id).lastCompute!.intent, intent);
});

test('build and test slots stay bounded while reasoning still obeys total capacity', async (ctx) => {
  const h = harness(ctx);
  h.limits.total = 2;
  const first = h.create('Compile the application');
  const second = h.create('Run the unit tests');
  const third = h.create('Build the documentation');
  const question = h.create('Explain how the build works');
  const later = h.create('Review the design');
  await h.tick();
  assert.equal(h.thread(first).lastCompute?.intent.workload, 'build');
  h.waiting(second);
  h.waiting(third);
  assert.equal(h.thread(question).status, 'running');
  assert.equal(h.thread(later).reason, 'Global capacity exhausted');
  assert.equal(h.turns.length, 2);

  await h.finish(question);
  await h.tick();
  h.waiting(second);
  h.waiting(third);
  assert.equal(h.thread(later).status, 'running');
  await h.finish(first);
  await h.tick();
  assert.equal(h.thread(second).lastCompute?.intent.workload, 'test');
  assert.equal(h.thread(second).reason, undefined);
  assert.equal(h.thread(third).status, 'queued');
});

test('an approval and then a stopped adapter both retain the heavy slot until exit', async (ctx) => {
  const h = harness(ctx);
  const active = h.create('Run the integration tests');
  await h.tick();
  const { input } = h.turn(active);
  const decision = input.approve('Write the test report?');
  assert.equal(h.thread(active).status, 'approval');
  const next = h.create('Build the project');
  await h.tick();
  h.waiting(next);
  h.cmd({ kind: 'stop', id: active });
  assert.equal(await decision, false);
  assert.ok(input.signal.aborted);
  assert.equal(h.thread(active).status, 'stopped');
  await h.tick();
  h.waiting(next);
  await h.finish(active);
  await h.tick();
  assert.equal(h.thread(next).status, 'running');
  assert.equal(h.turns.length, 2);
});

test('raising and lowering the heavy limit only changes new dispatches', async (ctx) => {
  const h = harness(ctx);
  const first = h.create('Train the classifier', 'cpu');
  const second = h.create('Simulate a fluid flow', 'cpu');
  const third = h.create('Render the 3D scene', 'cpu');
  await h.tick();
  assert.equal(h.thread(first).lastCompute?.intent.workload, 'ml');
  h.waiting(second);
  h.waiting(third);
  h.limits.heavy = 2;
  await h.tick();
  assert.equal(h.thread(second).lastCompute?.intent.workload, 'compute');
  h.waiting(third);
  h.limits.heavy = 1;
  await h.tick();
  assert.ok(!h.turn(first).input.signal.aborted && !h.turn(second).input.signal.aborted);
  h.waiting(third);
  await h.finish(second);
  await h.tick();
  h.waiting(third);
  await h.finish(first);
  await h.tick();
  assert.equal(h.thread(third).lastCompute?.intent.workload, 'graphics');
  assert.equal(h.turns.length, 3);
});

test('an explicit GPU assignment consumes a heavy slot even for a general prompt', async (ctx) => {
  const h = harness(ctx);
  const gpu = h.create('Analyze these inputs', 'gpu');
  const build = h.create('Compile the library', 'cpu');
  const light = h.create('Summarize the design');
  await h.tick();
  assert.equal(h.thread(gpu).lastCompute?.use, 'gpu');
  assert.equal(h.thread(gpu).lastCompute?.intent.workload, 'general');
  h.waiting(build);
  assert.equal(h.thread(light).status, 'running');
  await h.finish(gpu);
  await h.tick();
  assert.equal(h.thread(build).status, 'running');
});

for (const chatMode of ['swarm', 'zerg'] as const)
  test(
    chatMode + ' workers share heavy slots across providers and Start now runs one past them',
    async (ctx) => {
      const h = harness(ctx);
      const active = h.create('Compile the dependencies');
      await h.tick();
      const lead = h.cmd({
        kind: 'create',
        provider: 'codex',
        model: 'lead',
        prompt: 'Run the project tests',
        chatMode,
        reviewers: [
          { provider: 'claude', model: 'a', focus: 'Unit tests' },
          { provider: 'codex', model: 'b', focus: 'Integration tests' },
        ],
      });
      const light = h.create('Explain the testing strategy');
      await h.tick();
      const [a, b] = h.thread(lead).children;
      assert.equal(h.thread(lead).status, 'waiting');
      assert.equal(h.thread(light).status, 'running');
      h.waiting(a);
      h.waiting(b);
      h.cmd({ kind: 'startNow', id: b, item: h.thread(b).queue[0].id });
      await h.tick();
      assert.equal(h.thread(b).status, 'running');
      h.waiting(a);
      await h.finish(active);
      await h.tick();
      h.waiting(a);
      await h.finish(b);
      await h.tick();
      assert.equal(h.thread(a).status, 'running');
      assert.equal(h.turn(a).input.provider, 'claude');
      assert.equal(h.thread(lead).status, 'waiting');
      await h.finish(a);
      await h.tick();
      assert.equal(h.thread(lead).status, 'running');
      assert.equal(h.thread(light).status, 'running');
    },
  );

test('demo turns neither consume nor queue behind a heavy slot', async (ctx) => {
  const h = harness(ctx);
  const demo = () => h.cmd({ kind: 'create', provider: 'demo', prompt: 'Run all tests' });
  const first = demo();
  const build = h.create('Build the package');
  const second = demo();
  await h.tick();
  for (const id of [first, build, second]) assert.equal(h.thread(id).status, 'running');
  assert.equal(h.turns.length, 3);
});

test('a paired request never waits behind another heavy job or starts after refusal', async (ctx) => {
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
  assert.equal(h.engine.heavyCount, 1);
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
  assert.equal(h.engine.heavyCount, 1);
  h.engine.finishHandoff(worker.id, 'Stopped');
  assert.equal(h.engine.heavyCount, 1);
  assert.equal(h.engine.providerCount, 1);
  await h.finish(worker.id);
  assert.equal(h.engine.heavyCount, 0);
});

test('a read-only report summary needs no GPU or heavy slot', async (ctx) => {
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
  const other = h.create('Analyze these inputs', 'gpu');
  h.limits.heavy = 0;
  await h.tick();
  assert.equal(h.thread(lead).status, 'running');
  assert.equal(h.turn(lead).input.readOnly, true);
  assert.equal(h.engine.heavyCount, 0);
  assert.equal(h.engine.gpuBusy, false);
  assert.match(h.thread(other).reason!, /memory/);
  h.limits.heavy = 1;
  await h.tick();
  assert.ok(h.engine.gpuBusy);
  assert.equal(h.engine.heavyCount, 1);
});

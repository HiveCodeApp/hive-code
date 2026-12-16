import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { command, type Command, type Reviewer } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';

const GiB = 1024 ** 3;
const heavy = 'Run the unit tests';
const light = 'Explain the expected result';
const create = { kind: 'create', provider: 'codex', model: 'lead', prompt: 'Review the parser' } as const;
const reviewers: Reviewer[] = [
  { provider: 'claude', model: 'syntax', focus: 'Syntax' },
  { provider: 'codex', model: 'tokens', focus: 'Tokenization' },
];

function harness(ctx: TestContext) {
  const turns: { prompt: string; model?: string; steers: string[]; finish: (text: string) => void }[] = [];
  const engine = new Engine({
    db: ':memory:',
    cwd: tmpdir(),
    available: ['codex', 'claude'],
    autoTitles: () => false,
    parallelShared: () => true,
    blocked: () => null,
    heavyLimit: () => 1,
    hardware: () => ({
      id: 'local',
      local: true,
      ageMs: 0,
      agents: 0,
      cpuPercent: 10,
      memoryAvailable: 12 * GiB,
      memoryTotal: 16 * GiB,
      diskAvailable: 80 * GiB,
      diskTotal: 120 * GiB,
      gpus: [],
      gpuBusy: false,
      onBattery: false,
    }),
    run: (input) =>
      new Promise<void>((resolve) => {
        const steers: string[] = [];
        input.signal.addEventListener('abort', () => resolve(), { once: true });
        input.onSteer(async (message) => {
          steers.push(message);
        });
        turns.push({
          prompt: input.prompt,
          model: input.model,
          steers,
          finish(text) {
            input.emit({ type: 'text', text });
            input.onFinalText?.(text);
            resolve();
          },
        });
      }),
  });
  ctx.after(() => engine.close());
  const thread = (id: string) => engine.list.find((t) => t.id === id)!;
  return {
    turns,
    thread,
    send: (c: Command) => engine.command(randomUUID(), command.parse(c)),
    async tick() {
      await settle();
      engine.tick();
      await settle();
    },
    assertSerial(ids: string[]) {
      const children = ids.map(thread);
      assert.equal(children.filter((t) => t.status === 'running').length, 1);
      const waiting = children.find((t) => t.status === 'queued');
      assert.ok(waiting);
      assert.match(waiting.reason ?? '', /heavy/i);
      assert.equal(waiting.active, undefined);
      return waiting.model;
    },
  };
}

test('heavy steering leaves the queue intact while a clarification reaches the active turn', async (ctx) => {
  const h = harness(ctx);
  const id = h.send(create);
  await h.tick();
  const turn = h.thread(id).active!.id;
  assert.throws(() => h.send({ kind: 'send', mode: 'steer', id, prompt: heavy }), /hardware check/i);
  h.send({ kind: 'send', mode: 'queue', id, prompt: heavy });
  const item = h.thread(id).queue[0].id;
  assert.throws(() => h.send({ kind: 'steerQueued', id, turn, item }), /hardware check/i);
  h.send({ kind: 'send', mode: 'steer', id, prompt: light });
  await settle();
  assert.deepEqual(h.turns[0].steers, [light]);
  assert.deepEqual(
    h.thread(id).queue.map((job) => job.id),
    [item],
  );
  h.turns[0].finish('Explanation');
  await h.tick();
  assert.equal(h.thread(id).active?.id, item);
  assert.equal(h.turns.length, 2);
  assert.ok(h.turns[1].prompt.includes(heavy));
});

test('heavy broadcasts queue one independently admitted follow-up per writable agent', async (ctx) => {
  const h = harness(ctx);
  const id = h.send({ ...create, chatMode: 'swarm', reviewers });
  await h.tick();
  const targets = h.thread(id).children;
  assert.equal(h.turns.length, 2);
  h.send({ kind: 'broadcast', id, targets, prompt: light });
  h.send({ kind: 'broadcast', id, targets, prompt: heavy });
  await settle();
  for (const turn of h.turns) assert.deepEqual(turn.steers, [light]);
  for (const target of targets) {
    const queue = h.thread(target).queue;
    assert.equal(queue.length, 1);
    assert.ok(queue[0].prompt.includes(heavy));
  }
  assert.notEqual(h.thread(targets[0]).queue[0].id, h.thread(targets[1]).queue[0].id);
  for (const turn of h.turns) turn.finish('Draft ready');
  await h.tick();
  const waiting = h.assertSerial(targets);
  assert.equal(h.turns.length, 3);
  h.turns[2].finish('First suite passed');
  await h.tick();
  assert.equal(h.turns.length, 4);
  assert.equal(h.turns[3].model, waiting);
  for (const turn of h.turns.slice(2)) assert.ok(turn.prompt.includes(heavy));
});

test('a heavy team message cannot be folded into a waiting prerequisite assignment', async (ctx) => {
  const h = harness(ctx);
  const id = h.send({
    ...create,
    chatMode: 'swarm',
    reviewers: [reviewers[0], { ...reviewers[1], after: 1 }],
  });
  await h.tick();
  const targets = h.thread(id).children;
  const dependent = targets[1];
  const original = h.thread(dependent).queue[0].id;
  h.send({ kind: 'broadcast', id, targets, prompt: heavy });
  await settle();
  assert.deepEqual(h.turns[0].steers, []);
  const queue = h.thread(dependent).queue;
  assert.equal(queue.length, 2);
  assert.equal(queue[0].id, original);
  assert.equal(queue[0].prompt, create.prompt);
  assert.ok(queue[1].prompt.includes(heavy));
});

test('a light request cannot hide heavy work in lead-selected briefs', async (ctx) => {
  const h = harness(ctx);
  const id = h.send({ ...create, chatMode: 'swarm', delegate: true, reviewers });
  await h.tick();
  const lead = h.turns[0];
  const marker = /HIVE_DELEGATE [a-f0-9-]{36} /.exec(lead.prompt);
  assert.ok(marker);
  lead.finish(
    marker[0] +
      JSON.stringify([
        { slot: 1, brief: heavy + ' for syntax' },
        { slot: 2, brief: heavy + ' for tokenization' },
      ]),
  );
  await h.tick();
  const targets = h.thread(id).children;
  assert.equal(targets.length, 2);
  const waiting = h.assertSerial(targets);
  assert.equal(h.turns.length, 2);
  h.turns[1].finish('First suite passed');
  await h.tick();
  assert.equal(h.turns.length, 3);
  assert.equal(h.turns[2].model, waiting);
  for (const turn of h.turns.slice(1)) assert.ok(turn.prompt.includes(heavy));
});

test('a later clarification preserves the hardware check of a queued one-line command', async (ctx) => {
  const h = harness(ctx);
  const id = h.send({
    ...create,
    chatMode: 'swarm',
    reviewers: [reviewers[0], { ...reviewers[1], after: 1 }],
  });
  await h.tick();
  const [first, second] = h.thread(id).children;
  const prompt = 'python train.py --device cuda';
  h.send({ kind: 'broadcast', id, targets: [second], prompt });
  h.send({ kind: 'broadcast', id, targets: [second], prompt: light });
  // Bare commands are recognized only on one line. A prefix or an appended
  // clarification could silently make this command eligible for a CPU turn.
  const queue = h.thread(second).queue;
  assert.equal(queue.length, 3);
  assert.equal(queue[1].prompt, prompt);
  assert.ok(queue[2].prompt.includes(light));
  assert.equal(h.turns[0].model, h.thread(first).model);
  h.turns[0].finish('First draft');
  await h.tick();
  h.turns[1].finish('Second draft');
  await h.tick();
  assert.equal(h.turns.length, 2);
  assert.equal(h.thread(second).queue[0].prompt, prompt);
  assert.match(h.thread(second).reason ?? '', /GPU|CUDA/i);
});

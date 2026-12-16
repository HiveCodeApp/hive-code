import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { Engine } from '../packages/core/src/engine.ts';
import { command, type Command } from '../packages/contracts/src/index.ts';

const create = {
  kind: 'create',
  provider: 'demo',
  prompt: 'Review changes',
  reviewers: ['Logic', 'Tests', 'Recovery'].map((focus) => ({ provider: 'demo' as const, focus })),
} as const;
const team = (id: string, targets: string[], prompt = 'Check cancellations') =>
  ({ kind: 'broadcast', id, targets, prompt }) as const;

test('message validation and live effects are scoped to the waiting lead and replay exactly once', async (t) => {
  const steers: string[] = [];
  const engine = new Engine({
    db: ':memory:',
    cwd: tmpdir(),
    available: ['demo'],
    blocked: (n) => (n >= 2 ? 'at capacity' : null),
    run: async ({ emit, prompt, onSteer, signal }) => {
      if (prompt.startsWith('HIVE_PLAN')) return emit({ type: 'text', text: 'REVIEW: inspect' });
      onSteer(async (message) => {
        steers.push(message);
        if (prompt.includes('Focus: Tests')) throw Error('test rejection');
      });
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    },
  });
  t.after(() => engine.close());
  const cmd = (c: Command, key = randomUUID()) => engine.command(key, c);
  const id = cmd(create);
  engine.tick();
  await settle();
  engine.tick();
  const [parent, a, b, c] = engine.list;
  assert.equal(c.status, 'queued');
  const before = JSON.stringify(engine.list);
  for (const ids of [[a.id, a.id], [], [a.id, id], [c.id, randomUUID()]]) {
    assert.throws(() => cmd(team(id, ids)));
  }
  assert.equal(JSON.stringify(engine.list), before);
  assert.equal(command.safeParse(team(id, [a.id, a.id])).success, false);
  assert.equal(command.safeParse(team(id, [a.id], 'x'.repeat(4001))).success, false);
  const key = randomUUID();
  const message = team(id, [a.id, b.id, c.id]);
  assert.equal(cmd(message, key), id);
  assert.equal(cmd(message, key), id);
  assert.throws(() => cmd({ ...message, prompt: 'Different content' }, key));
  await settle();
  assert.deepEqual(steers, [message.prompt, message.prompt]);
  assert.equal(parent.messages.filter((m) => m.text.includes(message.prompt)).length, 1);
  assert.equal(a.messages.at(-1)?.text, 'Team message accepted.');
  assert.match(b.messages.at(-1)!.text, /unconfirmed/);
  assert.equal(b.queue.length, 0);
  assert.equal(c.queue.length, 1);
  assert.equal(c.queue[0].prompt.split(message.prompt).length, 2);
  cmd({ kind: 'stop', id: a.id });
  assert.throws(() => cmd(team(id, [b.id, a.id])));
  cmd({ kind: 'stop', id });
  assert.equal(cmd(message, key), id);
  assert.equal(steers.length, 2);
  assert.throws(() => cmd(message));
});

test('a non-steerable reviewer supplies its updated answer before synthesis and independent work gets a slot', async (t) => {
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const seen: string[] = [];
  const engine = new Engine({
    db: ':memory:',
    cwd: tmpdir(),
    available: ['demo'],
    blocked: (n) => (n >= 2 ? 'capacity' : null),
    run: async ({ emit, prompt, readOnly }) => {
      seen.push(prompt);
      if (prompt.startsWith('HIVE_REVIEW')) {
        assert.ok(readOnly);
        if (prompt.includes('Focus: Logic') && !prompt.includes('Team message')) {
          await gate;
          return emit({ type: 'text', text: 'superseded report' });
        }
        emit({ type: 'text', text: prompt.includes('Team message') ? 'updated report' : 'ordinary report' });
      } else emit({ type: 'text', text: 'ready' });
    },
  });
  t.after(async () => {
    release();
    await engine.close();
  });
  const cmd = (c: Command) => engine.command(randomUUID(), c);
  const id = cmd(create);
  engine.tick();
  await settle();
  cmd({ kind: 'create', provider: 'demo', prompt: 'independent work' });
  engine.tick();
  await settle();
  const [, first, second] = engine.list;
  assert.equal(first.status, 'running');
  assert.equal(second.status, 'queued');
  assert.ok(seen.includes('independent work'));
  cmd(team(id, [first.id]));
  assert.equal(first.queue[0].kind, 'review');
  release();
  for (let i = 0; i < 5; i++) {
    await settle();
    engine.tick();
  }
  const summaries = seen.filter((x) => x.startsWith('HIVE_SUMMARY'));
  assert.equal(summaries.length, 1);
  assert.match(summaries[0], /updated report/);
  assert.doesNotMatch(summaries[0], /superseded report/);
});

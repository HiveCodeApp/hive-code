import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { Engine } from '../packages/core/src/engine.ts';
import { command, maxTurns, type Command } from '../packages/contracts/src/index.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';

const create = { kind: 'create', provider: 'demo', prompt: 'Fix imports' } as const;
const reviewers = ['Layout', 'Logic', 'Tests'].map((focus) => ({ provider: 'demo' as const, focus }));
const follow = (id: string) => ({ kind: 'send', id, mode: 'queue', prompt: 'Check exports' }) as const;

function setup(ctx: TestContext, reply: (args: AdapterInput) => string = () => 'Looks good', limit = 10) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-modes-'));
  const calls: AdapterInput[] = [];
  const open = () =>
    new Engine({
      cwd,
      db: join(cwd, 'state.db'),
      available: ['demo', 'codex', 'claude'],
      blocked: (n) => (n >= limit ? 'Busy' : null),
      run: async (args) => {
        calls.push(args);
        args.emit({ type: 'text', text: reply(args) });
      },
    });
  let engine = open();
  ctx.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  return {
    calls,
    get root() {
      return engine.list[0];
    },
    get list() {
      return engine.list;
    },
    send: (c: Command) => engine.command(randomUUID(), command.parse(c)),
    tick: async () => {
      engine.tick();
      await setImmediate();
    },
    restart: async () => {
      await engine.close();
      engine = open();
    },
  };
}

test('Review runs after successful work, reports the selected reviewer verbatim and repeats on follow-up', async (ctx) => {
  const h = setup(ctx, (a) => (a.readOnly ? 'Needs changes · broken import at lib.ts:2' : 'Edited lib.ts'));
  const review = {
    ...create,
    provider: 'codex',
    chatMode: 'review',
    reviewers: [{ provider: 'claude', model: 'fixture-55', focus: 'Quality' }],
  } as const;
  const id = h.send({ ...review, reviewers: [...review.reviewers] });
  await h.tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].readOnly, false);
  assert.doesNotMatch(h.calls[0].prompt, /HIVE_PLAN/);
  assert.equal(h.root.status, 'waiting');
  await h.restart();
  await h.tick();
  assert.equal(h.calls[1].provider, 'claude');
  assert.equal(h.calls[1].model, 'fixture-55');
  assert.equal(h.calls[1].readOnly, true);
  assert.match(h.calls[1].prompt, /Inspect the actual changed files/);
  assert.match(h.calls[1].prompt, /Edited lib.ts/);
  await h.tick();
  assert.equal(h.calls.length, 2);
  assert.equal(h.root.messages.at(-1)?.verdict, true);
  assert.equal(h.root.messages.at(-1)?.text, 'Needs changes · broken import at lib.ts:2');
  h.send(follow(id));
  await h.tick();
  assert.equal(h.root.children.length, 2);
  await h.tick();
  await h.tick();
  h.send({ ...follow(id), chatMode: 'normal' });
  await h.tick();
  assert.equal(h.root.status, 'idle');
  assert.equal(h.root.peer, undefined);
  assert.equal(h.root.children.length, 2);
});

test('Reject incompatible teams and never review a failed or stopped lead', async (ctx) => {
  const h = setup(ctx, () => {
    throw Error('Failed lead');
  });
  for (const chatMode of ['review', 'normal', 'persistent'] as const)
    assert.throws(() => h.send({ ...create, chatMode, reviewers }));
  assert.throws(() => h.send({ ...create, chatMode: 'swarm' }));
  assert.throws(() =>
    h.send({ ...create, chatMode: 'review', reviewers: [{ provider: 'claude', focus: 'Tests' }] }),
  );
  const id = h.send({ ...create, chatMode: 'review', reviewers: reviewers.slice(0, 1) });
  assert.throws(() => h.send({ ...follow(id), chatMode: 'normal' }));
  await h.tick();
  assert.equal(h.root.status, 'failed');
  assert.equal(h.root.children.length, 0);
  h.send({ kind: 'stop', id });
  await h.tick();
  assert.equal(h.calls.length, 1);
});

test('Swarm workers edit their assignments and the lead receives the work after restart', async (ctx) => {
  const h = setup(ctx, ({ readOnly, prompt, cwd }) => {
    assert.equal(readOnly, false);
    if (prompt.startsWith('HIVE_WORKER')) {
      const slot = prompt.match(/agent (\d+) of 8/)![1];
      writeFileSync(join(cwd, slot + '.txt'), slot);
      return 'Edited ' + slot + '.txt';
    }
    for (let n = 1; n <= 8; n++) assert.equal(readFileSync(join(cwd, n + '.txt'), 'utf8'), String(n));
    return 'Checked all eight edits';
  });
  const team = Array.from({ length: 8 }, (_, i) => ({ provider: 'demo' as const, focus: 'File ' + (i + 1) }));
  const id = h.send({ ...create, chatMode: 'swarm', reviewers: team });
  await h.tick();
  assert.equal(h.calls.length, 8);
  assert.ok(
    h.calls.every(
      (a, i) =>
        !a.readOnly &&
        a.prompt.includes(create.prompt) &&
        a.prompt.includes('Your assignment: "File ' + (i + 1) + '"'),
    ),
  );
  await h.restart();
  await h.tick();
  assert.equal(h.calls.length, 9);
  assert.equal(h.root.status, 'idle');
  assert.match(h.calls[8].prompt, /Edited 8.txt/);
  assert.equal(h.root.messages.at(-1)?.text, 'Checked all eight edits');
  assert.equal(h.root.messages.filter((m) => m.role === 'user').length, 1);
  h.send(follow(id));
  await h.tick();
  assert.equal(h.root.children.length, 16);
  h.send({ kind: 'stop', id });
  await h.tick();
  assert.equal(h.calls.length, 17);
  assert.equal(h.root.preparing, undefined);
});

test('Zerg borrows the next slots without overrunning capacity and releases priority on downgrade', async (ctx) => {
  const h = setup(ctx, () => 'ok', 2);
  h.send({ ...create, prompt: 'Earlier thread' });
  const id = h.send({ ...create, chatMode: 'zerg', reviewers });
  await h.tick();
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls.every((a) => !a.readOnly && a.prompt.startsWith('HIVE_WORKER')));
  assert.equal(h.root.reason, 'Busy');
  h.send({ kind: 'boost', id, enabled: false });
  await h.tick();
  assert.equal(h.calls[2].prompt, 'Earlier thread');
  assert.equal(h.calls.length, 4);
  await h.tick();
  assert.equal(h.list[1].status, 'idle');
});

test('Persistent retains its goal and progress between turns and stops with evidence', async (ctx) => {
  const h = setup(ctx, ({ prompt }) =>
    prompt.includes('iteration 1')
      ? 'Edited.\nHIVE_GOAL: CONTINUE Run tests'
      : 'HIVE_GOAL: COMPLETE 14 tests passed',
  );
  h.send({ ...create, chatMode: 'persistent' });
  await h.tick();
  await h.restart();
  await h.tick();
  await h.tick();
  assert.equal(h.calls.length, 2);
  assert.match(h.calls[1].prompt, /Run tests/);
  assert.ok(h.calls[1].prompt.endsWith(create.prompt));
  assert.equal(h.root.messages.filter((m) => m.role === 'user').length, 1);
  assert.equal(h.root.messages.at(-1)?.text, 'Goal complete · 14 tests passed');
  assert.equal(h.root.status, 'idle');
});

test('Persistent pauses on blockers and repeated responses, and Stop cancels further attempts', async (ctx) => {
  let reply = 'HIVE_GOAL: BLOCKED Need input';
  const h = setup(ctx, () => reply);
  const id = h.send({ ...create, chatMode: 'persistent' });
  await h.tick();
  await h.tick();
  assert.equal(h.root.goalPaused, true);
  assert.equal(h.calls.length, 1);
  reply = 'HIVE_GOAL: CONTINUE Still trying';
  h.send(follow(id));
  for (let i = 0; i < 4; i++) await h.tick();
  assert.equal(h.root.goalPaused, true);
  assert.equal(h.calls.length, 4);
  h.send(follow(id));
  await h.tick();
  h.send({ kind: 'stop', id });
  await h.restart();
  await h.tick();
  assert.equal(h.root.status, 'stopped');
  assert.equal(h.calls.length, 5);
});

test('The full team can receive a broadcast while the machine runs one turn at a time', async (ctx) => {
  const h = setup(ctx, () => 'done', 1);
  const team = Array.from({ length: maxTurns }, (_, i) => ({
    provider: 'demo' as const,
    focus: 'Part ' + i,
  }));
  assert.throws(() => h.send({ ...create, chatMode: 'swarm', reviewers: [...team, team[0]] }));
  const id = h.send({ ...create, chatMode: 'zerg', reviewers: team });
  await h.tick();
  assert.equal(h.root.children.length, maxTurns);
  assert.equal(h.calls.length, 1);
  const targets = h.root.children.slice(1);
  h.send({ kind: 'broadcast', id, targets, prompt: 'Also check the output' });
  assert.ok(h.list.slice(2).every((child) => child.queue[0].prompt.endsWith('Also check the output')));
  await h.tick();
  assert.equal(h.calls.length, 2);
  h.send({ kind: 'stop', id });
  await h.tick();
  assert.equal(h.calls.length, 2);
});

test('Swarm respects shared writer limits and routes approval to the requesting agent', async (ctx) => {
  const engine = new Engine({
    cwd: tmpdir(),
    db: ':memory:',
    available: ['codex'],
    blocked: () => null,
    parallelShared: () => false,
    permission: () => 'ask',
    run: async ({ approve, emit, readOnly, permission }) => {
      assert.equal(readOnly, false);
      assert.equal(permission, 'ask');
      const allowed = await approve('Apply edit?');
      emit({ type: 'text', text: allowed ? 'Applied' : 'Denied' });
    },
  });
  ctx.after(() => engine.close());
  const id = engine.command(randomUUID(), {
    ...create,
    provider: 'codex',
    chatMode: 'swarm',
    reviewers: reviewers.map((r) => ({ ...r, provider: 'codex' })),
  });
  engine.tick();
  await setImmediate();
  const [, first, second] = engine.list;
  assert.equal(first.status, 'approval');
  assert.equal(second.status, 'queued');
  assert.match(second.reason!, /workspace/);
  engine.command(randomUUID(), { kind: 'decide', id: first.id, approval: first.approval!.id, accept: true });
  await setImmediate();
  assert.equal(first.reviewResult, 'Applied');
  engine.tick();
  await setImmediate();
  assert.equal(second.status, 'approval');
  engine.command(randomUUID(), { kind: 'stop', id });
  assert.equal(second.status, 'stopped');
});

test('Previously queued read-only teams retain their permissions after an upgrade', async (ctx) => {
  const h = setup(ctx);
  h.send({ ...create, chatMode: 'swarm', reviewers });
  delete h.root.workingSwarm;
  await h.tick();
  assert.ok(h.calls.every((c) => c.readOnly && c.prompt.startsWith('HIVE_REVIEW')));
});

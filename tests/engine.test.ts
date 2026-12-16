import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { demo, type Adapter } from '../packages/core/src/demo.ts';
import { Engine, redact } from '../packages/core/src/engine.ts';
import { AdmissionGate } from '../packages/worker/src/admission.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { command, type Command, type Provider } from '../packages/contracts/src/index.ts';

const create = (prompt: string): Command => ({ kind: 'create', prompt, provider: 'demo' });
async function until(ok: () => boolean) {
  for (let i = 0; i < 250; i++) {
    if (ok()) return;
    await sleep(4);
  }
  assert.fail('Timed out');
}
function harness(
  ctx: { after: (fn: () => Promise<void>) => void },
  run: Adapter = demo(1),
  autoTitles?: () => boolean,
  connected?: (provider: Provider, id?: string) => boolean,
) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-test-'));
  let now = 1000;
  const config = {
    cwd,
    db: join(cwd, 'test.db'),
    available: ['demo', 'codex', 'claude'] as Provider[],
    run,
    autoTitles,
    connected,
    blocked: (n: number) => (n ? { kind: 'limit' as const, reason: 'slot full' } : null),
    now: () => now,
  };
  let e = new Engine(config);
  ctx.after(async () => {
    await e.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  return {
    get engine() {
      return e;
    },
    advance: (ms: number) => (now += ms),
    cmd: (c: Command) => e.command(randomUUID(), c),
    restart: async (update = false) => {
      if (update) await e.closeForUpdate();
      else await e.close();
      e = new Engine(config);
    },
  };
}
test('Start now starts only the selected head past the turn limit and replays safely', async (ctx) => {
  const calls: string[] = [];
  const h = harness(ctx, async ({ prompt, signal }) => {
    calls.push(prompt);
    await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
  });
  h.cmd(create('running'));
  h.cmd(create('earlier'));
  const id = h.cmd(create('selected'));
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'follow-up' });
  h.engine.tick();
  const [, earlier, waiting] = h.engine.list;
  const [head, follow] = waiting.queue;
  assert.equal(waiting.reason, 'slot full');
  const start = command.parse({ kind: 'startNow', id, item: head.id });
  assert.throws(() => h.cmd({ kind: 'startNow', id, item: follow.id }), /no longer first/);
  const key = randomUUID();
  assert.equal(h.engine.command(key, start), id);
  assert.equal(h.engine.command(key, start), id);
  assert.throws(() => h.cmd(start), /no longer first/);
  assert.deepEqual(calls, ['running', 'selected']);
  assert.equal(waiting.active?.id, head.id);
  assert.equal(waiting.active?.priority, undefined);
  assert.equal(head.priority, undefined);
  assert.deepEqual(
    waiting.queue.map((q) => q.id),
    [follow.id],
  );
  assert.equal(waiting.reason, undefined);
  // The override never carries over to other queued work.
  h.engine.tick();
  assert.equal(earlier.status, 'queued');
  assert.equal(earlier.reason, 'slot full');
});

test('Start anyway skips only the selected turn’s healthy recovery wait for one attempt', async (ctx) => {
  const gate = new AdmissionGate({ limit: 2 });
  let sample = syntheticSample({ cpuPercent: 95 });
  const calls: string[] = [];
  const e = new Engine({
    cwd: tmpdir(),
    db: ':memory:',
    available: ['demo'],
    blocked: (active) => gate.assess(sample, active),
    run: async ({ prompt, signal }) => {
      calls.push(prompt);
      await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
    },
  });
  ctx.after(() => e.close());
  e.command(randomUUID(), create('earlier'));
  const id = e.command(randomUUID(), create('selected'));
  const [other, selected] = e.list;
  const start = { kind: 'startNow', id, item: selected.queue[0].id } as const;
  const override = command.parse({ ...start, skipRecovery: true });
  e.tick();
  sample = syntheticSample({ sampledAt: sample.sampledAt + 1 });
  e.command(randomUUID(), start);
  assert.match(selected.reason!, /recovering/);
  // Pressure returned between seeing the banner and clicking it.
  sample = syntheticSample({ memoryAvailable: 0 });
  e.command(randomUUID(), override);
  assert.match(selected.reason!, /memory pressure/);
  sample = syntheticSample({ sampledAt: sample.sampledAt + 1 });
  e.tick();
  assert.match(selected.reason!, /recovering/);
  assert.deepEqual(calls, []);
  const key = randomUUID();
  e.command(key, override);
  e.command(key, override);
  e.tick();
  assert.deepEqual(calls, ['selected']);
  assert.match(other.reason!, /recovering/);
  // Skipping the wait also passes a full job limit for that one turn.
  gate.setLimit(1);
  e.command(randomUUID(), { ...start, id: other.id, item: other.queue[0].id, skipRecovery: true });
  assert.deepEqual(calls, ['selected', 'earlier']);
});

test('Start now respects account, project and update gates', async (ctx) => {
  let connected = true;
  const e = new Engine({
    cwd: tmpdir(),
    db: ':memory:',
    available: ['codex'],
    blocked: () => null,
    connected: () => connected,
    run: async ({ signal }) =>
      new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true })),
  });
  ctx.after(() => e.close());
  const chat = { kind: 'create', prompt: 'edit', provider: 'codex', accountId: randomUUID() } as const;
  e.command(randomUUID(), chat);
  e.tick();
  const id = e.command(randomUUID(), chat);
  const t = e.list[1];
  const start = () => e.command(randomUUID(), { kind: 'startNow', id, item: t.queue[0].id });
  e.setDraining(true);
  assert.throws(start, /updating/);
  e.setDraining(false);
  connected = false;
  start();
  assert.match(t.reason!, /connected account/);
  connected = true;
  start();
  assert.match(t.reason!, /shared project writer/);
  assert.equal(t.status, 'queued');
});

test('settling preserves queued work across restart and sending reopens the thread', async (ctx) => {
  const h = harness(ctx);
  const id = h.cmd(create('Keep working'));
  h.cmd({ kind: 'settle', id, settled: true });
  await h.restart();
  const thread = h.engine.list[0];
  assert.equal(thread.settled, true);
  assert.equal(thread.status, 'queued');
  assert.equal(thread.queue[0].prompt, 'Keep working');
  h.cmd({ kind: 'settle', id, settled: false });
  assert.ok(!thread.settled);
  h.cmd({ kind: 'settle', id, settled: true });
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Follow up' });
  assert.ok(!thread.settled);
  assert.equal(thread.queue.length, 2);
});

test('resuming a settled thread returns it to Working ahead of newer threads', (ctx) => {
  const h = harness(ctx);
  const id = h.cmd(create('First task'));
  h.cmd({ kind: 'sleep', id, at: 3000 });
  h.cmd({ kind: 'settle', id, settled: true });
  h.advance(100);
  h.cmd(create('Newer task'));
  h.advance(100);
  h.cmd({ kind: 'resume', id });
  const working = h.engine.list.filter((t) => !t.settled).sort((a, b) => b.updated - a.updated);
  assert.equal(working[0].id, id);
  assert.equal(working[0].status, 'queued');
});

test('command receipts survive restart, expired approval never repeats a confirmed effect', async (ctx) => {
  let edits = 0;
  const h = harness(
    ctx,
    demo(1, () => {
      edits++;
    }),
  );
  const key = randomUUID(),
    c = create('/crash'),
    id = h.engine.command(key, c);
  assert.throws(() => h.engine.command(key, create('different')));
  h.engine.tick();
  const t = h.engine.list[0];
  const decide: Command = { kind: 'decide', id, approval: t.approval!.id, accept: true };
  h.cmd(decide);
  assert.throws(() => h.cmd(decide));
  await until(() => t.status === 'failed');
  await h.restart();
  assert.equal(h.engine.command(key, c), id);
  h.engine.tick();
  assert.equal(h.engine.list.length, 1);
  assert.equal(edits, 1);
  assert.throws(() => h.cmd(decide));
});
test('approval interrupted by restart cannot be replayed', async (ctx) => {
  const h = harness(ctx),
    id = h.cmd(create('/approval'));
  h.engine.tick();
  const approval = h.engine.list[0].approval!.id;
  await h.restart();
  assert.equal(h.engine.list[0].status, 'interrupted');
  assert.throws(() => h.cmd({ kind: 'decide', id, approval, accept: true }));
  h.engine.tick();
  assert.equal(h.engine.list[0].status, 'interrupted');
});
test('competing threads wait, cancellation ignores stale events', async (ctx) => {
  const h = harness(ctx, async ({ signal, emit, approve }) => {
    await approve('allow?');
    if (signal.aborted) emit({ type: 'text', text: 'stale' });
  });
  const id = h.cmd(create('a'));
  h.advance(2);
  h.cmd(create('b'));
  h.engine.tick();
  const [a, b] = h.engine.list;
  assert.equal(b.reason, 'slot full');
  h.advance(30000);
  h.cmd({ kind: 'stop', id });
  await sleep(5);
  h.engine.tick();
  assert.equal(a.status, 'stopped');
  assert.ok(!a.messages.some((m) => m.text === 'stale'));
  assert.ok(b.approval);
  assert.equal(b.active?.startedAt, 31002, 'elapsed time excludes the wait for a slot');
});
test('usage pause retains work, timed wake, no fallback', async (ctx) => {
  const h = harness(ctx),
    id = h.cmd(create('/quota'));
  h.engine.tick();
  await sleep(5);
  assert.equal(h.engine.list[0].status, 'blocked');
  h.cmd({ kind: 'sleep', id, at: 3000 });
  await h.restart();
  h.advance(1999);
  h.engine.tick();
  assert.equal(h.engine.list[0].status, 'sleeping');
  h.advance(1);
  h.engine.tick();
  await sleep(5);
  assert.equal(h.engine.list[0].status, 'blocked');
  assert.equal(h.engine.list[0].provider, 'demo');
});
test('bounded review goes both directions, parent releases slot, schedule catches up once', async (ctx) => {
  const calls: string[] = [];
  const h = harness(ctx, async (input) => {
    calls.push(input.provider);
    input.emit({ type: 'text', text: 'REVIEW: test' });
  });
  for (const [provider, peer] of [
    ['codex', 'claude'],
    ['claude', 'codex'],
  ] as const) {
    h.cmd({ kind: 'create', provider, peer, prompt: 'verify', at: 2000, interval: 'daily' });
  }
  h.advance(1000 * 60 * 60 * 24 * 4);
  for (let i = 0; i < 15; i++) {
    h.engine.tick();
    await sleep(2);
  }
  assert.equal(calls.length, 6);
  assert.equal(h.engine.list.length, 4);
  for (const t of h.engine.list.filter((t) => !t.parent)) {
    assert.equal(t.status, 'idle');
    assert.equal(t.children.length, 1);
    assert.ok(t.schedule!.at > 86400000 * 4);
    assert.equal(h.engine.list.find((ch) => ch.parent === t.id)?.provider, t.peer);
  }
});
test('steering and queue withdrawal are independent', async (ctx) => {
  const h = harness(ctx),
    id = h.cmd(create('first'));
  h.engine.tick();
  h.cmd({ kind: 'send', id, prompt: 'queued', mode: 'queue' });
  const t = h.engine.list[0];
  h.cmd({ kind: 'deleteQueued', id, item: t.queue[0].id });
  h.cmd({ kind: 'send', id, prompt: 'new goal', mode: 'steer' });
  await until(() => t.status === 'idle');
  assert.ok(t.messages.some((m) => m.text.includes('Steering received: new goal')));
  assert.equal(t.queue.length, 0);
});
test('a disconnected account cannot receive direct or queued steering on its live turn', async (ctx) => {
  const accountId = randomUUID();
  let online = true;
  const seen: string[] = [];
  const h = harness(
    ctx,
    async ({ onSteer, signal }) => {
      onSteer(async (text) => {
        seen.push(text);
      });
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    },
    undefined,
    (p, id) => online && p === 'codex' && id === accountId,
  );
  const id = h.cmd({ kind: 'create', provider: 'codex', accountId, prompt: 'Hold' });
  h.engine.tick();
  const t = h.engine.list[0];
  await until(() => !!t.canSteer);
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Keep queued' });
  const queued = { kind: 'steerQueued', id, item: t.queue[0].id, turn: t.active!.id } as const;
  const key = randomUUID();
  online = false;
  assert.throws(() => h.cmd({ kind: 'send', id, mode: 'steer', prompt: 'Do not deliver' }), /Connect/);
  assert.throws(() => h.engine.command(key, queued), /Connect/);
  assert.equal(h.engine.commandResult(key), null);
  assert.equal(t.queue[0].id, queued.item);
  assert.deepEqual(seen, []);
  online = true;
  h.engine.command(key, queued);
  await until(() => seen.length === 1);
  assert.deepEqual(seen, ['Keep queued']);
});

test('a quota retry cannot receive delayed steering or permission edits from the old attempt', async (ctx) => {
  for (const switchAccount of [false, true]) {
    const accountId = randomUUID(),
      next = switchAccount ? randomUUID() : accountId;
    let quota!: () => void;
    const seen: string[] = [];
    let attempts = 0;
    const h = harness(ctx, async ({ accountId: actual, onSteer, signal }) => {
      attempts++;
      assert.equal(actual, attempts === 1 ? accountId : next);
      onSteer(async (text) => {
        seen.push(text);
      });
      if (attempts === 1) {
        await new Promise<void>((resolve) => {
          quota = resolve;
        });
        throw Object.assign(Error('Usage limit reached'), { kind: 'quota' });
      }
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    });
    const id = h.cmd({ kind: 'create', provider: 'codex', accountId, prompt: 'Hold' });
    h.engine.tick();
    await until(() => !!quota);
    h.cmd({ kind: 'send', mode: 'queue', id, prompt: 'Stay queued' });
    const t = h.engine.list[0];
    const old = { kind: 'steerQueued', id, item: t.queue[0].id, turn: t.active!.id } as const;
    quota();
    await until(() => t.status === 'blocked');
    const pausedItem = t.queue[0].id;
    h.cmd(
      switchAccount ? { kind: 'resume', id, accountId: next, provider: 'codex' } : { kind: 'resume', id },
    );
    assert.equal(t.queue[0].id, pausedItem);
    h.engine.tick();
    await until(() => attempts === 2);
    assert.throws(() => h.cmd(old), /active turn changed/);
    await assert.rejects(h.engine.setTurnPermission(id, old.turn, 'auto'), /active turn changed/);
    assert.equal(t.queue[0].id, old.item);
    assert.deepEqual(seen, []);
    h.cmd({ ...old, turn: t.active!.id });
    await until(() => seen.length === 1);
    assert.deepEqual(seen, ['Stay queued']);
    h.cmd({ kind: 'stop', id });
  }
});

test('steer promotes just one queued item once, bound to the turn the user saw', async (ctx) => {
  const delivered: string[] = [];
  const h = harness(ctx, async ({ onSteer, approve }) => {
    onSteer(async (prompt) => {
      delivered.push(prompt);
    });
    await approve('Wait here');
  });
  const id = h.cmd(create('first'));
  h.engine.tick();
  const t = h.engine.list[0];
  for (const prompt of ['later', 'now']) h.cmd({ kind: 'send', mode: 'queue', prompt, id });
  const c = { kind: 'steerQueued', id, turn: t.active!.id, item: t.queue[1].id } as const;
  assert.throws(() => h.cmd({ ...c, turn: randomUUID() }), /turn changed/);
  assert.equal(t.queue.length, 2);
  const key = randomUUID();
  h.engine.command(key, c);
  h.engine.command(key, c);
  assert.throws(() => h.cmd(c), /no longer queued/);
  await until(() => t.messages.some((m) => m.text === 'Steer accepted.'));
  assert.deepEqual(delivered, ['now']);
  assert.deepEqual(
    t.queue.map((q) => q.prompt),
    ['later'],
  );
  assert.equal(t.status, 'approval');
  h.cmd({ kind: 'stop', id });
});

test('parallel approvals wait in order and withdrawn requests cannot take a later decision', async (ctx) => {
  const first = new AbortController();
  const last = new AbortController();
  let answers: boolean[] = [];
  const h = harness(ctx, async ({ approve }) => {
    answers = await Promise.all([
      approve('one', first.signal),
      approve('two'),
      approve('three', last.signal),
    ]);
  });
  const id = h.cmd(create('check'));
  h.engine.tick();
  const t = h.engine.list[0];
  const stale = t.approval!.id;
  last.abort();
  assert.equal(t.approval?.text, 'one');
  first.abort();
  assert.equal(t.approval?.text, 'two');
  assert.throws(() => h.cmd({ kind: 'decide', id, approval: stale, accept: true }), /expired/);
  h.cmd({ kind: 'decide', id, approval: t.approval!.id, accept: true });
  await until(() => t.status === 'idle');
  assert.deepEqual(answers, [false, true, false]);
  assert.equal(t.approval, undefined);
});

test('redact credentials in diagnostics', () => {
  assert.equal(redact('token? password=hunter123'), 'token? password=[redacted]');
});
test('only one real writer runs per shared checkout, a review can still use spare capacity', async (ctx) => {
  const attempts: { readOnly?: boolean }[] = [];
  const e = new Engine({
    db: ':memory:',
    cwd: tmpdir(),
    available: ['claude', 'codex'],
    blocked: () => null,
    run: async (input) => {
      attempts.push(input);
      if (input.prompt.startsWith('HIVE_PLAN')) input.emit({ type: 'text', text: 'REVIEW: inspect' });
      else
        await new Promise<void>((resolve) =>
          input.signal.addEventListener('abort', () => resolve(), { once: true }),
        );
    },
  });
  ctx.after(() => e.close());
  e.command(randomUUID(), { kind: 'create', provider: 'claude', peer: 'codex', prompt: 'first' });
  e.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'second' });
  e.tick();
  assert.equal(attempts.length, 1);
  assert.match(e.list[1].reason!, /shared project writer/);
  await sleep(1);
  e.tick();
  assert.equal(attempts.length, 3);
  assert.equal(attempts.filter((x) => x.readOnly).length, 1);
  e.command(randomUUID(), { kind: 'stopAll' });
  assert.ok(e.list.every((t) => t.status === 'stopped'));
});
test('deterministic fake clock and ID sequence reproduce a streamed run', async () => {
  async function replay() {
    let n = 0,
      at = 100;
    const e = new Engine({
      db: ':memory:',
      cwd: tmpdir(),
      available: ['demo'],
      now: () => at,
      uid: () => String(++n),
      blocked: () => null,
      run: demo(4, undefined, async (ms) => {
        at += ms;
      }),
    });
    e.command('repeat', create('play'));
    e.tick();
    await until(() => e.list[0].status === 'idle');
    await e.close();
    return e.list;
  }
  assert.deepEqual(await replay(), await replay());
});

test('an update expires approvals and resumes before follow-ups and due schedules', async (ctx) => {
  const calls: string[] = [];
  let edits = 0;
  const h = harness(ctx, async ({ prompt, sessionId, approve, emit }) => {
    calls.push(prompt);
    if (prompt === 'edit') {
      emit({ type: 'session', text: 'retained' });
      if (await approve('Allow edit?')) edits++;
    }
    if (prompt === 'follow-up') assert.equal(sessionId, 'retained');
  });
  const id = h.cmd(create('edit'));
  h.engine.tick();
  h.cmd({ kind: 'send', mode: 'queue', id, prompt: 'follow-up' });
  h.cmd({ kind: 'create', provider: 'demo', prompt: 'scheduled', at: 1100 });
  h.engine.setDraining(true);
  h.advance(500);
  h.engine.tick();
  assert.equal(h.engine.readyToRestart, true);
  const approval = h.engine.list[0].approval!.id;
  await h.restart(true);
  assert.equal(edits, 0);
  const resumed = h.engine.list.find((t) => t.id === id)!;
  assert.equal(resumed.status, 'queued');
  assert.equal(resumed.approval, undefined);
  assert.deepEqual(
    resumed.queue.map((q) => q.prompt),
    ['edit', 'follow-up'],
  );
  h.engine.tick();
  const fresh = resumed.approval!.id;
  assert.notEqual(fresh, approval);
  assert.throws(() => h.cmd({ kind: 'decide', id, approval, accept: true }));
  h.cmd({ kind: 'decide', id, approval: fresh, accept: true });
  await until(() => resumed.status === 'queued');
  assert.equal(resumed.messages.filter((m) => m.role === 'user').length, 1);
  h.engine.tick();
  await until(() => h.engine.list.find((t) => t.id === id)!.status === 'idle');
  h.engine.tick();
  await until(() => h.engine.list.find((t) => t.id !== id)!.status === 'idle');
  assert.deepEqual(calls, ['edit', 'edit', 'follow-up', 'scheduled']);
  assert.equal(edits, 1);
});

test('elapsed time survives successive updates and resets only for a new follow-up', async (ctx) => {
  let finish!: () => void;
  const h = harness(ctx, async ({ signal }) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  });
  const id = h.cmd(create('long task'));
  h.advance(12000); // Initial queue time is excluded.
  h.engine.tick();
  const start = h.engine.list[0].active!.startedAt;
  assert.equal(start, 13000);
  h.advance(60000);
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'follow-up' });
  for (const legacy of [true, false]) {
    const previous = h.engine.list[0].active!.id;
    h.engine.setDraining(true);
    await h.restart(true);
    const thread = h.engine.list[0];
    const saved = thread.queue[0].continuation!;
    if (legacy)
      delete saved.startedAt; // Older installers saved only the history boundary.
    else assert.equal(saved.startedAt, start);
    h.advance(9000);
    h.engine.tick();
    assert.notEqual(thread.active!.id, previous);
    assert.equal(thread.active!.startedAt, start);
  }
  finish();
  await until(() => h.engine.list[0].status === 'queued');
  h.advance(1000);
  h.engine.tick();
  assert.equal(h.engine.list[0].active!.prompt, 'follow-up');
  assert.equal(h.engine.list[0].active!.startedAt, 92000);
});

test('an update checkpoints concurrent turns atomically and resumes their sessions once', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-update-'));
  const db = join(cwd, 'state.db');
  const calls: Parameters<Adapter>[0][] = [];
  let mode: 'ask' | 'auto' = 'ask';
  const config = {
    cwd,
    db,
    available: ['codex', 'claude'] as Provider[],
    permission: () => mode,
    blocked: () => null,
    connected: () => true,
    workspace: async (id: string) => join(cwd, id),
    run: async (input: Parameters<Adapter>[0]) => {
      calls.push(input);
      if (input.sessionId) {
        input.emit({ type: 'text', text: 'Finished.' });
        return;
      }
      input.emit({ type: 'session', text: 'session-' + input.provider });
      input.emit({ type: 'text', text: 'Partial progress for ' + input.provider });
      await new Promise<void>((resolve) => input.signal.addEventListener('abort', () => resolve()));
      input.emit({ type: 'text', text: 'late output' });
    },
  };
  let engine = new Engine(config);
  ctx.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  for (const provider of config.available)
    engine.command(randomUUID(), {
      kind: 'create',
      provider,
      accountId: randomUUID(),
      isolated: true,
      model: 'test-model',
      prompt: 'Complete ' + provider,
    });
  engine.tick();
  await until(() => calls.length === 2);
  engine.setDraining(true);
  assert.ok(engine.readyToRestart);
  engine.setDraining(false);
  assert.throws(() => engine.closeForUpdate(), /No update pending/);
  engine.setDraining(true);
  // Simulate a failed write on the second thread. Neither process may be
  // stopped and neither saved thread may be partially converted to a queue.
  const inspect = new DatabaseSync(db);
  try {
    inspect.exec(`CREATE TRIGGER break_update BEFORE INSERT ON events WHEN NEW.kind = 'update'
      AND EXISTS(SELECT 1 FROM events WHERE kind = 'update')
      BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`);
    assert.throws(() => engine.closeForUpdate(), /simulated failure/);
    assert.equal(inspect.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'update'").get()!.n, 0);
    assert.ok(calls.every((input) => !input.signal.aborted));
    inspect.exec('DROP TRIGGER break_update');
  } finally {
    inspect.close();
  }
  await engine.closeForUpdate();
  assert.ok(calls.every((input) => input.signal.aborted));
  mode = 'auto';
  engine = new Engine(config);
  engine.tick();
  await until(() => engine.list.every((t) => t.status === 'idle'));
  engine.tick();
  assert.equal(calls.length, 4);
  for (const original of calls.slice(0, 2)) {
    const resumed = calls.find((call) => call.sessionId === 'session-' + original.provider)!;
    assert.equal(resumed.accountId, original.accountId);
    assert.equal(resumed.model, original.model);
    assert.equal(resumed.cwd, original.cwd);
    assert.equal(resumed.permission, 'ask');
    assert.ok(resumed.prompt.includes('Partial progress for ' + original.provider));
    assert.ok(resumed.prompt.includes('Complete ' + original.provider));
    assert.match(resumed.prompt, /Do not repeat completed actions/);
    assert.doesNotMatch(resumed.prompt, /late output|HIVE_TITLE/);
  }
  for (const t of engine.list) {
    assert.equal(t.messages.filter((m) => m.role === 'user').length, 1);
    assert.equal(t.messages.at(-1)?.text, 'Finished.');
  }
});

test('a mid-response update continues the demo without repeating an approved edit', async (ctx) => {
  let edits = 0;
  const h = harness(
    ctx,
    demo(3, () => edits++),
  );
  const id = h.cmd(create('/approval'));
  h.engine.tick();
  const t = h.engine.list[0];
  h.cmd({ kind: 'decide', id, approval: t.approval!.id, accept: true });
  await until(() => !!t.messages.at(-1)?.text.includes('This is'));
  h.engine.setDraining(true);
  await h.restart(true);
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  const reply = h.engine.list[0].messages
    .filter((m) => m.role === 'assistant')
    .map((m) => m.text)
    .join('');
  assert.match(reply, /^Simulated edit confirmed\. This is a simulated run\./);
  assert.match(reply, /real work\. $/);
  assert.equal(edits, 1);
});

test('cancelling a staged update releases the queue, and a Swarm continues across restart', async (ctx) => {
  const h = harness(ctx);
  h.cmd({ kind: 'create', prompt: 'plan', provider: 'demo', peer: 'demo' });
  h.engine.setDraining(true);
  h.engine.tick();
  assert.equal(h.engine.list[0].status, 'queued');
  h.engine.setDraining(false);
  h.engine.tick();
  h.engine.setDraining(true);
  await until(() => h.engine.list[0].status === 'waiting');
  assert.equal(h.engine.list[1].status, 'queued');
  await h.restart(true);
  h.engine.tick();
  await until(() => h.engine.list[1].status === 'idle');
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  assert.equal(h.engine.list.length, 2);
  assert.match(h.engine.list[0].messages.at(-1)!.text, /reviewer finished/);
});

test('live dispatch requires explicit accounts, including old queued work and the Swarm reviewer', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-rebind-'));
  const db = join(dir, 'threads.sqlite');
  const config = {
    db,
    cwd: dir,
    blocked: () => null,
    available: ['demo', 'codex', 'claude'] as Provider[],
    run: demo(1),
  };
  const old = new Engine(config);
  const id = old.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'legacy' });
  await old.close();
  const account = randomUUID(),
    received: string[] = [];
  const e = new Engine({
    ...config,
    connected: (p, a) => p === 'codex' && a === account,
    run: async (input) => {
      received.push(input.accountId!);
    },
  });
  ctx.after(async () => {
    await e.close();
    rmSync(dir, { recursive: true, force: true });
  });
  e.tick();
  assert.deepEqual(received, []);
  assert.throws(() => e.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'unconfirmed' }));
  assert.throws(() =>
    e.command(randomUUID(), {
      kind: 'create',
      provider: 'codex',
      accountId: account,
      peer: 'claude',
      prompt: 'unconfirmed reviewer',
    }),
  );
  e.command(randomUUID(), { kind: 'configure', id, accountId: account, model: 'selected' });
  e.tick();
  assert.deepEqual(received, [account]);
});

test('spawns separate lead blocks without splitting streaming deltas or duplicating child replies', async (ctx) => {
  const h = harness(ctx, async ({ emit }) => {
    emit({ type: 'text', text: 'First ' });
    emit({ type: 'status', text: 'Started', agent: { id: 'worker', state: 'running', name: 'Scout' } });
    const agent = { id: 'worker', role: 'assistant' as const, item: 'reply' };
    emit({ type: 'status', text: 'Partial', agent });
    emit({ type: 'text', text: 'line.' });
    emit({ type: 'text', text: '\n\n', newBlock: true });
    emit({ type: 'text', text: 'After spawn.' });
    emit({ type: 'status', text: 'Full reply', agent });
    emit({ type: 'status', text: 'Agent finished', agent: { id: 'worker', state: 'finished' } });
    emit({ type: 'text', text: '\n\nStill together.', newBlock: true });
  });
  h.cmd({ kind: 'create', provider: 'codex', accountId: randomUUID(), prompt: 'test' });
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  await h.restart();
  const messages = h.engine.list[0].messages;
  assert.deepEqual(
    messages.filter((m) => m.role === 'assistant').map((m) => m.text),
    ['First line.', 'After spawn.\n\nStill together.'],
  );
  assert.deepEqual(
    messages.slice(-5).map((m) => m.role),
    ['assistant', 'system', 'system', 'assistant', 'system'],
  );
  const agents = messages.filter((m) => m.agent);
  assert.equal(agents[0].provider, 'codex');
  assert.equal(agents[0].agent?.name, 'Scout');
  assert.ok(agents[0].agent?.turn && agents[0].agent.turn === agents[1].agent?.turn);
  assert.equal(agents.length, 3);
  assert.equal(agents[1].agent?.role, 'assistant');
  assert.equal(agents[1].text, 'Full reply');
  assert.equal(agents[2].agent?.state, 'finished');
});

test('reply models, tool models and paired command ids survive model changes and restarts', async (ctx) => {
  const h = harness(ctx, async ({ emit, model }) => {
    emit({ type: 'status', text: 'Command: pwd', model, commandId: '1' });
    emit({ type: 'status', text: 'Command exited with 0', commandId: '1' });
    emit({ type: 'text', text: 'Done', model: model + '-resolved' });
  });
  const accountId = randomUUID();
  const id = h.cmd({ kind: 'create', provider: 'codex', model: 'first', prompt: 'first', accountId });
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  h.cmd({ kind: 'configure', id, accountId, model: 'second' });
  h.cmd({ kind: 'send', id, prompt: 'second', mode: 'queue' });
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  await h.restart();
  const events = h.engine.list[0].messages.filter((m) => m.commandId);
  assert.deepEqual(
    h.engine.list[0].messages.filter((m) => m.role === 'assistant').map((m) => m.model),
    ['first-resolved', 'second-resolved'],
  );
  assert.deepEqual(
    events.map((m) => m.model),
    ['first', undefined, 'second', undefined],
  );
  assert.equal(events[0].commandId, events[1].commandId);
  assert.equal(events[2].commandId, events[3].commandId);
  assert.notEqual(events[0].commandId, events[2].commandId);
});

test('switching a thread preserves the original assistant identity across restarts', async (ctx) => {
  const h = harness(ctx, async (input) => input.emit({ type: 'text', text: 'Done' }));
  const id = h.cmd({ kind: 'create', provider: 'codex', prompt: 'first', accountId: randomUUID() });
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  h.cmd({ kind: 'configure', id, provider: 'claude', accountId: randomUUID() });
  h.cmd({ kind: 'send', id, prompt: 'second', mode: 'queue' });
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  await h.restart();
  assert.deepEqual(
    h.engine.list[0].messages.filter((m) => m.role === 'assistant').map((m) => m.provider),
    ['codex', 'claude'],
  );
});

test('only the initial live turn requests a title and metadata never enters chat', async (ctx) => {
  const prompts: string[] = [];
  const h = harness(ctx, async ({ prompt, emit }) => {
    prompts.push(prompt);
    if (prompts.length === 1) {
      emit({ type: 'status', text: 'Connected' });
      for (const text of 'HIVE_TITLE: Restore checkout sessions\r\n') emit({ type: 'text', text });
    }
    emit({ type: 'text', text: 'Done.' });
  });
  const prompt = 'Hey, could you please fix the checkout bug? Sessions vanish after a reload.';
  const id = h.cmd({ kind: 'create', provider: 'codex', prompt });
  assert.equal(h.engine.list[0].title, 'Fix the checkout bug');
  h.engine.tick();
  await until(() => h.engine.list[0].status === 'idle');
  await h.restart();
  const t = h.engine.list[0];
  assert.equal(t.title, 'Restore checkout sessions');
  assert.deepEqual(
    t.messages.map((m) => m.text),
    [prompt, 'Connected', 'Done.'],
  );
  h.cmd({ kind: 'send', id, prompt: 'More detail', mode: 'queue' });
  h.engine.tick();
  await until(() => t.status === 'idle');
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /HIVE_TITLE:/);
  assert.ok(prompts[0].endsWith(prompt));
  assert.equal(prompts[1], 'More detail');
  assert.equal(t.title, 'Restore checkout sessions');
});

test('rename during a streamed title wins, survives restart and preserves the conversation', async (ctx) => {
  const h = harness(ctx, async ({ emit, approve }) => {
    emit({ type: 'text', text: 'HIVE_TI' });
    await approve('Proceed?');
    emit({ type: 'text', text: 'TLE: Generated label\nActual answer' });
  });
  const id = h.cmd({ kind: 'create', provider: 'claude', prompt: 'Investigate' });
  h.engine.tick();
  const t = h.engine.list[0];
  assert.equal(t.messages.length, 1);
  const key = randomUUID();
  const rename = { kind: 'rename', id, title: '  Payment recovery  ' } as const;
  for (const title of [' ', 'a\nb', 'x'.repeat(101), 'abc\u202e123'])
    assert.throws(() => h.cmd({ ...rename, title }));
  h.engine.command(key, rename);
  h.cmd({ kind: 'decide', id, approval: t.approval!.id, accept: true });
  await until(() => t.status === 'idle');
  assert.equal(t.title, 'Payment recovery');
  assert.deepEqual(
    t.messages.map((m) => m.text),
    ['Investigate', 'Approved once.', 'Actual answer'],
  );
  h.cmd({ ...rename, title: 'Follow up' });
  await h.restart();
  assert.equal(h.engine.command(key, rename), id);
  assert.equal(h.engine.list[0].title, 'Follow up');
});

test('off, demo and manual names cost no tokens, including scheduled work', async (ctx) => {
  let enabled = false;
  const prompts: string[] = [];
  const h = harness(
    ctx,
    async ({ prompt }) => {
      prompts.push(prompt);
    },
    () => enabled,
  );
  h.cmd({ kind: 'create', provider: 'claude', prompt: 'Disabled' });
  enabled = true;
  h.cmd(create('Demo'));
  const id = h.cmd({ kind: 'create', provider: 'codex', prompt: 'Manual' });
  h.cmd({ kind: 'rename', id, title: 'My title' });
  h.cmd({ kind: 'create', provider: 'codex', prompt: 'Scheduled', at: 2000 });
  for (const t of h.engine.list.slice(0, 3)) {
    h.engine.tick();
    await until(() => t.status === 'idle');
  }
  enabled = false;
  h.advance(1000);
  h.engine.tick();
  await until(() => h.engine.list[3].status === 'idle');
  assert.deepEqual(prompts, ['Disabled', 'Demo', 'Manual', 'Scheduled']);
  assert.equal(h.engine.list[2].title, 'My title');
});

test('recurring work asks once and keeps the local title if the model skips the marker', async (ctx) => {
  const prompts: string[] = [];
  const h = harness(ctx, async ({ prompt, emit }) => {
    prompts.push(prompt);
    emit({ type: 'text', text: 'HI' });
    emit({ type: 'text', text: 'VE is online' });
  });
  h.cmd({ kind: 'create', provider: 'codex', prompt: 'Please check uptime.', at: 1000, interval: 'hourly' });
  const t = h.engine.list[0];
  for (let i = 0; i < 2; i++) {
    h.engine.tick();
    await until(() => t.status === 'idle');
    h.advance(3600000);
  }
  assert.match(prompts[0], /HIVE_TITLE:/);
  assert.equal(prompts[1], 'Please check uptime.');
  assert.equal(t.title, 'Check uptime');
  assert.equal(t.messages.at(-1)?.text, 'HIVE is online');
});

test('title lines stay out of streamed replies and delegated review prompts', async (ctx) => {
  const calls: string[] = [];
  const h = harness(ctx, async ({ prompt, emit }) => {
    calls.push(prompt);
    if (prompt.startsWith('HIVE_PLAN')) {
      emit({ type: 'text', text: '**HIVE_' });
      emit({ type: 'text', text: 'TITLE:** Review password=example\nProposal\nREVIEW: inspect' });
    } else emit({ type: 'text', text: 'Looks good.' });
  });
  h.cmd({ kind: 'create', provider: 'codex', peer: 'claude', prompt: 'Check settings' });
  h.engine.tick();
  const lead = h.engine.list[0];
  await until(() => lead.status === 'waiting');
  assert.equal(lead.title, 'Review password=[redacted]');
  assert.equal(lead.messages.find((m) => m.role === 'assistant')?.text, 'Proposal\nREVIEW: inspect');
  h.engine.tick();
  await until(() => h.engine.list[1].status === 'idle');
  assert.doesNotMatch(calls[1], /HIVE_TITLE|password/);
});

for (const timed of [false, true]) {
  test((timed ? 'timed wake' : 'manual wake') + ' after failure holds follow-ups for review', async (ctx) => {
    const calls: string[] = [];
    const h = harness(ctx, async ({ prompt, emit }) => {
      calls.push(prompt);
      if (calls.length === 1) throw Error('Stopped after a partial change');
      emit({ type: 'text', text: 'Done' });
    });
    const id = h.cmd(create('Check the first change'));
    h.engine.tick();
    await until(() => h.engine.list[0].status === 'failed');
    const failed = h.engine.list[0].lastFailed!.id;
    h.cmd({ kind: 'sleep', id, at: timed ? 5000 : undefined });
    h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Start the second change' });
    await h.restart();
    const t = h.engine.list[0];
    assert.equal(t.status, 'sleeping');
    assert.throws(() => h.cmd({ kind: 'retry', id }), /Cannot retry/);
    if (timed) h.advance(4001);
    else h.cmd({ kind: 'resume', id });
    h.engine.tick();
    assert.equal(t.status, 'interrupted');
    assert.equal(t.wakeAt, undefined);
    assert.equal(t.lastFailed?.id, failed);
    assert.equal(t.queue.length, 1);
    assert.deepEqual(calls, ['Check the first change']);
    // An explicit decision can retry the first turn or proceed to the later work.
    h.cmd({ kind: timed ? 'resume' : 'retry', id });
    h.engine.tick();
    if (!timed) {
      await until(() => t.status === 'queued');
      h.engine.tick();
    }
    await until(() => t.status === 'idle');
    assert.deepEqual(calls, [
      'Check the first change',
      ...(!timed ? ['Check the first change'] : []),
      'Start the second change',
    ]);
  });
}

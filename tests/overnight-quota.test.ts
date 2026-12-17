import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { command } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { ProviderError } from '../packages/providers/src/types.ts';

const evening = Date.UTC(2026, 11, 14, 23, 45);
const hour = 3_600_000;
const reset = evening + hour;
const work = randomUUID();
const personal = randomUUID();

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-night-quota-'));
  const db = join(cwd, 'project.sqlite');
  const state = { now: evening, busy: false, offline: false, ask: false, reject: true };
  const calls: { accountId?: string; permission?: string; prompt: string }[] = [];
  const open = () =>
    new Engine({
      cwd,
      db,
      now: () => state.now,
      blocked: () => (state.busy ? 'Machine busy' : null),
      connected: (_, id) => id === personal || (id === work && !state.offline),
      available: ['codex', 'claude'],
      permission: () => (state.ask ? 'ask' : 'auto'),
      autoTitles: () => false,
      run: async ({ accountId, permission, prompt, emit, approve }) => {
        // A second thread on the same account reports a new limit while the
        // original task is waiting for admission. No private ledger mutation.
        if (prompt.endsWith('Observe usage')) {
          if (await approve('Report updated limits')) {
            emit({ type: 'usage', windows: [{ label: '7d', status: 'rejected', resetsAt: reset + hour }] });
          }
          emit({ type: 'text', text: 'Observation complete' });
          return;
        }
        calls.push({ accountId, permission, prompt });
        if (state.reject && accountId === work) {
          state.reject = false;
          emit({ type: 'usage', windows: [{ label: '5h', usedPercent: 100, resetsAt: reset }] });
          throw new ProviderError('quota', 'Usage limit reached', 'codex');
        }
        emit({ type: 'text', text: 'Finished' });
      },
    });
  let engine = open();
  t.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const send = (value: unknown) => engine.command(randomUUID(), command.parse(value));
  const thread = (id: string) => engine.list.find((x) => x.id === id)!;
  async function tick(at = state.now) {
    state.now = at;
    engine.tick();
    await settle();
  }
  function create(extra: object = {}) {
    return send({ kind: 'create', provider: 'codex', accountId: work, prompt: 'Run checks', ...extra });
  }
  async function asleep(extra: object = {}) {
    const id = create(extra);
    await tick();
    if (thread(id).status === 'waiting') await tick();
    assert.equal(thread(id).status, 'blocked');
    const item = thread(id).queue[0].id;
    send({ kind: 'sleepUntilReset', id, item, at: reset });
    assert.equal(thread(id).status, 'sleeping');
    return { id, item };
  }
  return {
    calls,
    db,
    state,
    send,
    thread,
    mode: (id: string, mode: 'ask' | 'auto') => engine.setThreadPermission(id, mode),
    create,
    tick,
    asleep,
    async restart() {
      await engine.close();
      engine = open();
    },
  };
}

for (const gate of ['busy', 'offline'] as const) {
  test('a quota wake held ' + gate + ' keeps its account until dispatch across restarts', async (t) => {
    const f = fixture(t);
    f.state.ask = true;
    const { id, item } = await f.asleep();
    f.state.ask = false;
    f.state[gate] = true;
    await f.restart();
    await f.tick(reset);
    assert.equal(f.thread(id).status, 'queued');
    assert.equal(f.thread(id).wakeAt, undefined);
    await f.restart();
    assert.equal(f.thread(id).resetItem, item);
    assert.throws(() => f.send({ kind: 'configure', id, accountId: personal }));
    assert.equal(f.thread(id).accountId, work);
    assert.equal(f.calls.length, 1);
    f.state[gate] = false;
    await f.tick(reset + 1);
    await f.restart();
    await f.tick(reset + hour);
    assert.equal(f.thread(id).status, 'idle');
    assert.equal(f.thread(id).resetItem, undefined);
    assert.deepEqual(
      f.calls.map((call) => [call.accountId, call.permission]),
      [
        [work, 'ask'],
        [work, 'ask'],
      ],
    );
    f.send({ kind: 'configure', id, accountId: personal });
    assert.equal(f.thread(id).accountId, personal);
  });
}

test('a newer exhausted window during admission cancels the one requested retry', async (t) => {
  const f = fixture(t);
  const { id, item } = await f.asleep();
  const observer = f.create({ prompt: 'Observe usage' });
  await f.tick(reset - 1);
  const approval = f.thread(observer).approval!.id;
  f.state.busy = true;
  await f.tick(reset);
  assert.equal(f.thread(id).status, 'queued');
  f.send({ kind: 'decide', id: observer, approval, accept: true });
  await settle();
  assert.equal(f.thread(observer).status, 'idle');
  f.state.busy = false;
  await f.restart();
  await f.tick(reset + 1);
  assert.equal(f.thread(id).status, 'blocked');
  assert.equal(f.thread(id).queue[0].id, item);
  assert.equal(f.thread(id).resetItem, undefined);
  await f.tick(reset + hour);
  assert.equal(f.calls.length, 1, 'another reset needs another decision');
  f.send({ kind: 'resume', id });
  await f.tick();
  assert.deepEqual(
    f.calls.map((call) => call.accountId),
    [work, work],
  );
});

test('removing the sleeping retry leaves a future schedule ready without replaying the removed slot', async (t) => {
  const f = fixture(t);
  const { id, item } = await f.asleep({ at: evening, interval: 'daily', runs: 2 });
  const next = evening + 24 * hour;
  assert.equal(f.thread(id).schedule?.at, next);
  f.send({ kind: 'deleteQueued', id, item });
  await f.restart();
  assert.equal(f.thread(id).status, 'idle');
  assert.equal(f.thread(id).resetItem, undefined);
  assert.equal(f.thread(id).wakeAt, undefined);
  await f.tick(reset);
  assert.equal(f.calls.length, 1);
  await f.tick(next);
  assert.equal(f.calls.length, 2);
  assert.equal(f.thread(id).schedule, undefined);
});

for (const beforeWake of [true, false]) {
  test(
    'removing a retry ' + (beforeWake ? 'before' : 'after') + ' wake preserves follow-up timing',
    async (t) => {
      const f = fixture(t);
      const { id, item } = await f.asleep();
      f.send({ kind: 'send', id, mode: 'queue', prompt: 'Follow-up only' });
      if (!beforeWake) {
        f.state.busy = true;
        await f.tick(reset);
      }
      f.send({ kind: 'deleteQueued', id, item });
      await f.restart();
      assert.equal(f.thread(id).status, beforeWake ? 'sleeping' : 'queued');
      assert.equal(f.thread(id).resetItem, undefined);
      assert.equal(f.thread(id).wakeAt, beforeWake ? reset : undefined);
      if (beforeWake) await f.tick(reset - 1);
      assert.equal(f.calls.length, 1);
      f.state.busy = false;
      await f.tick(reset);
      assert.equal(f.thread(id).status, 'idle');
      assert.equal(f.calls.length, 2);
      assert.ok(f.calls[1].prompt.endsWith('Follow-up only'));
      await f.tick(reset + hour);
      assert.equal(f.calls.length, 2);
    },
  );
}

test('a held Swarm lead retries its report turn without spawning another team', async (t) => {
  const f = fixture(t);
  const { id, item } = await f.asleep({
    chatMode: 'swarm',
    reviewers: [{ provider: 'claude', accountId: personal, focus: 'Inspect tests' }],
  });
  const children = [...f.thread(id).children];
  assert.equal(children.length, 1);
  f.state.busy = true;
  await f.tick(reset);
  await f.restart();
  assert.equal(f.thread(id).resetItem, item);
  f.state.busy = false;
  await f.tick(reset + 1);
  await f.tick();
  assert.equal(f.thread(id).status, 'idle');
  assert.deepEqual(f.thread(id).children, children);
  assert.equal(f.thread(id).resetItem, undefined);
  assert.deepEqual(
    f.calls.map((call) => call.accountId),
    [personal, work, work],
  );
});

test('an Ask occurrence queued from a one-off schedule raises the compatibility floor', async (t) => {
  const f = fixture(t);
  const id = f.create({ at: reset });
  f.mode(id, 'ask');
  f.state.busy = true;
  await f.tick(reset);
  assert.equal(f.thread(id).schedule, undefined);
  assert.equal(f.thread(id).queue[0].requireAsk, true);
  await f.restart();
  const db = new DatabaseSync(f.db, { readOnly: true });
  try {
    assert.ok(Number(db.prepare('PRAGMA user_version').get()!.user_version) >= 9);
  } finally {
    db.close();
  }
  f.mode(id, 'auto');
  f.state.busy = false;
  f.state.reject = false;
  await f.tick();
  assert.equal(f.calls[0].permission, 'ask');
});

for (const table of ['project_usage', 'project_context'] as const) {
  test('a failed ' + table + ' read while waking cannot spend an authorized retry', async (t) => {
    const f = fixture(t);
    const { id, item } = await f.asleep();
    assert.ok(f.thread(id).queue[0].quotaRetry?.context);
    const db = new DatabaseSync(f.db);
    try {
      db.exec('ALTER TABLE ' + table + ' RENAME TO temporarily_unavailable');
      await assert.rejects(f.tick(reset), /could not read this project/i);
      assert.equal(f.thread(id).status, table === 'project_usage' ? 'sleeping' : 'queued');
      assert.equal(f.thread(id).queue[0].id, item);
      assert.equal(f.thread(id).active, undefined);
      assert.deepEqual(
        f.calls.map((call) => call.accountId),
        [work],
      );
      db.exec('ALTER TABLE temporarily_unavailable RENAME TO ' + table);
    } finally {
      db.close();
    }
    // A stopped service cannot resume dispatch behind its owner's back.
    await f.tick(reset + 1);
    assert.equal(f.calls.length, 1);
    await f.restart();
    await f.tick(reset + 2);
    assert.deepEqual(
      f.calls.map((call) => call.accountId),
      [work, work],
    );
    assert.equal(f.thread(id).status, 'idle');
  });
}

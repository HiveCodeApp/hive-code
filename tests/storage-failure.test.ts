import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import type { Command, Thread } from '../packages/contracts/src/index.ts';
import type { Adapter } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

const create = (prompt: string): Command => ({ kind: 'create', provider: 'demo', prompt });

function project(ctx: TestContext, script?: Adapter) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-storage-failure-'));
  const calls: string[] = [];
  const signals: AbortSignal[] = [];
  const decisions: boolean[] = [];
  let releaseApproval: (() => void) | undefined;
  const config: ConstructorParameters<typeof Engine>[0] = {
    db: join(cwd, 'project.sqlite'),
    cwd,
    available: ['demo', 'codex'],
    autoTitles: () => false,
    permission: () => 'ask',
    blocked: (active) => (active ? 'One turn at a time' : null),
    run: async (input) => {
      const { prompt, emit, signal, approve } = input;
      calls.push(prompt);
      signals.push(signal);
      if (script) return script(input);
      if (prompt === 'Ask before editing') {
        // Like the demo adapter, wait on Hive's answer without a separate cancellation signal.
        const answer = approve('Allow the simulated edit?').then((allowed) => {
          decisions.push(allowed);
        });
        const teardown = new Promise<void>((resolve) => {
          releaseApproval = resolve;
        });
        await Promise.race([answer, teardown]);
        return;
      }
      if (prompt === 'Hold until stopped') {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
        // An adapter may still have buffered output when it receives the abort.
        emit({ type: 'text', text: 'Late output' });
        return;
      }
      emit({ type: 'text', text: 'Finished ' + prompt });
    },
  };
  let engine = new Engine(config);
  const db = new DatabaseSync(config.db);
  ctx.after(async () => {
    try {
      // Even if Hive loses an approval resolver the failing test must still be able to close.
      releaseApproval?.();
      await engine.close();
    } finally {
      db.close();
      rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  return {
    get engine() {
      return engine;
    },
    calls,
    signals,
    decisions,
    failOn(kind: 'receipt' | 'send' | 'dispatch' | 'completed' | 'stream' | 'permissions' | 'recovery') {
      // Fail after the thread upsert. A receipt failure also follows the event and any attachment writes.
      const step = kind === 'receipt' ? 'receipts' : `events WHEN NEW.kind = '${kind}'`;
      db.exec(`CREATE TRIGGER reject_write AFTER INSERT ON ${step}
        BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`);
    },
    repair() {
      db.exec('DROP TRIGGER reject_write');
    },
    durable() {
      return {
        threads: db.prepare('SELECT id, data FROM threads ORDER BY id').all(),
        events: db.prepare('SELECT * FROM events ORDER BY seq').all(),
        receipts: db.prepare('SELECT * FROM receipts ORDER BY id').all(),
        files: db.prepare('SELECT id FROM attachments ORDER BY id').all(),
      };
    },
    async reopen(permission: 'ask' | 'auto' = 'ask', readOnly = false) {
      await engine.close();
      engine = new Engine({ ...config, permission: () => permission });
      assert.equal(engine.writeFailed, readOnly);
    },
  };
}

// Dropping the trigger makes writes possible again. Only a new engine may resume dispatch.
async function assertHalted(p: ReturnType<typeof project>) {
  const { engine } = p;
  assert.equal(engine.writeFailed, true);
  assert.equal(engine.storageFailureSignal.aborted, true);
  const durable = p.durable();
  const snapshot = structuredClone(engine.snapshotThreads());
  // Both the engine and its owner view must discard uncommitted changes immediately.
  const saved = durable.threads.map((row) => JSON.parse(String(row.data)) as Thread);
  for (const rows of [engine.list, snapshot]) {
    assert.deepEqual(rows.map((t) => t.id).sort(), saved.map((t) => t.id).sort());
    for (const t of rows) {
      const committed = saved.find((row) => row.id === t.id)!;
      assert.equal(t.status, committed.active ? 'interrupted' : committed.status);
      assert.equal(t.active, undefined);
      assert.equal(t.approval, undefined);
      assert.equal(t.canSteer, undefined);
      assert.deepEqual(
        t.queue.map((job) => job.prompt),
        committed.queue.map((job) => job.prompt),
      );
      assert.deepEqual(
        t.messages.map((m) => m.text),
        committed.messages.map((m) => m.text),
      );
    }
  }
  const context = engine.projectContext;
  const calls = p.calls.slice();
  const key = randomUUID();
  assert.throws(() => engine.command(key, create('New work')));
  assert.throws(() => engine.saveProjectContext({ ...context, notes: 'New notes' }));
  engine.tick();
  await settle();
  assert.equal(engine.commandResult(key), null);
  assert.equal(engine.writeFailed, true);
  assert.deepEqual(engine.projectContext, context);
  assert.deepEqual(engine.snapshotThreads(), snapshot);
  assert.deepEqual(p.calls, calls);
  assert.deepEqual(p.durable(), durable);
}

test('an aborted create rolls back the thread, event, attachment and receipt together', async (ctx) => {
  const p = project(ctx);
  const key = randomUUID();
  const command: Command = {
    kind: 'create',
    provider: 'demo',
    prompt: 'Read [File 1]',
    attachments: [{ marker: '[File 1]', name: 'notes.txt', data: Buffer.from('sample').toString('base64') }],
  };
  const before = p.durable();
  p.failOn('receipt');
  assert.throws(() => p.engine.command(key, command));
  p.repair();
  assert.equal(p.engine.revision, 0);
  assert.equal(p.engine.commandResult(key), null);
  assert.equal(p.engine.storage().attachmentCount, 0);
  assert.deepEqual(p.durable(), before);
  await assertHalted(p);
  await p.reopen();
  assert.deepEqual(p.engine.list, []);
  assert.equal(p.engine.commandResult(key), null);
  const id = p.engine.command(key, command);
  assert.equal(p.engine.command(key, command), id);
  assert.equal(p.engine.list.length, 1);
  assert.equal(p.engine.storage().attachmentCount, 1);
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, [command.prompt]);
});

test('a rejected send leaves the completed conversation and its original receipt intact', async (ctx) => {
  const p = project(ctx);
  const original = randomUUID();
  const id = p.engine.command(original, create('First task'));
  p.engine.tick();
  await settle();
  assert.equal(p.engine.list[0].status, 'idle');
  const before = p.durable();
  const revision = p.engine.revision;
  const key = randomUUID();
  const send: Command = { kind: 'send', mode: 'queue', id, prompt: 'Follow-up' };
  p.failOn('send');
  assert.throws(() => p.engine.command(key, send));
  p.repair();
  assert.equal(p.engine.commandResult(original), id);
  assert.equal(p.engine.commandResult(key), null);
  assert.equal(p.engine.revision, revision);
  assert.deepEqual(p.durable(), before);
  await assertHalted(p);
  await p.reopen();
  p.engine.tick();
  await settle();
  assert.deepEqual(p.durable(), before);
  assert.equal(p.engine.commandResult(original), id);
  assert.equal(p.engine.commandResult(key), null);
  assert.deepEqual(p.engine.list[0].queue, []);
  assert.deepEqual(
    p.engine.list[0].messages.map((m) => m.text),
    ['First task', 'Finished First task'],
  );
  assert.deepEqual(p.calls, ['First task']);
  assert.equal(p.engine.command(key, send), id);
  assert.equal(p.engine.command(key, send), id);
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, ['First task', 'Follow-up']);
});

test('a write failure aborts running work, fences late output and keeps other committed work', async (ctx) => {
  const p = project(ctx);
  const active = p.engine.command(randomUUID(), create('Hold until stopped'));
  p.engine.tick();
  const queued = p.engine.command(randomUUID(), create('Already queued'));
  assert.equal(p.signals[0].aborted, false);
  const before = p.durable();
  const key = randomUUID();
  p.failOn('receipt');
  assert.throws(() => p.engine.command(key, create('Uncommitted')));
  p.repair();
  assert.equal(p.signals[0].aborted, true);
  await settle();
  assert.equal(p.engine.liveCount, 0);
  assert.doesNotMatch(JSON.stringify(p.engine.snapshotThreads()), /Late output/);
  assert.deepEqual(p.durable(), before);
  await assertHalted(p);
  await p.reopen();
  assert.equal(p.engine.commandResult(key), null);
  assert.equal(p.engine.list.length, 2);
  assert.equal(p.engine.list.find((t) => t.id === active)?.status, 'interrupted');
  assert.equal(p.engine.list.find((t) => t.id === queued)?.status, 'queued');
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, ['Hold until stopped', 'Already queued']);
  assert.equal(p.engine.list.find((t) => t.id === queued)?.status, 'idle');
});

test('a failed dispatch never starts the provider and the saved queue survives restart', async (ctx) => {
  const p = project(ctx);
  const id = p.engine.command(randomUUID(), create('Pending'));
  const before = p.durable();
  p.failOn('dispatch');
  try {
    p.engine.tick();
  } catch (error) {
    // The engine can report the failure to its scheduler synchronously.
    if (!p.engine.writeFailed) throw error;
  }
  p.repair();
  assert.equal(p.engine.liveCount, 0);
  assert.deepEqual(p.calls, []);
  assert.deepEqual(p.durable(), before);
  await assertHalted(p);
  await p.reopen();
  assert.equal(p.engine.list[0].id, id);
  assert.equal(p.engine.list[0].status, 'queued');
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, ['Pending']);
  assert.equal(p.engine.list[0].status, 'idle');
});

test('a failed approval receipt denies the live request and expires the durable request on restart', async (ctx) => {
  const p = project(ctx);
  const id = p.engine.command(randomUUID(), create('Ask before editing'));
  p.engine.tick();
  const approval = p.engine.list[0].approval!.id;
  const before = p.durable();
  const key = randomUUID();
  const decide: Command = { kind: 'decide', id, approval, accept: true };
  p.failOn('receipt');
  assert.throws(() => p.engine.command(key, decide));
  p.repair();
  await settle();
  assert.equal(p.signals[0].aborted, true);
  assert.deepEqual(p.decisions, [false]);
  assert.equal(p.engine.liveCount, 0);
  assert.deepEqual(p.durable(), before);
  await assertHalted(p);
  await p.reopen();
  const thread = p.engine.list[0];
  assert.equal(thread.status, 'interrupted');
  assert.equal(thread.approval, undefined);
  assert.equal(thread.messages.filter((m) => m.text.startsWith('Expired approval request')).length, 1);
  assert.equal(p.engine.commandResult(key), null);
  assert.throws(() => p.engine.command(key, decide), /Decision expired/);
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, ['Ask before editing']);
  assert.deepEqual(p.decisions, [false]);
});

test('a lost completion recovers as interrupted and waits for an explicit retry', async (ctx) => {
  const p = project(ctx);
  const id = p.engine.command(randomUUID(), create('Finish once'));
  p.failOn('completed');
  p.engine.tick();
  await settle();
  p.repair();
  assert.equal(p.engine.writeFailed, true);
  assert.deepEqual(p.calls, ['Finish once']);
  assert.equal(p.engine.liveCount, 0);
  await assertHalted(p);
  await p.reopen();
  p.engine.tick();
  await settle();
  const thread = p.engine.list[0];
  assert.equal(thread.status, 'interrupted');
  assert.equal(thread.lastFailed?.prompt, 'Finish once');
  assert.ok(!thread.messages.some((m) => m.role === 'assistant'));
  assert.deepEqual(p.calls, ['Finish once']);
  p.engine.command(randomUUID(), { kind: 'retry', id });
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, ['Finish once', 'Finish once']);
  assert.equal(p.engine.list[0].status, 'idle');
});

test('a debounced stream failure interrupts the turn and rolls back only the unsaved suffix', async (ctx) => {
  const p = project(ctx, async ({ emit, onSteer, signal }) => {
    onSteer(async () => {});
    emit({ type: 'text', text: 'Saved prefix.' });
    // Session events persist immediately, before the pending stream flush.
    emit({ type: 'session', text: 'scripted-session' });
    emit({ type: 'text', text: ' Unsaved suffix.' });
    await once(signal, 'abort');
    emit({ type: 'text', text: ' Ignored after abort.' });
  });
  const key = randomUUID();
  const id = p.engine.command(key, create('Stream a reply'));
  p.failOn('stream');
  p.engine.tick();
  const before = p.durable();
  const revision = p.engine.revision;
  const live = p.engine.list[0];
  assert.equal(live.status, 'running');
  assert.equal(live.canSteer, true);
  assert.equal(live.messages.at(-1)?.text, 'Saved prefix. Unsaved suffix.');
  await once(p.signals[0], 'abort', { signal: AbortSignal.timeout(5000) });
  await settle();
  p.repair();
  assert.equal(p.engine.liveCount, 0);
  assert.equal(p.engine.commandResult(key), id);
  assert.equal(p.engine.revision, revision);
  assert.deepEqual(p.durable(), before);
  assert.deepEqual(
    p.engine.snapshotThreads(revision)[0].messages.map((m) => m.text),
    ['Stream a reply', 'Saved prefix.'],
  );
  await assertHalted(p);
  await p.reopen();
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, ['Stream a reply']);
  const restored = p.engine.list[0];
  assert.equal(restored.status, 'interrupted');
  assert.equal(restored.lastFailed?.prompt, 'Stream a reply');
  assert.deepEqual(
    restored.messages.filter((m) => m.role === 'assistant').map((m) => m.text),
    ['Saved prefix.'],
  );
});

test('a failed switch to Auto denies every pending decision and keeps Ask on retry', async (ctx) => {
  const answers: boolean[] = [];
  const eligible: number[] = [];
  const permissions: (string | undefined)[] = [];
  let lateApproval!: Parameters<Adapter>[0]['approve'];
  // Demo turns cannot switch permissions, so use the scripted adapter under the Codex provider ID.
  const p = project(ctx, async ({ approve, permission, emit, signal }) => {
    permissions.push(permission);
    if (permissions.length > 1) {
      emit({ type: 'text', text: 'Retried' });
      return;
    }
    lateApproval = approve;
    const requests = [true, false, true].map((canPromote, index) =>
      approve('Simulated change ' + index, undefined, () => {
        if (canPromote) eligible.push(index);
        return canPromote;
      }).then((answer) => {
        answers[index] = answer;
      }),
    );
    await Promise.race([Promise.all(requests), once(signal, 'abort')]);
  });
  const id = p.engine.command(randomUUID(), { kind: 'create', provider: 'codex', prompt: 'Review edits' });
  p.engine.tick();
  const pending = p.engine.list[0];
  const turn = pending.active!.id;
  const approval = pending.approval!.id;
  assert.equal(pending.status, 'approval');
  assert.equal(pending.active?.permission, 'ask');
  const before = p.durable();
  p.failOn('permissions');
  await assert.rejects(p.engine.setTurnPermission(id, turn, 'auto'));
  await settle();
  p.repair();
  assert.deepEqual(eligible, [0, 2]);
  assert.deepEqual(answers, [false, false, false]);
  assert.equal(p.signals[0].aborted, true);
  assert.equal(p.engine.liveCount, 0);
  assert.ok(lateApproval);
  assert.equal(await lateApproval('Late request', undefined, () => true), false);
  assert.deepEqual(p.durable(), before);
  assert.doesNotMatch(JSON.stringify(p.engine.snapshotThreads()), /Approved once/);
  await assertHalted(p);

  // Another window may have changed the machine default while this turn was interrupted.
  await p.reopen('auto');
  const recovered = p.engine.list[0];
  assert.equal(recovered.status, 'interrupted');
  assert.equal(recovered.approval, undefined);
  assert.equal(recovered.lastFailed?.requireAsk, true);
  assert.throws(() => p.engine.command(randomUUID(), { kind: 'decide', id, approval, accept: true }));
  p.engine.command(randomUUID(), { kind: 'retry', id });
  p.engine.tick();
  await settle();
  assert.deepEqual(permissions, ['ask', 'ask']);
  assert.deepEqual(answers, [false, false, false]);
  assert.equal(p.engine.list[0].status, 'idle');
});

test('a recovery write failure opens the readable project without starting other queued work', async (ctx) => {
  const p = project(ctx);
  const active = p.engine.command(randomUUID(), create('Ask before editing'));
  p.engine.tick();
  const queued = p.engine.command(randomUUID(), create('Start only after repair'));
  const before = p.durable();
  p.failOn('recovery');
  await p.reopen('auto', true);
  assert.deepEqual(p.decisions, [false]);
  assert.equal(p.engine.list.find((t) => t.id === active)?.status, 'interrupted');
  assert.equal(p.engine.list.find((t) => t.id === queued)?.status, 'queued');
  assert.deepEqual(p.durable(), before);
  await assertHalted(p);
  p.repair();
  await p.reopen('auto');
  const recovered = p.engine.list.find((t) => t.id === active)!;
  assert.equal(recovered.lastFailed?.requireAsk, true);
  assert.equal(recovered.messages.filter((m) => m.text.startsWith('Expired approval request')).length, 1);
  p.engine.tick();
  await settle();
  assert.deepEqual(p.calls, ['Ask before editing', 'Start only after repair']);
});

// A simulated overnight run for the M3 acceptance criteria. It drives the real
// Engine, Store and backup tool over a disposable project with a simulated
// clock and a scripted provider. No provider, network or UI is involved.
// docs/overnight.md lists what this covers and what still needs a live trial.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { command, type Command, type Provider, type Thread } from '../packages/contracts/src/index.ts';
import { createBackup, restoreBackup, verifyBackup } from '../packages/core/src/backup.ts';
import type { Adapter } from '../packages/core/src/demo.ts';
import { Conflict, Engine } from '../packages/core/src/engine.ts';
import { Store } from '../packages/core/src/store.ts';
import { ProviderError } from '../packages/providers/src/types.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// The night runs from 22:00 on 14 December 2026 to 07:30 the next morning, UTC.
function time(clock: string) {
  const [hours, minutes] = clock.split(':').map(Number);
  return Date.UTC(2026, 11, hours >= 12 ? 14 : 15, hours, minutes);
}
const EVENING = time('22:00');

// Three signed-in profiles. Two belong to the same provider, so a silent
// crossover between them would be possible if the engine ever attempted one.
const WORK = 'aaaaaaaa-0000-4000-8000-000000000001';
const PERSONAL = 'aaaaaaaa-0000-4000-8000-000000000002';
const CLAUDE = 'aaaaaaaa-0000-4000-8000-000000000003';
const accounts = new Map<string, { provider: Provider; name: string }>([
  [WORK, { provider: 'codex', name: 'work' }],
  [PERSONAL, { provider: 'codex', name: 'personal' }],
  [CLAUDE, { provider: 'claude', name: 'claude' }],
]);

const WRITER = 'Waiting for the shared project writer';
const EXPIRED = 'Expired approval request';
const INTERRUPTED = 'Service interrupted.';

type Step = { edit: string } | { hold: string } | { say: string };
// What the scripted provider does for each task. An edit asks for approval,
// then appends one line to EDITS.log in the project.
const scripts: Record<string, Step[]> = {
  'hourly-check': [{ say: 'No changes since the last check.' }],
  docs: [{ edit: 'docs-1' }, { hold: 'docs-long' }, { say: 'Docs updated.' }],
  'docs-notes': [{ say: 'Notes added.' }],
  refactor: [{ edit: 'refactor-1' }, { say: 'Refactor complete.' }],
  'refactor-notes': [{ say: 'Summary written.' }],
  migrate: [{ edit: 'migrate-1' }, { say: 'Migration complete.' }],
  cleanup: [{ edit: 'cleanup-1' }, { say: 'Cleanup complete.' }],
};

type Call = {
  task: string;
  minute: number;
  provider: Provider;
  account: string;
  session: string | null;
  continuation: boolean;
  charged: boolean;
};

async function until(ok: () => boolean, waitingFor: string) {
  for (let i = 0; i < 1000; i++) {
    if (ok()) return;
    await sleep(2);
  }
  assert.fail('Timed out waiting for ' + waitingFor);
}
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

async function night(ctx: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-overnight-'));
  const project = join(root, 'project');
  const db = join(root, 'state', 'project.sqlite');
  for (const folder of ['project', 'state', 'backups', 'restored']) mkdirSync(join(root, folder));

  let now = EVENING;
  const goto = (clock: string) => {
    assert.ok(time(clock) >= now, 'the simulated clock only moves forward');
    now = time(clock);
  };

  // Everything below models the world outside Hive, so it outlives each Engine:
  // provider sessions, account limits and the files in the project.
  const calls: Call[] = [];
  const violations: string[] = [];
  const sessions = new Map<string, { account: string; done: Set<string> }>();
  const exhausted = new Map([
    [CLAUDE, time('03:00')],
    [PERSONAL, time('01:00')],
  ]);
  const open = new Set<string>();
  const waiting = new Map<string, (() => void)[]>();
  const release = (gate: string) => {
    open.add(gate);
    for (const resume of waiting.get(gate) ?? []) resume();
  };
  const ledger = join(project, 'EDITS.log');
  const edits = () => (existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n').filter(Boolean) : []);
  const callsFor = (task: string) => calls.filter((call) => call.task === task);

  const run: Adapter = async (input) => {
    const task = Array.from(input.prompt.matchAll(/task=([a-z0-9-]+)/g)).at(-1)?.[1] ?? '';
    const steps = scripts[task];
    if (!steps) throw new Error('Unscripted task');
    const account = input.accountId ?? '';
    const call: Call = {
      task,
      minute: (now - EVENING) / MINUTE,
      provider: input.provider,
      account: accounts.get(account)?.name ?? 'none',
      session: input.sessionId ?? null,
      continuation: input.prompt.includes('Hive paused this unfinished turn for a desktop update.'),
      charged: false,
    };
    calls.push(call);
    if (accounts.get(account)?.provider !== input.provider)
      violations.push(task + ' ran on an account of another provider');
    if (input.cwd !== project) violations.push(task + ' ran outside the project');

    let session = input.sessionId ? sessions.get(input.sessionId) : undefined;
    if (input.sessionId && !session) violations.push(task + ' resumed an unknown session');
    if (session && session.account !== account) violations.push(task + ' reused a session across accounts');

    // An exhausted account rejects the turn before any session or tokens exist.
    const reset = exhausted.get(account);
    if (reset && now < reset) {
      input.emit({
        type: 'usage',
        windows: [{ label: '5h', usedPercent: 100, resetsAt: reset, status: 'rejected' }],
      });
      throw new ProviderError('quota', 'Usage limit reached', input.provider as 'codex' | 'claude');
    }
    call.charged = true;
    if (!session || session.account !== account) {
      const id = 'session-' + (sessions.size + 1);
      session = { account, done: new Set() };
      sessions.set(id, session);
      input.emit({ type: 'session', text: id });
    }
    input.emit({ type: 'usage', input: 1200, output: 80 });

    for (const [index, step] of steps.entries()) {
      if ('edit' in step) {
        // A resumed session knows what it already did, as a real provider session does.
        if (session.done.has(task + '#' + index)) continue;
        if (!(await input.approve('Allow edit ' + step.edit + '?'))) {
          input.emit({ type: 'text', text: 'Edit declined.' });
          return;
        }
        input.signal.throwIfAborted();
        appendFileSync(ledger, step.edit + '\n');
        session.done.add(task + '#' + index);
        input.emit({ type: 'status', text: 'Edited ' + step.edit });
      } else if ('hold' in step) {
        if (open.has(step.hold)) continue;
        await new Promise<void>((resolve, reject) => {
          waiting.set(step.hold, [...(waiting.get(step.hold) ?? []), resolve]);
          input.signal.addEventListener('abort', () => reject(new ProviderError('cancelled', 'Stopped')), {
            once: true,
          });
        });
      } else input.emit({ type: 'text', text: step.say });
    }
  };

  let ids = 0;
  const start = (file: string) =>
    new Engine({
      db: file,
      cwd: project,
      run,
      available: ['codex', 'claude'],
      connected: (provider, id) => !!id && accounts.get(id)?.provider === provider,
      blocked: () => null,
      now: () => now,
      autoTitles: () => false,
      permission: () => 'ask',
      uid: () => '00000000-0000-4000-8000-' + (++ids).toString(16).padStart(12, '0'),
    });
  let engine = start(db);
  ctx.after(async () => {
    release('docs-long');
    await engine.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  });

  // Commands pass through the same schema the server applies to a request.
  let receipts = 0;
  const cmd = (c: Command, key: string = randomUUID()) => {
    const result = engine.command(key, command.parse(c));
    receipts++;
    return result;
  };
  const thread = (id: string) => {
    const found = engine.list.find((t) => t.id === id);
    assert.ok(found, 'thread exists');
    return found;
  };
  const tick = async (ok: () => boolean, waitingFor: string) => {
    engine.tick();
    await until(ok, waitingFor);
  };
  // Nobody is at the keyboard. Tick every ten simulated minutes and require
  // that the provider is never contacted.
  const unattended = async (to: string) => {
    const before = calls.length;
    while (now < time(to)) {
      now = Math.min(now + 10 * MINUTE, time(to));
      engine.tick();
      await turn();
    }
    assert.equal(calls.length, before, 'no provider call while unattended until ' + to);
  };
  const system = (id: string, prefix: string) =>
    thread(id).messages.filter((m) => m.role === 'system' && m.text.startsWith(prefix));
  const pendingWork = () =>
    Object.fromEntries(
      engine.list.map((t) => [
        t.id,
        {
          queue: t.queue.map((work) => [work.id, work.prompt, work.at]),
          wakeAt: t.wakeAt ?? null,
          schedule: t.schedule ?? null,
        },
      ]),
    );

  // ── 22:00 The evening's work is handed over ─────────────────────────────
  engine.saveProjectContext({ enabled: true, notes: 'Use pnpm. Keep tests small.', version: 0 });
  const hourly = cmd({
    kind: 'create',
    provider: 'codex',
    accountId: WORK,
    prompt: 'task=hourly-check',
    at: time('22:30'),
    interval: 'hourly',
  });
  const cleanup = cmd({
    kind: 'create',
    provider: 'codex',
    accountId: WORK,
    prompt: 'task=cleanup',
    at: time('02:00'),
  });

  // Quota exhaustion with a reported reset. The work stays queued on its thread.
  const refactorKey = randomUUID();
  const refactorCreate: Command = {
    kind: 'create',
    provider: 'claude',
    accountId: CLAUDE,
    prompt: 'task=refactor',
  };
  const refactor = cmd(refactorCreate, refactorKey);
  await tick(() => thread(refactor).status === 'blocked', 'the refactor to pause on quota');
  assert.deepEqual(
    thread(refactor).queue.map((work) => work.prompt),
    ['task=refactor'],
  );
  assert.equal(thread(refactor).lastFailed, undefined);
  assert.ok(thread(refactor).messages.some((m) => m.role === 'system' && m.text === 'Usage limit reached'));
  const [window] = engine.usage.find((usage) => usage.accountId === CLAUDE)!.windows;
  assert.equal(window.status, 'rejected');
  assert.equal(window.resetsAt, time('03:00'));

  goto('22:01');
  const migrate = cmd({ kind: 'create', provider: 'codex', accountId: PERSONAL, prompt: 'task=migrate' });
  await tick(() => thread(migrate).status === 'blocked', 'the migration to pause on quota');
  assert.equal(thread(migrate).queue.length, 1);

  // A follow-up joins the paused queue, then the user picks a wake time.
  goto('22:02');
  const notesKey = randomUUID();
  const notes: Command = { kind: 'send', id: refactor, mode: 'queue', prompt: 'task=refactor-notes' };
  cmd(notes, notesKey);
  assert.equal(thread(refactor).status, 'blocked');
  cmd({ kind: 'sleep', id: refactor, at: time('03:05') });
  assert.equal(thread(refactor).status, 'sleeping');
  assert.deepEqual(edits(), []);

  goto('22:30');
  await tick(
    () => callsFor('hourly-check').length === 1 && thread(hourly).status === 'idle',
    'the first hourly check',
  );
  assert.equal(thread(hourly).schedule?.at, time('23:30'));

  // A long turn is approved once, edits once and keeps working past bedtime.
  goto('22:40');
  const docs = cmd({ kind: 'create', provider: 'codex', accountId: WORK, prompt: 'task=docs' });
  await tick(() => thread(docs).status === 'approval', 'the docs approval');
  assert.equal(thread(docs).approval?.text, 'Allow edit docs-1?');
  const decideKey = randomUUID();
  const docsDecision: Command = {
    kind: 'decide',
    id: docs,
    approval: thread(docs).approval!.id,
    accept: true,
  };
  cmd(docsDecision, decideKey);
  await until(() => edits().length === 1 && thread(docs).status === 'running', 'the docs edit');
  goto('22:41');
  cmd({ kind: 'send', id: docs, mode: 'queue', prompt: 'task=docs-notes' });
  const docsSession = thread(docs).session;
  assert.ok(docsSession);

  // ── 22:41 to 00:45 Unattended ───────────────────────────────────────────
  // The running turn holds the shared project. Two hourly occurrences come due
  // behind it and are held as one queued run, not two.
  await unattended('23:30');
  assert.equal(thread(hourly).status, 'queued');
  assert.equal(thread(hourly).reason, WRITER);
  assert.equal(thread(hourly).queue.length, 1);
  await unattended('00:40');
  assert.equal(thread(hourly).queue.length, 1);
  assert.equal(thread(hourly).schedule?.at, time('00:30'));
  assert.equal(callsFor('hourly-check').length, 1);

  // ── 00:45 A desktop update restarts the service mid-turn ────────────────
  goto('00:45');
  const callsBeforeUpdate = calls.length;
  engine.setDraining(true);
  assert.equal(engine.readyToRestart, true);
  engine.tick();
  await turn();
  assert.equal(calls.length, callsBeforeUpdate, 'draining dispatches nothing');
  await engine.closeForUpdate();
  engine = start(db);
  assert.equal(thread(docs).status, 'queued');
  assert.equal(thread(docs).session, docsSession);
  assert.deepEqual(
    thread(docs).queue.map((work) => work.prompt),
    ['task=docs', 'task=docs-notes'],
  );
  assert.deepEqual(thread(docs).queue[0].continuation, {
    from: thread(docs).queue[0].continuation!.from,
    startedAt: time('22:40'),
    permission: 'ask',
    pendingApproval: false,
    provider: 'codex',
    accountId: WORK,
  });
  assert.equal(system(docs, INTERRUPTED).length, 0, 'an update is not reported as a crash');
  assert.equal(thread(hourly).queue.length, 1);
  assert.equal(thread(refactor).status, 'sleeping');
  assert.equal(thread(migrate).status, 'blocked');

  // The paused turn resumes first, in its own session, and does not edit again.
  goto('00:46');
  release('docs-long');
  await tick(() => callsFor('docs').length === 2 && !thread(docs).active, 'the docs turn to resume');
  assert.equal(callsFor('docs')[1].continuation, true);
  assert.equal(callsFor('docs')[1].session, docsSession);
  assert.deepEqual(edits(), ['docs-1']);
  await tick(
    () => callsFor('docs-notes').length === 1 && thread(docs).status === 'idle',
    'the docs follow-up',
  );
  // The 23:30 occurrence runs late, then the 00:30 one. Each runs once.
  await tick(
    () => callsFor('hourly-check').length === 2 && thread(hourly).status === 'idle',
    'the held hourly check',
  );
  await tick(
    () => callsFor('hourly-check').length === 3 && thread(hourly).status === 'idle',
    'the 00:30 hourly check',
  );
  assert.equal(thread(hourly).schedule?.at, time('01:30'));

  // The personal account's limit resets at 01:00. Nothing retries on its own.
  await unattended('01:20');
  assert.equal(thread(migrate).status, 'blocked');
  assert.equal(callsFor('migrate').length, 1);

  goto('01:30');
  await tick(
    () => callsFor('hourly-check').length === 4 && thread(hourly).status === 'idle',
    'the 01:30 hourly check',
  );
  assert.equal(thread(hourly).schedule?.at, time('02:30'));
  await unattended('01:50');

  // ── 02:00 A one-off scheduled task asks for approval. Nobody answers ────
  goto('02:00');
  await tick(() => thread(cleanup).status === 'approval', 'the cleanup approval');
  assert.equal(thread(cleanup).schedule, undefined);
  const staleApproval = thread(cleanup).approval!.id;
  await unattended('02:20');

  // ── 02:20 Power loss. The host stays off until 07:00 ────────────────────
  const beforeLoss = pendingWork();
  const revisionBeforeLoss = engine.revision;
  await engine.close();
  const disk = new Store(db);
  const persisted = disk.read().sort((a, b) => a.id.localeCompare(b.id));
  disk.close();
  const lost = persisted.find((t) => t.id === cleanup)!;
  assert.equal(lost.status, 'approval');
  assert.equal(lost.approval?.id, staleApproval);
  assert.equal(lost.active?.prompt, 'task=cleanup');

  // ── 07:00 Back up the stopped project, restore to a new file, start there ─
  goto('07:00');
  const backup = join(root, 'backups', 'night.hive');
  const taken = createBackup(db, backup);
  assert.deepEqual(verifyBackup(backup), taken);
  assert.equal(taken.threads, 5);
  assert.equal(taken.receipts, receipts);
  assert.ok(taken.events > 0);
  const restored = join(root, 'restored', 'project.sqlite');
  assert.deepEqual(restoreBackup(backup, restored), { ...taken, file: restored });
  const copy = new Store(restored);
  assert.deepEqual(
    copy.read().sort((a, b) => a.id.localeCompare(b.id)),
    persisted,
  );
  copy.close();
  engine = start(restored);

  // Recovery alone starts nothing. Queues, the wake time and schedules are intact.
  assert.ok(engine.revision > revisionBeforeLoss);
  assert.deepEqual(pendingWork(), beforeLoss);
  assert.deepEqual(engine.projectContext, {
    enabled: true,
    notes: 'Use pnpm. Keep tests small.',
    version: 1,
  });
  assert.equal(thread(cleanup).status, 'interrupted');
  assert.equal(thread(cleanup).approval, undefined);
  assert.equal(thread(cleanup).active, undefined);
  assert.equal(thread(cleanup).lastFailed?.prompt, 'task=cleanup');
  assert.equal(system(cleanup, EXPIRED).length, 1);
  assert.match(system(cleanup, EXPIRED)[0].text, /Allow edit cleanup-1\?/);
  assert.match(system(cleanup, EXPIRED)[0].text, /neither approved nor denied/);
  assert.equal(system(cleanup, INTERRUPTED).length, 1);
  assert.equal(thread(docs).status, 'idle');
  assert.equal(thread(hourly).status, 'idle');
  assert.equal(thread(refactor).status, 'sleeping');
  assert.equal(thread(migrate).status, 'blocked');

  // Requests accepted before the loss replay to their recorded result and
  // change nothing. A key cannot be reused for a different request.
  const callsAtRestore = calls.length;
  assert.equal(engine.command(refactorKey, command.parse(refactorCreate)), refactor);
  assert.equal(engine.command(notesKey, command.parse(notes)), refactor);
  assert.equal(engine.command(decideKey, command.parse(docsDecision)), docs);
  assert.throws(
    () => engine.command(refactorKey, command.parse({ ...refactorCreate, prompt: 'task=docs' })),
    (error: unknown) => error instanceof Conflict && /Request ID already used/.test(error.message),
  );
  assert.throws(
    () => cmd({ kind: 'decide', id: cleanup, approval: staleApproval, accept: true }),
    /Decision expired/,
  );
  await turn();
  assert.equal(engine.list.length, 5);
  assert.deepEqual(pendingWork(), beforeLoss);
  assert.deepEqual(edits(), ['docs-1']);
  assert.equal(calls.length, callsAtRestore);

  // The first tick wakes the thread whose chosen time passed and queues one
  // run for the five hourly occurrences missed between 02:30 and 06:30.
  await tick(() => thread(refactor).status === 'approval', 'the refactor to wake and ask');
  assert.equal(thread(refactor).wakeAt, undefined);
  assert.equal(thread(hourly).queue.length, 1);
  assert.equal(thread(hourly).schedule?.at, time('07:30'));
  assert.equal(thread(hourly).reason, WRITER);
  assert.equal(thread(cleanup).status, 'interrupted');
  assert.equal(thread(migrate).status, 'blocked');
  cmd({ kind: 'decide', id: refactor, approval: thread(refactor).approval!.id, accept: true });
  await until(() => edits().length === 2 && !thread(refactor).active, 'the refactor edit');
  await tick(
    () => callsFor('refactor-notes').length === 1 && thread(refactor).status === 'idle',
    'the restored follow-up',
  );
  await tick(
    () => callsFor('hourly-check').length === 5 && thread(hourly).status === 'idle',
    'the catch-up hourly check',
  );
  await unattended('07:05');
  assert.equal(callsFor('hourly-check').length, 5, 'missed occurrences run once, not five times');

  // The interrupted turn stays put until someone retries it. The retry asks again.
  assert.equal(thread(cleanup).status, 'interrupted');
  assert.equal(callsFor('cleanup').length, 1);
  cmd({ kind: 'retry', id: cleanup });
  await tick(() => thread(cleanup).status === 'approval', 'the retried cleanup approval');
  assert.notEqual(thread(cleanup).approval!.id, staleApproval);
  assert.deepEqual(edits(), ['docs-1', 'refactor-1']);
  cmd({ kind: 'decide', id: cleanup, approval: thread(cleanup).approval!.id, accept: true });
  await until(() => thread(cleanup).status === 'idle', 'the cleanup to finish');

  // The migration never moved to the work account by itself, though that
  // account had capacity all night. The user moves it, then resumes it.
  goto('07:10');
  assert.equal(thread(migrate).status, 'blocked');
  assert.equal(thread(migrate).accountId, PERSONAL);
  assert.equal(callsFor('migrate').length, 1);
  cmd({ kind: 'configure', id: migrate, accountId: WORK });
  assert.equal(thread(migrate).session, undefined);
  await unattended('07:11');
  assert.equal(thread(migrate).status, 'blocked', 'choosing an account does not start the work');
  cmd({ kind: 'resume', id: migrate });
  await tick(() => thread(migrate).status === 'approval', 'the migration approval');
  cmd({ kind: 'decide', id: migrate, approval: thread(migrate).approval!.id, accept: true });
  await until(() => thread(migrate).status === 'idle', 'the migration to finish');

  goto('07:30');
  await tick(
    () => callsFor('hourly-check').length === 6 && thread(hourly).status === 'idle',
    'the 07:30 hourly check',
  );
  assert.equal(thread(hourly).schedule?.at, time('08:30'));
  assert.equal((thread(hourly).schedule!.at - time('22:30')) % HOUR, 0);

  // ── Morning audit ───────────────────────────────────────────────────────
  assert.deepEqual(edits(), ['docs-1', 'refactor-1', 'cleanup-1', 'migrate-1'], 'every edit happened once');
  assert.deepEqual(violations, []);
  const route = (task: string) => callsFor(task).map((call) => call.account + (call.session ? '+' : ''));
  assert.deepEqual(route('hourly-check'), ['work', 'work+', 'work+', 'work+', 'work+', 'work+']);
  assert.deepEqual(route('docs'), ['work', 'work+']);
  assert.deepEqual(route('docs-notes'), ['work+']);
  assert.deepEqual(route('refactor'), ['claude', 'claude']);
  assert.deepEqual(route('refactor-notes'), ['claude+']);
  assert.deepEqual(route('cleanup'), ['work', 'work+']);
  // The move to the work account started a new session there.
  assert.deepEqual(route('migrate'), ['personal', 'work']);
  for (const t of engine.list) {
    assert.equal(t.status, 'idle');
    assert.equal(t.queue.length, 0);
    assert.equal(t.active, undefined);
    assert.equal(t.approval, undefined);
  }
  // Measured turns match the attempts that got past the limit, per account.
  for (const [id, { name }] of accounts) {
    const usage = engine.usage.find((record) => record.accountId === id);
    assert.equal(
      (usage?.days ?? []).reduce((sum, day) => sum + day.turns, 0),
      calls.filter((call) => call.account === name && call.charged).length,
      name + ' usage',
    );
  }

  return {
    calls,
    edits: edits(),
    threads: engine.list.map((t: Thread) => ({
      id: t.id,
      title: t.title,
      provider: t.provider,
      accountId: t.accountId,
      session: t.session,
      schedule: t.schedule,
      messages: t.messages.map((m) => [m.id, m.role, (m.at - EVENING) / MINUTE, m.text]),
    })),
  };
}

test('a simulated night of quota pauses, an update, a power loss and a restore repeats exactly', async (ctx) => {
  const first = await night(ctx);
  const second = await night(ctx);
  assert.deepEqual(second, first);
});

test('project notes reach the first turn that starts after a quota rejection', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-overnight-notes-'));
  const prompts: string[] = [];
  let limited = true;
  const engine = new Engine({
    db: join(dir, 'project.sqlite'),
    cwd: dir,
    available: ['codex'],
    connected: () => true,
    blocked: () => null,
    now: () => EVENING,
    autoTitles: () => false,
    run: async ({ prompt }) => {
      prompts.push(prompt);
      if (limited) throw new ProviderError('quota', 'Usage limit reached', 'codex');
    },
  });
  ctx.after(async () => {
    await engine.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  engine.saveProjectContext({ enabled: true, notes: 'Use pnpm.', version: 0 });
  const id = engine.command(
    randomUUID(),
    command.parse({ kind: 'create', provider: 'codex', accountId: WORK, prompt: 'task=notes' }),
  );
  const status = () => engine.list.find((t) => t.id === id)!.status;
  engine.tick();
  await until(() => status() === 'blocked', 'the quota pause');
  assert.match(prompts[0], /Use pnpm\./);
  limited = false;
  engine.command(randomUUID(), command.parse({ kind: 'resume', id }));
  engine.tick();
  await until(() => prompts.length === 2 && status() === 'idle', 'the resumed turn');
  assert.match(prompts[1], /Use pnpm\./, 'the provider never saw the notes on the rejected attempt');
});

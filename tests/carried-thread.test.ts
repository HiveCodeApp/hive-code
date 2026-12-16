import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { accountMark, makeCopy } from '../apps/server/src/library-copies.ts';
import type { Command, Provider, Thread } from '../packages/contracts/src/index.ts';
import { threadCopy } from '../packages/contracts/src/library.ts';
import {
  arrivingThreads,
  carriedAccounts,
  carryBlocker,
  movedHistory,
} from '../packages/core/src/carried-thread.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { until } from './library-fixture.ts';

type Run = Parameters<ConstructorParameters<typeof Engine>[0]['run']>[0] & { finish: () => void };
const mail = 'owner@example.test';

function machine(ctx: TestContext, accounts: Record<string, 'claude' | 'codex'>, drain?: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-carried-'));
  const runs: Run[] = [];
  const machine = { busy: false };
  const engine = new Engine({
    cwd,
    db: join(cwd, 'test.sqlite'),
    available: ['codex', 'claude'],
    autoTitles: () => false,
    parallelShared: () => true,
    drainage: () => (drain ? { order: { codex: drain } } : null),
    blocked: () => (machine.busy ? 'Busy' : null),
    connected: (provider, id) => !!id && accounts[id] === provider,
    run: (input) =>
      new Promise<void>((finish) => {
        runs.push(Object.assign(input, { finish }));
        input.signal.addEventListener('abort', () => finish(), { once: true });
      }),
  });
  const timer = setInterval(() => engine.tick(), 10);
  ctx.after(async () => {
    clearInterval(timer);
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const mark = (id: string) => accounts[id] && accountMark({ provider: accounts[id], email: mail });
  return {
    engine,
    cwd,
    machine,
    runs,
    command: (command: Command) => engine.command(randomUUID(), command),
    thread: (id: string) => engine.list.find((t) => t.id === id)!,
    copy(lead: string) {
      const family: Thread[] = [engine.list.find((t) => t.id === lead)!];
      for (const t of family) for (const id of t.children) family.push(engine.list.find((c) => c.id === id)!);
      const copy = makeCopy(family, {
        host: randomUUID(),
        epoch: 0,
        at: Date.now(),
        project: { id: 'scratch', name: 'Scratch' },
        open: true,
        paths: [cwd],
        account: mark,
      });
      // As it arrives over the network.
      return threadCopy.parse(JSON.parse(JSON.stringify(copy))).family;
    },
    accountId: (provider: Provider, wanted: string | undefined) =>
      Object.keys(accounts).find((id) => accounts[id] === provider && mark(id) === wanted),
  };
}
const note = () => ({ id: randomUUID(), at: Date.now(), role: 'system' as const, text: 'Moved.' });

test('a late transfer cannot write during an update and a failed insert halts just its project', (t) => {
  const a = randomUUID();
  const { engine, machine: load, command, thread, cwd } = machine(t, { [a]: 'codex' });
  load.busy = true;
  const id = command({ kind: 'create', provider: 'codex', accountId: a, prompt: 'Read this file' });
  const file = { id: randomUUID(), type: 'text/plain', data: Buffer.from('contents') };
  const ref = {
    id: file.id,
    type: file.type,
    name: 'readme.txt',
    size: file.data.length,
    marker: '[File 1]',
  };
  const arrived = structuredClone(thread(id));
  arrived.queue[0].attachments = [ref];
  engine.receive([arrived], []);
  engine.setDraining(true);
  assert.equal(engine.supply(id, file), false);
  assert.equal(engine.storage().attachmentCount, 0);
  engine.setDraining(false);
  assert.throws(() => engine.supply(id, { ...file, type: 'image/jpeg' }), /Attachment differs/);
  assert.equal(engine.writeFailed, false);
  const db = new DatabaseSync(join(cwd, 'test.sqlite'));
  try {
    db.exec(
      "CREATE TRIGGER failed_insert BEFORE INSERT ON attachments BEGIN SELECT RAISE(ABORT, 'storage full'); END",
    );
    assert.throws(() => engine.supply(id, file), /could not save/);
    assert.equal(engine.writeFailed, true);
    assert.equal(engine.storageFailureSignal.aborted, true);
    assert.equal(engine.storage().attachmentCount, 0);
    assert.equal(thread(id).queue[0].attachments?.[0].id, file.id);
  } finally {
    db.close();
  }
});

test('a move leaves held queues, sleeping chats and a waiting team under owner control', (t) => {
  const a = randomUUID();
  const old = machine(t, { [a]: 'codex' });
  old.machine.busy = true;
  const id = old.command({ kind: 'create', provider: 'codex', accountId: a, prompt: 'Follow-up' });
  const [copy] = old.copy(id);
  const receive = (extra: Partial<typeof copy>) =>
    arrivingThreads([{ ...copy, ...extra }], {
      accountId: () => a,
      note: note(),
      isolated: false,
      scratch: false,
    })[0];
  for (const status of ['stopped', 'sleeping', 'blocked', 'failed', 'interrupted'] as const) {
    const moved = receive({ status, reason: 'Awaiting review' });
    assert.equal(moved.status, status);
    assert.equal(moved.reason, 'Awaiting review');
    assert.equal(moved.queue[0].prompt, 'Follow-up');
    assert.equal(moved.queue[0].requireAsk, true);
  }
  const waiting = receive({ state: 'waiting', status: 'stopped' });
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.continueAsk, true);
  assert.equal(waiting.queue.length, 1);
  const timed = receive({ status: 'sleeping', wakeAt: 1234 });
  assert.equal(timed.wakeAt, 1234);
  old.thread(id).queue[0].drainOrder = [a, randomUUID()];
  assert.match(old.engine.carryBlocker(id)!, /subscription/);
  const held = old.copy(id);
  assert.equal('drainOrder' in held[0].queue[0], false);
  assert.match(carryBlocker(held)!, /subscription/);
  delete old.thread(id).queue[0].drainOrder;
  old.thread(id).queue[0].quotaRetry = { provider: 'codex', accountId: a };
  assert.match(carryBlocker(old.copy(id))!, /subscription/);
});

test('the receiver cannot add its own project notes or forward history after opt-out', async (t) => {
  const a = randomUUID(),
    b = randomUUID();
  const old = machine(t, { [a]: 'codex' });
  const next = machine(t, { [b]: 'codex' });
  const id = old.command({
    kind: 'create',
    provider: 'codex',
    accountId: a,
    prompt: 'Original project details',
  });
  (await until(() => old.runs[0])).finish();
  await until(() => old.thread(id).status === 'idle');
  old.machine.busy = true;
  old.command({ kind: 'send', id, prompt: 'Check the result', mode: 'queue' });
  const settings = next.engine.projectContext;
  next.engine.saveProjectContext({ ...settings, notes: 'Private destination notes', enabled: false });
  const received = arrivingThreads(old.copy(id), {
    accountId: next.accountId,
    note: note(),
    isolated: false,
    scratch: false,
  });
  assert.equal(received[0].contextPending, undefined);
  next.engine.receive(received, []);
  const run = await until(() => next.runs[0]);
  assert.equal(run.permission, 'ask');
  assert.match(run.prompt, /Check the result/);
  assert.doesNotMatch(run.prompt, /Original project details|Private destination notes/);
  run.finish();
});

test('an unfinished turn starts a new session with the same account, the conversation and Ask', async (t) => {
  const [a, b] = [randomUUID(), randomUUID()];
  const old = machine(t, { [a]: 'codex' });
  const next = machine(t, { [b]: 'codex', [randomUUID()]: 'claude' });
  const id = old.command({ kind: 'create', provider: 'codex', accountId: a, prompt: 'Build the shed' });
  const first = await until(() => old.runs[0]);
  first.emit({ type: 'session', text: 'old-session' });
  first.emit({ type: 'text', text: 'The floor is done.' });
  first.finish();
  await until(() => old.thread(id).status === 'idle');
  old.command({ kind: 'send', id, prompt: 'Now the roof', mode: 'queue' });
  const second = await until(() => old.runs[1]);
  second.emit({ type: 'text', text: 'Cutting beams.' });
  const answer = second.approve('Delete old beams?');
  await until(() => old.thread(id).status === 'approval');
  old.command({ kind: 'send', id, prompt: 'Paint it red', mode: 'queue' });

  // While it still runs, the copy has all that a takeover needs.
  const live = old.copy(id)[0];
  assert.equal(live.status, 'stopped');
  assert.equal(live.turn?.prompt, 'Now the roof');
  assert.equal(live.turn?.begun?.decision, true);

  await old.engine.hold(id);
  assert.equal(await answer, false);
  assert.throws(() => old.command({ kind: 'rename', id, title: 'x' }), /moving to another computer/);
  const held = old.copy(id);
  assert.ok(!JSON.stringify(held).includes('old-session'));
  assert.ok(!JSON.stringify(held).includes(a));
  assert.ok(!JSON.stringify(held).includes(mail));
  for (const family of [held, [live]]) {
    assert.equal(carryBlocker(family), null);
    const threads = arrivingThreads(structuredClone(family), {
      accountId: next.accountId,
      note: note(),
      isolated: false,
      scratch: false,
    });
    assert.deepEqual(
      threads[0].queue.map((w) => w.prompt),
      ['Now the roof', 'Paint it red'],
    );
    assert.equal(threads[0].accountId, b);
    assert.equal(threads[0].status, 'queued');
    assert.ok(!threads[0].messages.some((m) => /when this copy was made/.test(m.text)));
  }
  next.engine.receive(
    arrivingThreads(held, { accountId: next.accountId, note: note(), isolated: false, scratch: false }),
    [],
  );
  const run = await until(() => next.runs[0]);
  assert.equal(run.accountId, b);
  assert.equal(run.permission, 'ask');
  assert.equal(run.sessionId, undefined);
  assert.match(run.prompt, /moved here from another computer/);
  assert.match(run.prompt, /The floor is done\./);
  assert.match(run.prompt, /A decision was pending when the move started/);
  assert.match(run.prompt, /The original task follows\.\nNow the roof/);
  run.emit({ type: 'session', text: 'new-session' });
  run.finish();
  const last = await until(() => next.runs[1]);
  assert.ok(last.prompt.includes('Paint it red') && !last.prompt.includes('The floor is done.'));

  // The old computer goes on by itself when the move is given up.
  old.engine.letGo(id);
  const again = await until(() => old.runs[2]);
  assert.equal(again.sessionId, 'old-session');
});

test('a Swarm moves in the middle of its round and its lead gets every report', async (t) => {
  const [a, b] = [randomUUID(), randomUUID()];
  const old = machine(t, { [a]: 'codex' });
  const next = machine(t, { [b]: 'codex' });
  const id = old.command({
    kind: 'create',
    provider: 'codex',
    accountId: a,
    prompt: 'Rewrite the tokenizer',
    chatMode: 'swarm',
    reviewers: [
      { provider: 'codex', accountId: a, focus: 'Parser' },
      { provider: 'codex', accountId: a, focus: 'Tests', after: 1 },
      { provider: 'codex', accountId: a, focus: 'Docs' },
    ],
  });
  await until(() => old.runs.length === 2);
  const docs = old.runs.find((r) => r.prompt.includes('Your assignment: "Docs"'))!;
  docs.emit({ type: 'text', text: 'Docs are written.' });
  docs.finish();
  await until(() => old.engine.list.some((x) => x.reviewResult));
  await old.engine.hold(id);
  const family = old.copy(id);
  assert.equal(family.length, 4);
  assert.deepEqual(carriedAccounts(family).length, 1);
  next.engine.receive(
    arrivingThreads(family, { accountId: next.accountId, note: note(), isolated: false, scratch: false }),
    [],
  );
  assert.equal(next.thread(id).status, 'waiting');
  const parser = await until(() => next.runs[0]);
  assert.match(parser.prompt, /Your assignment: "Parser"/);
  parser.emit({ type: 'text', text: 'Parser is rewritten.' });
  parser.finish();
  const tests = await until(() => next.runs[1]);
  assert.match(tests.prompt, /Parser is rewritten\./);
  tests.emit({ type: 'text', text: 'Tests pass.' });
  tests.finish();
  const lead = await until(() => next.runs[2]);
  for (const report of ['Docs are written.', 'Parser is rewritten.', 'Tests pass.'])
    assert.ok(lead.prompt.includes(report), report);
  lead.finish();
  await until(() => next.thread(id).status === 'idle');
});

test('what one account said never reaches another one, and grants stay home', () => {
  const thread = (messages: [string, string][], extra: Partial<Thread> = {}) =>
    ({
      id: randomUUID(),
      provider: 'codex',
      title: '',
      children: [],
      queue: [],
      status: 'idle',
      created: 0,
      updated: 0,
      messages: messages.map(([role, text]) => ({ id: randomUUID(), at: 0, role, text })),
      scratchHistory: { provider: 'codex', count: messages.length, computer: true },
      ...extra,
    }) as Thread;
  const mixed = thread([
    ['user', 'For the first account'],
    ['system', 'Connected to a new account. Earlier messages stay here.'],
    ['user', 'For the second account'],
    ['assistant', 'x'.repeat(20000)],
  ]);
  const sent = movedHistory(mixed);
  const legacy = thread([
    ['user', 'Old account prompt'],
    ['system', 'Account drainage: continuing elsewhere.'],
    ['user', 'Current account prompt'],
  ]);
  assert.deepEqual(
    movedHistory(legacy).map((m) => m.text),
    ['Current account prompt'],
  );
  legacy.accountId = randomUUID();
  assert.deepEqual(movedHistory(legacy), []);
  assert.deepEqual(
    sent.map((m) => m.text.length),
    ['For the second account'.length, 8001],
  );
  const long = thread(Array.from({ length: 50 }, (_, i) => ['user', i + '.' + 'y'.repeat(5000)]));
  assert.ok(JSON.stringify(movedHistory(long)).length < 70000);
  assert.ok(movedHistory(long).at(-1)!.text.startsWith('49.'));

  assert.match(carryBlocker([thread([], { separateWorkers: true })])!, /worktrees/);
  assert.match(carryBlocker([thread([], { personal: { inheritedAsk: true } })])!, /specialist/);
  assert.match(carryBlocker([thread([], { pairedRound: 'x' })])!, /paired/);
  assert.equal(carryBlocker([thread([], { personal: { skip: true } })]), null);
  const [kept] = arrivingThreads([{ ...thread([['user', 'Hi']]), skipsPersonal: true }], {
    accountId: () => 'x',
    note: note(),
    isolated: false,
    scratch: false,
  });
  assert.deepEqual(kept.personal, { skip: true });
  assert.equal(kept.contextPending, undefined);
});

test('account drainage leaves a held chat alone and a moved one on its account', async (t) => {
  const [a, b, other] = [randomUUID(), randomUUID(), randomUUID()];
  const first = [a];
  const old = machine(t, { [a]: 'codex', [other]: 'codex' }, first);
  const next = machine(t, { [b]: 'codex', [other]: 'codex' }, [other, b]);
  const id = old.command({ kind: 'create', provider: 'codex', accountId: a, prompt: 'Build the shed' });
  (await until(() => old.runs[0])).finish();
  await until(() => old.thread(id).status === 'idle');
  old.machine.busy = true;
  old.command({ kind: 'send', id, prompt: 'Now the roof', mode: 'queue' });
  assert.equal(old.thread(id).status, 'queued');
  await old.engine.hold(id);
  first.unshift(other);
  old.engine.tick();
  assert.equal(old.thread(id).accountId, a);

  next.engine.receive(
    arrivingThreads(old.copy(id), {
      accountId: (_, wanted) => (wanted ? b : undefined),
      note: note(),
      isolated: false,
      scratch: false,
    }),
    [],
  );
  const run = await until(() => next.runs[0]);
  assert.equal(run.accountId, b);
  assert.match(run.prompt, /Build the shed/);
});

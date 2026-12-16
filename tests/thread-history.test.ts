import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { watchSnapshots } from '../apps/web/src/snapshotStream.ts';
import type { Command, Thread } from '../packages/contracts/src/index.ts';
import {
  focusHeader,
  historyHeader,
  historyHeaders,
  historyRequest,
  mergeHistory,
  type HistorySnapshot,
} from '../packages/contracts/src/thread-history.ts';
import type { Adapter, AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

const epoch = randomUUID();

function setup(ctx: TestContext, run: Adapter) {
  // A constant clock forces revision and timestamp checks to differ.
  const engine = new Engine({
    db: ':memory:',
    cwd: process.cwd(),
    now: () => 1000,
    blocked: (active) => (active >= 3 ? 'No room' : null),
    available: ['demo', 'codex', 'claude'],
    parallelShared: () => true,
    autoTitles: () => false,
    run,
  });
  ctx.after(() => engine.close());
  const command = (c: Command) => engine.command(randomUUID(), c);
  const wire = (cursor?: string, scope = epoch, focus?: string) => {
    const revision = engine.revision;
    const headers = historyHeaders(cursor, focus);
    const { history, since, include } = historyRequest(
      scope,
      revision,
      headers[historyHeader],
      headers[focusHeader],
      engine.list,
    );
    // Serialization isolates the client from subsequent in-place provider updates.
    return JSON.parse(
      JSON.stringify({ revision, history, project: 'test', threads: engine.snapshotThreads(since, include) }),
    ) as HistorySnapshot;
  };
  return { engine, command, wire };
}

test('only a valid cursor for this service can ask to reuse history', () => {
  const request = (header?: string | string[]) => historyRequest(epoch, 12, header);
  const initial = request(historyHeaders()[historyHeader]);
  const cursor = initial.history!.cursor;
  assert.deepEqual(request(), {});
  assert.deepEqual(request([cursor, cursor]), {});
  assert.equal(initial.since, undefined);
  assert.equal(request(cursor).since, 12);
  assert.equal(historyRequest(epoch, 15, cursor).since, 12);
  assert.equal(historyRequest(epoch, 11, cursor).since, undefined);
  assert.equal(historyRequest(randomUUID(), 12, cursor).since, undefined);
  for (const suffix of ['-1', '01', '1.2', '1e1', '1 extra', '9007199254740992', ''])
    assert.equal(request(cursor.slice(0, -2) + suffix).since, undefined);
});

test('unchanged threads share their history while changes and session resets remain complete', async (ctx) => {
  const hidden = 'private provider session';
  const { engine, command, wire } = setup(ctx, async ({ emit }) => {
    emit({ type: 'session', text: hidden });
    emit({ type: 'text', text: 'A long report. '.repeat(2048) });
  });
  for (const prompt of ['Alpha', 'Beta', 'Gamma']) command({ kind: 'create', provider: 'codex', prompt });
  engine.tick();
  await settle();
  const first = wire();
  assert.ok(first.threads.every((t) => t.status === 'idle' && t.messages.length === 2));
  assert.ok(!JSON.stringify(first).includes(hidden));
  assert.ok(engine.list.every((t) => t.session === hidden));
  const idle = wire(first.history!.cursor);
  assert.ok(JSON.stringify(idle).length * 20 < JSON.stringify(first).length);
  assert.ok(!JSON.stringify(idle).includes(hidden));
  const merged = mergeHistory({ ...idle, permission: 'ask' }, first);
  assert.equal(merged.permission, 'ask');
  assert.deepEqual(merged.threads, first.threads);
  assert.equal(merged.threads[0].messages, first.threads[0].messages);
  const id = first.threads[1].id;
  command({ kind: 'configure', id, provider: 'claude', accountId: randomUUID() });
  const changed = wire(first.history!.cursor);
  assert.ok(changed.threads[0].reuseMessages);
  assert.equal(changed.threads[1].reuseMessages?.count, first.threads[1].messages.length);
  assert.equal(changed.threads[1].provider, 'claude');
  assert.ok(changed.threads[2].reuseMessages);
  assert.deepEqual(mergeHistory(changed, first).threads, wire().threads);
  for (const since of [undefined, -1, 0.5, engine.revision + 1, NaN])
    assert.deepEqual(JSON.parse(JSON.stringify(engine.snapshotThreads(since))), wire().threads);
  const reset = wire(changed.history!.cursor, randomUUID());
  assert.equal(reset.history!.base, undefined);
  assert.deepEqual(mergeHistory(reset, merged).threads, wire().threads);
});

test('the provider on a legacy reply stays fixed when a reused thread switches providers', async (ctx) => {
  const { command, wire, engine } = setup(ctx, async ({ emit }) => emit({ type: 'text', text: 'Earlier' }));
  const id = command({ kind: 'create', provider: 'codex', prompt: 'One' });
  engine.tick();
  await settle();
  const oldReply = engine.list[0].messages.at(-1)!;
  assert.equal(oldReply.role, 'assistant');
  delete oldReply.provider; // Simulate a project saved before provider labels.
  const first = wire();
  command({ kind: 'configure', id, provider: 'claude', accountId: randomUUID() });
  const refreshed = mergeHistory(wire(first.history!.cursor), first);
  assert.equal(refreshed.threads[0].provider, 'claude');
  const original = refreshed.threads[0].messages.find((m) => m.id === oldReply.id);
  assert.equal(original?.provider, 'codex');
  assert.deepEqual(refreshed.threads, wire().threads);
});

test('streaming replaces only the current turn, including earlier edited child and lead replies', async (ctx) => {
  let turn!: AdapterInput;
  const { engine, command, wire } = setup(ctx, async (input) => {
    if (!turn) {
      turn = input;
      input.emit({ type: 'text', text: 'Earlier response' });
      return;
    }
    turn = input;
    input.onSteer(async () => {});
    await new Promise<void>((resolve) => input.signal.addEventListener('abort', () => resolve()));
  });
  const id = command({ kind: 'create', provider: 'codex', prompt: 'First' });
  engine.tick();
  await settle();
  const idle = wire();
  command({ kind: 'send', id, mode: 'queue', prompt: 'Second' });
  engine.tick();
  await settle();
  const starting = wire(idle.history!.cursor);
  assert.equal(starting.threads[0].reuseMessages?.count, idle.threads[0].messages.length);
  assert.deepEqual(
    starting.threads[0].messages.map((m) => m.text),
    ['Second'],
  );
  const first = mergeHistory(starting, idle);
  const child = (text: string) =>
    turn.emit({ type: 'status', text, agent: { id: 'child', role: 'assistant', item: 'reply' } });
  turn.emit({ type: 'text', text: 'Part one' });
  child('Draft');
  const live = wire(first.history!.cursor);
  assert.equal(live.threads[0].reuseMessages!.count, first.threads[0].messages.length);
  assert.deepEqual(
    live.threads[0].messages.map((m) => m.text),
    ['Part one', 'Draft'],
  );
  const second = mergeHistory(live, first);
  turn.emit({ type: 'text', text: ' plus part two' });
  turn.emit({ type: 'status', text: 'Finished', agent: { id: 'child', state: 'finished' } });
  child('Final reply');
  const next = wire(second.history!.cursor);
  assert.equal(next.revision, second.revision, 'the provider has not flushed yet');
  const third = mergeHistory(next, second);
  assert.deepEqual(third.threads, wire().threads);
  assert.deepEqual(
    third.threads[0].messages.slice(-3).map((m) => m.text),
    ['Part one plus part two', 'Final reply', 'Finished'],
  );
  const answer = turn.approve('Proceed?');
  const waiting = mergeHistory(wire(third.history!.cursor), third);
  assert.equal(waiting.threads[0].status, 'approval');
  command({ kind: 'decide', id, approval: waiting.threads[0].approval!.id, accept: false });
  assert.equal(await answer, false);
  command({ kind: 'send', id, mode: 'steer', prompt: 'Clarify' });
  await settle();
  const steering = mergeHistory(wire(waiting.history!.cursor), waiting);
  assert.deepEqual(steering.threads, wire().threads);
  command({ kind: 'stop', id });
  const stopped = wire(steering.history!.cursor);
  assert.equal(stopped.threads[0].reuseMessages?.count, first.threads[0].messages.length);
  const bad = structuredClone(stopped);
  bad.threads[0].messages[0].id = randomUUID();
  assert.throws(() => mergeHistory(bad, steering));
  const truncated = structuredClone(stopped);
  truncated.threads[0].messages.length = 0;
  assert.throws(() => mergeHistory(truncated, steering));
  assert.deepEqual(mergeHistory(stopped, steering).threads, wire().threads);
});

test('every thread changed in one transaction is updated even across missed events', async (ctx) => {
  const { command, engine, wire } = setup(ctx, async ({ signal }) => {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
  });
  for (const prompt of ['A', 'B', 'C']) command({ kind: 'create', provider: 'demo', prompt });
  engine.tick();
  await settle();
  const base = wire();
  command({ kind: 'stopAll' });
  command({ kind: 'create', provider: 'demo', prompt: 'New' });
  const delta = wire(base.history!.cursor);
  for (const t of delta.threads) {
    if (t.status === 'stopped') assert.equal(t.reuseMessages?.count, 1);
    else assert.equal(t.reuseMessages, undefined);
  }
  assert.deepEqual(mergeHistory(delta, base).threads, wire().threads);
  assert.equal(delta.threads.filter((row) => row.status === 'stopped').length, 3);
});

test('a stale or partial baseline never crosses a project, cursor, or thread boundary', async (ctx) => {
  const { command, wire, engine } = setup(ctx, async ({ emit }) => emit({ type: 'text', text: 'Hello' }));
  for (const prompt of ['One', 'Two']) command({ kind: 'create', provider: 'demo', prompt });
  engine.tick();
  await settle();
  const first = wire();
  const next = wire(first.history!.cursor);
  assert.throws(() => mergeHistory(next));
  assert.throws(() => mergeHistory(next, { ...first, project: 'different' }));
  assert.throws(() => mergeHistory(next, wire(undefined, randomUUID())));
  assert.throws(() => mergeHistory(next, { ...first, threads: [] }));
  assert.throws(() => mergeHistory(next, { ...first, revision: 1 }));
  assert.throws(() => mergeHistory({ ...next, history: undefined }, first));
  assert.throws(() => mergeHistory({ ...next, revision: 1 }, first));
  const reversed = mergeHistory({ ...next, threads: next.threads.toReversed() }, first);
  assert.deepEqual(reversed.threads, first.threads.toReversed());
  for (const count of [0, -1, 1.5, 999, NaN]) {
    const invalid = structuredClone(next);
    invalid.threads[0].reuseMessages!.count = count;
    assert.throws(() => mergeHistory(invalid, first));
  }
  const wrong = structuredClone(next);
  wrong.threads[0].reuseMessages = next.threads[1].reuseMessages;
  assert.throws(() => mergeHistory(wrong, first));
  const legacy = { ...first, history: undefined };
  assert.deepEqual(mergeHistory(legacy, first), legacy);
});

test('focused reads defer old histories only in larger projects and hydrate on selection', async (ctx) => {
  const { engine, command, wire } = setup(ctx, async ({ emit, prompt }) => {
    emit({ type: 'session', text: 'hidden-session' });
    emit({ type: 'text', text: 'result ' + prompt + ' '.repeat(8000) });
  });
  const add = (i: number) => command({ kind: 'create', provider: 'codex', prompt: 'task ' + i });
  const ids = Array.from({ length: 12 }, (_, i) => add(i));
  for (let i = 0; i < 4; i++) {
    engine.tick();
    await settle();
  }
  const small = wire(undefined, epoch, '');
  assert.equal(small.history!.focus, undefined);
  assert.ok(small.threads.every((t) => t.messages.length === 2));
  ids.push(add(12));
  engine.tick();
  await settle();
  const full = wire();
  const empty = wire(small.history!.cursor, epoch, '');
  assert.deepEqual(
    empty.threads.map((t) => t.id),
    ids,
  );
  assert.equal(empty.history!.focus, '');
  assert.equal(empty.history!.base, undefined);
  assert.ok(empty.threads.every((t) => t.historyDeferred && !t.reuseMessages && !t.messages.length));
  assert.ok(!JSON.stringify(empty).includes('hidden-session'));
  assert.ok(JSON.stringify(empty).length * 10 < JSON.stringify(full).length);
  assert.equal(historyHeaders(undefined, 'invalid')[focusHeader], undefined);
  assert.equal(historyHeaders(undefined, '')[focusHeader], 'new');
  for (const invalid of [undefined, '', '#test', [ids[0]], ids[0] + ', ' + ids[1]])
    assert.equal(historyRequest(epoch, engine.revision, 'start', invalid, engine.list).include, undefined);
  assert.deepEqual(historyRequest(epoch, engine.revision, undefined, ids[0], engine.list), {});
  const focused = wire(empty.history!.cursor, epoch, ids[0]);
  assert.equal(focused.history!.focus, ids[0]);
  assert.equal(focused.history!.base, undefined);
  assert.deepEqual(focused.threads[0], full.threads[0]);
  assert.ok(focused.threads.slice(1).every((t) => t.historyDeferred));
  const repeat = wire(focused.history!.cursor, epoch, ids[0]);
  assert.ok(repeat.threads[0].reuseMessages);
  assert.deepEqual(mergeHistory(repeat, focused).threads, focused.threads);
  const switched = wire(repeat.history!.cursor, epoch, ids[1]);
  assert.equal(switched.history!.base, undefined);
  assert.ok(switched.threads[0].historyDeferred);
  assert.deepEqual(switched.threads[1], full.threads[1]);
  const unwound = wire(switched.history!.cursor);
  assert.deepEqual(unwound.threads, full.threads);
  // A malformed response or an accidental cache-key collision must recover.
  assert.throws(() => mergeHistory(repeat, { ...focused, threads: empty.threads }));
  assert.throws(() => mergeHistory({ ...focused, threads: empty.threads }, empty));
});

test('focus covers earlier rounds, the selected child’s family and every active or approval family', () => {
  const rows = Array.from({ length: 13 }, (_, i): Thread => ({
    id: randomUUID(),
    provider: 'demo',
    status: 'idle',
    title: 'Test ' + i,
    children: [],
    messages: [],
    queue: [],
    created: 1,
    updated: 1,
  }));
  function family(parent: number, ...children: number[]) {
    for (const id of children) {
      rows[id].parent = rows[parent].id;
      rows[parent].children.push(rows[id].id);
    }
  }
  family(0, 1, 2, 3);
  rows[0].lastReviewBatch = [rows[2].id];
  family(2, 4);
  family(5, 6, 7);
  family(8, 9, 10);
  rows[6].active = { id: randomUUID(), at: 10, startedAt: 10, kind: 'chat', prompt: 'Active' };
  rows[6].status = 'running';
  rows[9].approval = { id: randomUUID(), text: 'Review?' };
  rows[9].status = 'approval';
  const request = (cursor = 'start') => historyRequest(epoch, 42, cursor, rows[2].id, rows);
  const initial = request();
  assert.deepEqual(initial.include, new Set(rows.slice(0, 11).map((t) => t.id)));
  assert.equal(request(initial.history!.cursor).since, 42);
  delete rows[6].active;
  rows[6].status = 'idle';
  const changed = request(initial.history!.cursor);
  assert.equal(changed.since, undefined);
  assert.deepEqual(changed.include, new Set([0, 1, 2, 3, 4, 8, 9, 10].map((i) => rows[i].id)));
});

test('the reader retries a mismatched baseline in full and ignores an abandoned read', async (ctx) => {
  class Events {
    constructor() {
      events = this;
    }
    onmessage?: () => void;
    close() {}
  }
  let events!: Events;
  const win = Object.assign(new EventTarget(), { setTimeout });
  const globals = { window: win, document: new EventTarget(), EventSource: Events };
  const restore: (() => void)[] = [];
  for (const [name, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const reads: { signal: AbortSignal; cursor?: string; finish: (snapshot: HistorySnapshot) => void }[] = [];
  const seen: number[] = [];
  const online: boolean[] = [];
  const dispose = watchSnapshots(
    (signal, cursor) => new Promise((finish) => reads.push({ signal, cursor, finish })),
    (data) => seen.push(data.revision),
    (connected) => online.push(connected),
    () => {},
  );
  ctx.after(() => {
    dispose();
    for (const reset of restore) reset();
  });
  const full = (revision: number) =>
    ({
      revision,
      project: 'test',
      threads: [] as HistorySnapshot['threads'],
      history: historyRequest(epoch, revision, 'start').history,
    }) as HistorySnapshot;
  const first = full(1);
  reads[0].finish(first);
  await settle();
  events.onmessage!();
  assert.equal(reads[1].cursor, first.history!.cursor);
  const mismatch = full(2);
  mismatch.history!.base = 'invalid';
  reads[1].finish(mismatch);
  await settle();
  assert.deepEqual(seen, [1]);
  assert.equal(reads[2].cursor, undefined);
  reads[2].finish(full(3));
  await settle();
  events.onmessage!();
  win.dispatchEvent(new Event('online'));
  assert.equal(reads[4].cursor, undefined);
  reads[4].finish(full(5));
  await settle();
  reads[3].finish(full(4));
  await settle();
  assert.deepEqual(seen, [1, 3, 5]);
  events.onmessage!();
  assert.equal(reads[5].cursor, full(5).history!.cursor);
  const currentStream = events;
  const statusCount = online.length;
  dispose.refresh();
  dispose.refresh();
  assert.ok(reads[5].signal.aborted && reads[6].signal.aborted);
  assert.equal(online.length, statusCount);
  assert.equal(reads[7].cursor, undefined);
  reads[7].finish(full(8));
  await settle();
  reads[6].finish(full(7));
  reads[5].finish(full(6));
  await settle();
  assert.equal(events, currentStream);
  assert.deepEqual(seen, [1, 3, 5, 8]);
  dispose();
  dispose.refresh();
  assert.equal(reads.length, 8);
});

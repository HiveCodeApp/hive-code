import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTick } from 'node:timers/promises';
import { command } from '../packages/contracts/src/index.ts';
import { createBackup, restoreBackup } from '../packages/core/src/backup.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { ProviderError } from '../packages/providers/src/types.ts';

const hour = 3_600_000;
const first = Date.parse('2026-03-07T14:00:00Z'); // 9 am in New York before clocks advance
const zone = 'America/New_York';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-calendar-'));
  const accountId = randomUUID();
  const other = randomUUID();
  const calls: AdapterInput[] = [];
  const state = { now: first - hour, blocked: false, quota: false, ask: false };
  let db = join(dir, 'project.sqlite');
  const open = () =>
    new Engine({
      db,
      cwd: dir,
      now: () => state.now,
      available: ['codex'],
      connected: (_, id) => id === accountId || id === other,
      permission: () => (state.ask ? 'ask' : 'auto'),
      autoTitles: () => false,
      blocked: () => (state.blocked ? 'Machine busy' : null),
      run: async (input) => {
        calls.push(input);
        if (state.quota) throw new ProviderError('quota', 'Usage limit reached', 'codex');
        input.emit({ type: 'text', text: 'Checked.' });
      },
    });
  let engine = open();
  t.after(async () => {
    await engine.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const send = (body: unknown, key: string = randomUUID()) => engine.command(key, command.parse(body));
  const thread = () => engine.list[0];
  const action = (action: string) => ({
    kind: 'changeSchedule',
    id: thread().id,
    revision: thread().schedule?.revision,
    action,
  });
  return {
    calls,
    accountId,
    other,
    state,
    send,
    thread,
    action,
    get engine() {
      return engine;
    },
    create: (timing: object = {}) =>
      send({ kind: 'create', provider: 'codex', accountId, prompt: 'Check status', at: first, ...timing }),
    tick: async (now = state.now) => {
      state.now = now;
      engine.tick();
      await nextTick();
    },
    restart: async (prepare?: (db: string) => string) => {
      await engine.close();
      if (prepare) db = prepare(db);
      engine = open();
    },
  };
}

test('run now uses one occurrence, holds for admission, and preserves the original phase', async (t) => {
  const f = fixture(t);
  const id = f.create({ interval: 'hourly', runs: 2 });
  const run = f.action('run');
  const key = randomUUID();
  f.state.blocked = true;
  assert.equal(f.send(run, key), id);
  await f.tick();
  assert.equal(f.thread().status, 'queued');
  assert.equal(f.thread().queue.length, 1);
  assert.equal(f.calls.length, 0);
  assert.equal(f.thread().schedule?.remaining, 1);
  assert.equal(f.thread().schedule?.at, first + hour);
  assert.notEqual(f.thread().schedule?.revision, run.revision);
  assert.throws(() => f.send(f.action('run')), 'a queued thread cannot take a second occurrence');
  await f.restart();
  const revision = f.engine.revision;
  assert.equal(f.send(run, key), id);
  assert.throws(() => f.send(run));
  assert.throws(() => f.send(f.action('pause'), key));
  assert.equal(f.engine.revision, revision);
  assert.equal(f.thread().queue.length, 1);
  f.state.blocked = false;
  await f.tick(first);
  assert.equal(f.calls.length, 1);
  assert.equal(f.thread().status, 'idle');
  await f.tick(first);
  assert.equal(f.calls.length, 1, 'the original first time was already consumed');
  await f.tick(first + hour);
  assert.equal(f.calls.length, 2);
  assert.equal(f.thread().schedule, undefined);
  assert.throws(() => f.send(run));
  await f.tick(first + 100 * hour);
  assert.equal(f.calls.length, 2);
});

test('a paused edit and its original account, prompt and file survive backup and restore', async (t) => {
  const f = fixture(t);
  const file = {
    marker: '[File 1]',
    name: 'plan.txt',
    data: Buffer.from('weekly checklist').toString('base64'),
  };
  const prompt = 'Read [File 1]';
  f.create({ prompt, attachments: [file], compute: 'cpu', interval: 'hourly', runs: 4 });
  const old = f.action('pause');
  f.send(old);
  assert.throws(() => f.send(f.action('run')));
  const edit = f.action('edit');
  f.send({ ...edit, at: first, interval: 'calendarWeek', timeZone: zone, runs: 2 });
  assert.notEqual(f.thread().schedule?.revision, edit.revision);
  assert.equal(f.thread().schedule?.paused, true);
  assert.equal(f.thread().schedule?.remaining, 2);
  assert.equal(f.thread().schedule?.weekly, true);
  assert.equal(f.thread().schedule?.timeZone, zone);
  assert.equal(f.thread().schedule?.prompt, prompt);
  assert.equal(f.thread().schedule?.compute, 'cpu');
  const resume = f.action('resume');
  await f.restart((db) => {
    const copy = db + '.backup';
    createBackup(db, copy);
    restoreBackup(copy, db + '.restored');
    return db + '.restored';
  });
  await f.tick(first + 2 * hour);
  assert.equal(f.thread().schedule?.paused, true);
  assert.equal(f.calls.length, 0);
  assert.throws(() => f.send(old));
  f.send(resume);
  assert.notEqual(f.thread().schedule?.revision, resume.revision);
  await f.tick();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].accountId, f.accountId);
  assert.match(JSON.stringify(f.calls[0].parts), /weekly checklist/);
  const next = Date.parse('2026-03-14T13:00:00Z');
  assert.equal(f.thread().schedule?.at, next, 'the next Saturday is still at 9 am local time');
  await f.tick(next);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[1].parts, f.calls[0].parts);
  assert.equal(f.thread().schedule, undefined);
});

test('clock changes, sleep and a quota retry do not spend extra occurrences', async (t) => {
  const f = fixture(t);
  const id = f.create({ interval: 'calendarDay', timeZone: zone, runs: 3 });
  const stale = f.action('pause');
  f.state.quota = true;
  await f.tick(first);
  assert.equal(f.thread().status, 'blocked');
  assert.equal(f.thread().schedule?.at, first + 23 * hour);
  assert.equal(f.thread().schedule?.remaining, 2);
  assert.throws(() => f.send(stale));
  assert.throws(() => f.send(f.action('run')));
  f.state.quota = false;
  await f.restart();
  await f.tick(first + 48 * hour);
  assert.equal(f.calls.length, 1, 'the calendar cannot force a quota retry');
  f.send({ kind: 'resume', id });
  await f.tick();
  assert.equal(f.calls.length, 2);
  assert.equal(f.thread().schedule?.remaining, 2);
  const wake = first + 96 * hour;
  f.send({ kind: 'sleep', id, at: wake });
  assert.throws(() => f.send(f.action('run')));
  await f.tick(wake - 1);
  assert.equal(f.calls.length, 2);
  await f.tick(wake);
  assert.equal(f.calls.length, 3);
  assert.equal(f.thread().schedule?.remaining, 1);
  assert.equal(f.thread().schedule?.at, first + 119 * hour);
  await f.tick(wake);
  assert.equal(f.calls.length, 3, 'four missed days coalesce into one run');
  await f.tick(first + 119 * hour);
  assert.equal(f.calls.length, 4);
  assert.equal(f.thread().schedule, undefined);
  assert.ok(f.calls.every((call) => call.accountId === f.accountId));
});

test('a legacy schedule accepts one unversioned edit, then rejects stale controls', async (t) => {
  const f = fixture(t);
  f.create({ interval: 'daily' });
  await f.restart((file) => {
    const db = new DatabaseSync(file);
    try {
      db.exec("UPDATE threads SET data=json_remove(data,'$.schedule.revision'); PRAGMA user_version=1");
    } finally {
      db.close();
    }
    return file;
  });
  assert.equal(f.thread().schedule?.revision, undefined);
  const edit = { kind: 'changeSchedule', action: 'edit', id: f.thread().id, at: first + hour };
  f.send(edit);
  assert.ok(f.thread().schedule?.revision);
  assert.equal(f.thread().schedule?.every, undefined);
  await f.restart();
  assert.throws(() => f.send(edit));
  await f.tick(first);
  assert.equal(f.calls.length, 0);
  await f.tick(first + hour);
  assert.equal(f.calls.length, 1);
  assert.equal(f.thread().schedule, undefined);
  await f.tick(first + 100 * hour);
  assert.equal(f.calls.length, 1);
});

test('pause affects only future occurrences, and stop cancels even a paused schedule', async (t) => {
  const f = fixture(t);
  const id = f.create({ interval: 'hourly' });
  f.state.blocked = true;
  await f.tick(first);
  assert.equal(f.thread().queue.length, 1);
  f.send(f.action('pause'));
  f.state.blocked = false;
  await f.tick(first + 5 * hour);
  assert.equal(f.calls.length, 1);
  await f.tick(first + 6 * hour);
  assert.equal(f.calls.length, 1);
  const resume = f.action('resume');
  f.send({ kind: 'stop', id });
  await f.restart();
  assert.equal(f.thread().schedule, undefined);
  assert.throws(() => f.send(resume));
  await f.tick(first + 10 * hour);
  assert.equal(f.calls.length, 1);
});

test('invalid creation and edits leave the schedule, queue and store revision untouched', (t) => {
  const f = fixture(t);
  const invalid = [
    { interval: 'calendarDay' },
    { interval: 'calendarWeek', timeZone: 'Mars/Olympus' },
    { interval: 'hourly', timeZone: zone },
    { runs: 2 },
    ...[0, -1, 1.5, 366, '2'].map((runs) => ({ interval: 'hourly', runs })),
  ];
  for (const timing of invalid) assert.throws(() => f.create(timing));
  assert.equal(f.engine.list.length, 0);
  const id = f.create({ interval: 'daily', runs: 365 });
  const revision = f.engine.revision;
  const original = structuredClone(f.thread());
  const edit = f.action('edit');
  for (const timing of invalid) assert.throws(() => f.send({ ...edit, at: first, ...timing }));
  assert.throws(() => f.send(edit));
  assert.throws(() => f.send({ ...edit, at: f.state.now }));
  assert.throws(() => f.send({ ...edit, at: first, prompt: 'Replacement' }));
  assert.throws(() => f.send({ ...f.action('run'), at: first }));
  assert.throws(() => f.send({ ...f.action('pause'), runs: 4 }));
  assert.throws(() => f.send({ ...edit, id: randomUUID(), at: first }));
  assert.throws(() => f.send({ ...edit, id, revision: randomUUID(), at: first }));
  assert.deepEqual(f.thread(), original);
  assert.equal(f.engine.revision, revision);
});

test('changing the account or model requires explicit confirmation of this schedule', async (t) => {
  const f = fixture(t);
  const id = f.create({ interval: 'hourly', runs: 2 });
  const stale = f.action('cancel');
  const configure = { kind: 'configure', id, accountId: f.accountId, model: 'revised' };
  assert.throws(() => f.send(configure));
  assert.throws(() => f.send({ ...configure, scheduleRevision: null }));
  assert.equal(f.thread().model, undefined);
  f.send({ ...configure, scheduleRevision: stale.revision });
  assert.notEqual(f.thread().schedule?.revision, stale.revision);
  assert.throws(() => f.send(stale));

  f.send({ kind: 'sleep', id });
  const resume = { kind: 'resume', id, accountId: f.other, model: 'new-account-model' };
  assert.throws(() => f.send(resume));
  assert.throws(() => f.send({ ...resume, scheduleRevision: stale.revision }));
  assert.equal(f.thread().accountId, f.accountId);
  assert.equal(f.thread().status, 'sleeping');
  const before = f.action('cancel');
  f.send({ ...resume, scheduleRevision: before.revision });
  assert.throws(() => f.send(before));
  await f.tick(first);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].accountId, f.other);
  assert.equal(f.calls[0].model, resume.model);
  const cancel = f.action('cancel');
  f.send(cancel);
  assert.throws(() => f.send(cancel));
  await f.restart();
  await f.tick(first + hour);
  assert.equal(f.calls.length, 1);
  assert.equal(f.thread().schedule, undefined);
  assert.equal(f.thread().status, 'idle');
});

test('a scheduled Swarm keeps Ask for its worker and lead after a switch to Auto', async (t) => {
  const f = fixture(t);
  f.state.ask = true;
  f.create({
    interval: 'hourly',
    model: 'lead',
    chatMode: 'swarm',
    reviewers: [{ provider: 'codex', accountId: f.accountId, model: 'worker', focus: 'Check files' }],
  });
  f.state.ask = false;
  f.send({ ...f.action('edit'), at: first, interval: 'daily', runs: 1 });
  await f.restart();
  await f.tick(first);
  await f.tick();
  assert.deepEqual(
    f.calls.map(({ model, permission }) => [model, permission]),
    [
      ['worker', 'ask'],
      ['lead', 'ask'],
    ],
  );
  assert.equal(f.thread().status, 'idle');
  assert.equal(f.thread().schedule, undefined);
});

test('a restored time zone the host cannot use pauses only that schedule until repaired', async (t) => {
  const f = fixture(t);
  f.create({ interval: 'calendarDay', timeZone: zone, runs: 2 });
  await f.restart((file) => {
    const db = new DatabaseSync(file);
    try {
      db.exec("UPDATE threads SET data=json_set(data,'$.schedule.timeZone','Missing/Zone')");
    } finally {
      db.close();
    }
    return file;
  });
  const stale = f.action('run');
  await f.tick(first);
  assert.equal(f.thread().schedule?.paused, true);
  assert.equal(f.thread().schedule?.remaining, 2);
  assert.throws(() => f.send(stale));
  const revision = f.engine.revision;
  await f.tick(first + hour);
  assert.equal(f.engine.revision, revision, 'a broken zone must not trigger a retry loop');
  assert.equal(f.calls.length, 0);
  f.send({ ...f.action('edit'), at: first + 2 * hour, interval: 'calendarDay', timeZone: zone, runs: 2 });
  f.send(f.action('resume'));
  await f.tick(first + 2 * hour);
  assert.equal(f.calls.length, 1);
  assert.equal(f.thread().schedule?.remaining, 1);
});

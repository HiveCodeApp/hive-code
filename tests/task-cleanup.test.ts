import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { openReviewMailbox } from '../packages/worker/src/review-mailbox.ts';
import { taskCleanup, taskCleanupBatch } from '../packages/worker/src/task-cleanup.ts';

const id = (n: number) => n.toString(16).padStart(32, '0');
const name = (transfer: string, lane: string, index: number) =>
  `hive-review-v1-${transfer}-${lane}-${String(index).padStart(2, '0')}.packet`;
const count = (db: DatabaseSync) => Number(db.prepare('SELECT count(*) AS n FROM task_cleanup').get()!.n);

function setup(t: TestContext) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-cleanup-')));
  const folder = mkdtempSync(join(base, 'shared-'));
  const state = mkdtempSync(join(base, 'state-'));
  const file = join(state, 'device-link.sqlite');
  let db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    rmSync(base, { recursive: true, force: true });
  });
  const h = {
    base,
    folder,
    state,
    file,
    get db() {
      return db;
    },
    box: openReviewMailbox(folder, [state]),
    restart() {
      db.close();
      db = new DatabaseSync(file);
      return taskCleanup(db);
    },
    /** Record first, then publish, as the caller does. */
    publish(
      cleanup: ReturnType<typeof taskCleanup>,
      transfer: string,
      packet: string,
      expiresAt: number,
      index = 0,
    ) {
      cleanup.remember(folder, transfer, 'out', index, packet, expiresAt);
      h.box.put(transfer, 'out', index, packet);
    },
  };
  return h;
}

test('expired packets are removed after a restart and only digests are stored', (t) => {
  const h = setup(t);
  const cleanup = taskCleanup(h.db);
  h.publish(cleanup, id(1), 'secret-packet-one', 1000);
  h.publish(cleanup, id(2), 'secret-packet-two', 5000);
  writeFileSync(join(h.folder, 'notes.txt'), 'mine');

  assert.equal(cleanup.sweep(h.folder, [h.state], 999), 0);
  const restarted = h.restart();
  assert.equal(restarted.sweep(h.folder, [h.state], 1000), 1);
  assert.deepEqual(readdirSync(h.folder).sort(), [name(id(2), 'out', 0), 'notes.txt']);
  assert.equal(count(h.db), 1);
  assert.equal(restarted.sweep(h.folder, [h.state], 1000), 0);

  const stored = readFileSync(h.file).toString('latin1');
  for (const secret of ['secret-packet', h.folder, 'shared-']) assert.ok(!stored.includes(secret));
});

test('changed or missing packets are retired without deleting anything', (t) => {
  const h = setup(t);
  const cleanup = taskCleanup(h.db);
  h.publish(cleanup, id(1), 'original', 10);
  h.publish(cleanup, id(2), 'gone', 10);
  h.publish(cleanup, id(3), 'kept', 10);
  h.publish(cleanup, id(4), 'forgotten', 10);
  writeFileSync(join(h.folder, name(id(1), 'out', 0)), 'replaced by someone else');
  rmSync(join(h.folder, name(id(2), 'out', 0)));
  rmSync(join(h.folder, name(id(3), 'out', 0)));
  mkdtempSync(join(h.folder, 'other-'));
  cleanup.forget(h.folder, id(4), 'out', 0);
  // A record for a packet that was never published is retired too.
  cleanup.remember(h.folder, id(5), 'back', 3, 'never published', 10);

  const before = readdirSync(h.folder).sort();
  assert.equal(cleanup.sweep(h.folder, [h.state], 20), 0);
  assert.deepEqual(readdirSync(h.folder).sort(), before);
  assert.equal(readFileSync(join(h.folder, name(id(1), 'out', 0)), 'utf8'), 'replaced by someone else');
  assert.equal(readFileSync(join(h.folder, name(id(4), 'out', 0)), 'utf8'), 'forgotten');
  assert.equal(count(h.db), 0);
});

test('one sweep handles a bounded batch for its own folder', (t) => {
  const h = setup(t);
  const cleanup = taskCleanup(h.db);
  const elsewhere = mkdtempSync(join(h.base, 'elsewhere-'));
  const total = taskCleanupBatch + 5;
  for (let n = 0; n < total; n++) h.publish(cleanup, id(n), `packet ${n}`, n);
  cleanup.remember(elsewhere, id(900), 'out', 0, 'other folder', 0);
  openReviewMailbox(elsewhere, [h.state]).put(id(900), 'out', 0, 'other folder');

  assert.equal(cleanup.sweep(h.folder, [h.state], 1000), taskCleanupBatch);
  assert.equal(readdirSync(h.folder).length, 5);
  // Oldest first.
  assert.ok(!existsSync(join(h.folder, name(id(0), 'out', 0))));
  assert.ok(existsSync(join(h.folder, name(id(total - 1), 'out', 0))));
  assert.equal(cleanup.sweep(h.folder, [h.state], 1000), 5);
  assert.equal(cleanup.sweep(h.folder, [h.state], 1000), 0);
  assert.deepEqual(readdirSync(h.folder), []);
  assert.deepEqual(readdirSync(elsewhere), [name(id(900), 'out', 0)]);
  assert.equal(count(h.db), 1);
});

test('an unavailable folder is retried later with backoff', (t) => {
  const h = setup(t);
  const cleanup = taskCleanup(h.db);
  h.publish(cleanup, id(1), 'packet', 10);
  const away = join(h.base, 'away');
  renameSync(h.folder, away);
  assert.equal(cleanup.sweep(h.folder, [h.state], 100), 0);
  renameSync(away, h.folder);

  // Still backing off, across a restart.
  const restarted = h.restart();
  assert.equal(restarted.sweep(h.folder, [h.state], 100 + 59_999), 0);
  assert.ok(existsSync(join(h.folder, name(id(1), 'out', 0))));
  assert.equal(restarted.sweep(h.folder, [h.state], 100 + 60_000), 1);
  assert.deepEqual(readdirSync(h.folder), []);
  assert.equal(count(h.db), 0);
});

test('invalid folders and inputs are rejected without touching records or files', (t) => {
  const h = setup(t);
  const cleanup = taskCleanup(h.db);
  h.publish(cleanup, id(1), 'packet', 10);

  for (const folder of ['', 'relative/folder', `${h.folder}\n`, null, 7])
    assert.equal(cleanup.sweep(folder as string, [h.state], 100), 0);
  assert.equal(cleanup.sweep(h.folder, [h.state], Number.NaN), 0);
  assert.equal(cleanup.sweep(join(h.base, 'unknown'), [h.state], 100), 0);
  // The sync folder may not overlap private state, so the mailbox refuses to open.
  assert.equal(cleanup.sweep(h.folder, [h.folder], 100), 0);
  assert.equal(count(h.db), 1);
  assert.deepEqual(readdirSync(h.folder), [name(id(1), 'out', 0)]);

  const bad: [unknown, unknown, unknown, unknown, unknown, unknown][] = [
    ['relative', id(2), 'out', 0, 'p', 10],
    [null, id(2), 'out', 0, 'p', 10],
    [h.folder, '../escape', 'out', 0, 'p', 10],
    [h.folder, id(2), 'sideways', 0, 'p', 10],
    [h.folder, id(2), 'out', 64, 'p', 10],
    [h.folder, id(2), 'out', 0.5, 'p', 10],
    [h.folder, id(2), 'out', 0, '', 10],
    [h.folder, id(2), 'out', 0, 'p', -1],
    [h.folder, id(2), 'out', 0, 'p', Number.POSITIVE_INFINITY],
  ];
  for (const args of bad)
    assert.throws(
      () => (cleanup.remember as unknown as (...a: unknown[]) => void)(...args),
      /cannot be tracked/,
    );
  cleanup.forget('relative', id(1), 'out', 0);
  cleanup.forget(h.folder, 'nope', 'out', 0);
  assert.equal(count(h.db), 1);
});

test('a database that cannot hold the records does not break its owner', (t) => {
  const h = setup(t);
  h.db.exec('CREATE VIEW task_cleanup AS SELECT 1 AS n');
  h.db.exec('CREATE TABLE device_identity(singleton INTEGER PRIMARY KEY) STRICT');
  const cleanup = taskCleanup(h.db);
  assert.throws(() => cleanup.remember(h.folder, id(1), 'out', 0, 'packet', 10), /storage is unavailable/);
  cleanup.forget(h.folder, id(1), 'out', 0);
  assert.equal(cleanup.sweep(h.folder, [h.state], 100), 0);
  h.db.prepare('INSERT INTO device_identity VALUES(1)').run();
});

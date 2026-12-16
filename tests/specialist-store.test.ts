import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Specialist } from '../packages/contracts/src/specialist.ts';
import { BackupError, createBackup, restoreBackup, verifyBackup } from '../packages/core/src/backup.ts';
import { Store } from '../packages/core/src/store.ts';

const stale = { message: 'Specialist changed. Reload before saving.' };
const none: Specialist = {
  version: 0,
  enabled: false,
  name: '',
  instructions: '',
  decision: '',
  updatedAt: 0,
};
const forgotten = { enabled: false, name: '', instructions: '', decision: '' };
const reviewer = {
  enabled: true,
  name: 'Release reviewer',
  instructions: 'Check the changelog before every release.',
  decision: 'Asked for after two missed changelog entries.',
};

function fixture(ctx: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-specialist-'));
  const handles = new Set<Store>();
  // Windows holds the database and WAL open until the final handle closes.
  ctx.after(() => {
    for (const store of handles) store.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(file: string) {
    const store = new Store(file);
    handles.add(store);
    return Object.assign(store, {
      done() {
        if (handles.delete(store)) store.close();
      },
    });
  }
  return { dir, open };
}

function sql(file: string, statements: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(statements);
  } finally {
    db.close();
  }
}

function rows(file: string, table: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n);
  } finally {
    db.close();
  }
}

test('a specialist starts empty, saves with a new version and survives a reopen', (ctx) => {
  const { dir, open } = fixture(ctx);
  const file = join(dir, 'project.sqlite');
  const store = open(file);
  assert.deepEqual(store.specialist(), none);

  const first = store.saveSpecialist({ version: 0, ...reviewer }, 5000);
  assert.deepEqual(first, { version: 1, ...reviewer, updatedAt: 5000 });
  assert.deepEqual(store.specialist(), first);

  const second = store.saveSpecialist({ ...first, enabled: false, name: 'Docs reviewer' }, 6000);
  assert.deepEqual(second, { ...first, version: 2, enabled: false, name: 'Docs reviewer', updatedAt: 6000 });
  store.done();

  const again = open(file);
  assert.deepEqual(again.specialist(), second);
  assert.deepEqual(again.saveSpecialist({ ...second, enabled: true }, 7000), {
    ...second,
    version: 3,
    enabled: true,
    updatedAt: 7000,
  });
});

test('a stale save is refused and changes nothing', (ctx) => {
  const { dir, open } = fixture(ctx);
  const store = open(join(dir, 'project.sqlite'));
  // Nothing saved yet, so only version 0 can create the profile.
  assert.throws(() => store.saveSpecialist({ version: 1, ...reviewer }, 1000), stale);
  assert.throws(() => store.saveSpecialist({ version: -1, ...reviewer }, 1000), stale);
  assert.deepEqual(store.specialist(), none);

  const first = store.saveSpecialist({ version: 0, ...reviewer }, 1000);
  const second = store.saveSpecialist({ ...first, name: 'Second' }, 2000);
  for (const version of [0, 1, 3])
    assert.throws(() => store.saveSpecialist({ ...reviewer, version, name: 'Late' }, 3000), stale);
  assert.deepEqual(store.specialist(), second);
});

test('two open handles on one project cannot both save from the same version', (ctx) => {
  const { dir, open } = fixture(ctx);
  const file = join(dir, 'project.sqlite');
  const left = open(file);
  const right = open(file);

  // Both create from an empty project. Only the first wins.
  const created = left.saveSpecialist({ version: 0, ...reviewer }, 1000);
  assert.throws(() => right.saveSpecialist({ version: 0, ...reviewer, name: 'Other' }, 1001), stale);
  assert.deepEqual(right.specialist(), created);

  // Both edit the same loaded version.
  const seenLeft = left.specialist();
  const seenRight = right.specialist();
  const won = right.saveSpecialist({ ...seenRight, instructions: 'Right wins.' }, 2000);
  assert.throws(() => left.saveSpecialist({ ...seenLeft, instructions: 'Left loses.' }, 2001), stale);
  assert.deepEqual(left.specialist(), won);
  assert.deepEqual(right.specialist(), won);

  // After a reload the loser can save.
  const retried = left.saveSpecialist({ ...left.specialist(), instructions: 'Left, reloaded.' }, 3000);
  assert.equal(retried.version, 3);
  assert.deepEqual(right.specialist(), retried);
});

test('a specialist belongs to one project and leaves the rest of it alone', (ctx) => {
  const { dir, open } = fixture(ctx);
  const one = join(dir, 'one.sqlite');
  const two = join(dir, 'two.sqlite');
  const first = open(one);
  const second = open(two);
  first.saveContext({ enabled: false, notes: 'Use pnpm.', version: 0 });
  const context = first.context();

  const saved = first.saveSpecialist({ version: 0, ...reviewer }, 1000);
  first.saveSpecialist({ ...saved, decision: 'Changed once.' }, 2000);
  assert.deepEqual(second.specialist(), none);
  assert.deepEqual(second.saveSpecialist({ version: 0, ...reviewer, name: 'Two' }, 3000).version, 1);
  assert.equal(first.specialist().name, reviewer.name);
  assert.equal(first.specialist().version, 2);

  // Only the current profile is kept: no history, events, receipts or threads.
  assert.deepEqual(first.context(), context);
  assert.equal(first.revision, 0);
  assert.deepEqual(first.read(), []);
  first.done();
  second.done();
  assert.equal(rows(one, 'project_specialist'), 1);
  for (const table of ['events', 'receipts', 'threads', 'project_usage', 'attachments'])
    assert.equal(rows(one, table), 0, table);
});

test('forgetting keeps an empty tombstone whose version still rejects the old profile', (ctx) => {
  const { dir, open } = fixture(ctx);
  const file = join(dir, 'project.sqlite');
  const store = open(file);
  const saved = store.saveSpecialist({ version: 0, ...reviewer }, 1000);
  const gone = store.saveSpecialist({ version: saved.version, ...forgotten }, 2000);
  assert.deepEqual(gone, { version: 2, ...forgotten, updatedAt: 2000 });

  // A window still showing the profile, or one that never loaded it, cannot bring it back.
  assert.throws(() => store.saveSpecialist({ ...saved, name: 'Back again' }, 3000), stale);
  assert.throws(() => store.saveSpecialist({ version: 0, ...reviewer }, 3000), stale);
  store.done();

  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const kept = db.prepare('SELECT * FROM project_specialist').all();
    assert.equal(kept.length, 1);
    assert.equal(JSON.stringify(kept).includes(reviewer.name), false);
  } finally {
    db.close();
  }

  const again = open(file);
  assert.deepEqual(again.specialist(), gone);
  const fresh = again.saveSpecialist({ version: gone.version, ...reviewer, name: 'New start' }, 4000);
  assert.deepEqual(fresh, { version: 3, ...reviewer, name: 'New start', updatedAt: 4000 });
});

test('backup and restore carry the specialist, including a forgotten one', (ctx) => {
  const { dir, open } = fixture(ctx);
  const file = join(dir, 'project.sqlite');
  const store = open(file);
  const saved = store.saveSpecialist({ version: 0, ...reviewer }, 1000);

  // Taken while the project is open, so the profile is still in the write-ahead log.
  createBackup(file, join(dir, 'saved.backup'));
  const gone = store.saveSpecialist({ version: saved.version, ...forgotten }, 2000);
  createBackup(file, join(dir, 'forgotten.backup'));
  store.done();

  verifyBackup(join(dir, 'saved.backup'));
  restoreBackup(join(dir, 'saved.backup'), join(dir, 'saved.sqlite'));
  const restored = open(join(dir, 'saved.sqlite'));
  assert.deepEqual(restored.specialist(), saved);
  assert.throws(() => restored.saveSpecialist({ version: 0, ...reviewer }, 3000), stale);
  assert.equal(restored.saveSpecialist({ ...saved, name: 'After restore' }, 3000).version, 2);

  verifyBackup(join(dir, 'forgotten.backup'));
  restoreBackup(join(dir, 'forgotten.backup'), join(dir, 'forgotten.sqlite'));
  const empty = open(join(dir, 'forgotten.sqlite'));
  assert.deepEqual(empty.specialist(), gone);
  assert.throws(() => empty.saveSpecialist({ ...saved, name: 'Back again' }, 3000), stale);
});

test('a project and a backup from before specialists still open, back up and restore', (ctx) => {
  const { dir, open } = fixture(ctx);
  const file = join(dir, 'project.sqlite');
  open(file).done();
  sql(file, 'DROP TABLE project_specialist');

  createBackup(file, join(dir, 'old.backup'));
  verifyBackup(join(dir, 'old.backup'));
  restoreBackup(join(dir, 'old.backup'), join(dir, 'restored.sqlite'));
  for (const name of ['project.sqlite', 'restored.sqlite']) {
    const store = open(join(dir, name));
    assert.deepEqual(store.specialist(), none);
    assert.equal(store.saveSpecialist({ version: 0, ...reviewer }, 1000).version, 1);
    store.done();
    const db = new DatabaseSync(join(dir, name), { readOnly: true });
    try {
      assert.equal(Number(db.prepare('PRAGMA user_version').get()!.user_version), 1);
    } finally {
      db.close();
    }
  }
});

test('a backup refuses a specialist table that is not the one the store makes', (ctx) => {
  const { dir, open } = fixture(ctx);
  const loose = (columns: string, values: string) =>
    'DROP TABLE project_specialist;' +
    `CREATE TABLE project_specialist(${columns});` +
    `INSERT INTO project_specialist VALUES(${values});`;
  const shape =
    'id INTEGER PRIMARY KEY, enabled INTEGER, name TEXT, instructions TEXT, decision TEXT, ' +
    'version INTEGER, updated INTEGER';
  const cases: Record<string, string> = {
    columns: loose('id INTEGER PRIMARY KEY, enabled INTEGER, name TEXT, version INTEGER', "1, 1, 'n', 1"),
    extra: loose(shape + ', history TEXT', "1, 1, 'n', 'i', 'd', 1, 5, 'old'"),
    second: loose(shape, "2, 1, 'n', 'i', 'd', 1, 5"),
    flag: loose(shape, "1, 2, 'n', 'i', 'd', 1, 5"),
    blob: loose(shape.replace('instructions TEXT', 'instructions'), "1, 1, 'n', x'00', 'd', 1, 5"),
    missing: loose(shape, "1, 1, 'n', 'i', NULL, 1, 5"),
    version: loose(shape, "1, 1, 'n', 'i', 'd', 0, 5"),
    time: loose(shape.replace('updated INTEGER', 'updated'), "1, 1, 'n', 'i', 'd', 1, 'now'"),
  };
  for (const [name, statements] of Object.entries(cases)) {
    const file = join(dir, name + '.sqlite');
    open(file).done();
    sql(file, statements);
    assert.throws(
      () => createBackup(file, join(dir, name + '.backup')),
      (error) => error instanceof BackupError && /failed verification/.test(error.message),
      name,
    );
  }
});

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Thread } from '../packages/contracts/src/index.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { BackupError, createBackup, restoreBackup, verifyBackup } from '../packages/core/src/backup.ts';
import { Store } from '../packages/core/src/store.ts';
import { run } from '../scripts/backup.ts';

const marker = 'synthetic-prompt-marker-7f3a';

function folder(ctx: TestContext, name = 'hive-backup-') {
  const dir = mkdtempSync(join(tmpdir(), name));
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function thread(id: string, extra: Partial<Thread> = {}) {
  return {
    id,
    title: 'Thread ' + id,
    children: [],
    created: 1000,
    updated: 2000,
    status: 'sleeping',
    messages: [{ role: 'user', text: marker, at: 1000 }],
    queue: [],
    ...extra,
  } as unknown as Thread;
}

// A populated project database: a scheduled thread, a receipt and project notes.
function project(file: string) {
  const store = new Store(file);
  const scheduled = thread('t1', {
    reviewers: [],
    wakeAt: 9_000_000,
    schedule: { at: 9_000_000, prompt: marker, every: 3_600_000 },
  });
  store.write([scheduled], 'create', ['r1', 'create t1', '{"ok":true}']);
  store.saveContext({ enabled: false, notes: 'Use pnpm. Keep tests small.', version: 0 });
  return { store, scheduled };
}

// Pair any file with a manifest that matches its bytes, as a forger could.
function forge(file: string) {
  const bytes = readFileSync(file);
  writeFileSync(
    file + '.json',
    JSON.stringify({
      format: 'hive-project-backup',
      version: 1,
      created: new Date(0).toISOString(),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      schema: 3,
      threads: 1,
      receipts: 1,
      events: 1,
    }),
  );
}

function rejects(action: () => unknown, pattern: RegExp) {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof BackupError, String(error));
    assert.match(error.message, pattern);
    assert.ok(!error.message.includes(marker));
    return true;
  });
}

test('a backup taken beside a live write-ahead log restores threads, receipts, schedules and context', (ctx) => {
  const dir = folder(ctx);
  const db = join(dir, 'project.sqlite');
  const backup = join(dir, 'backup.hive');
  const { store, scheduled } = project(db);
  try {
    // The store is still open, so its latest commits live only in the log.
    assert.ok(statSync(db + '-wal').size > 0);
    const taken = createBackup(db, backup);
    assert.deepEqual(
      { schema: taken.schema, threads: taken.threads, receipts: taken.receipts, events: taken.events },
      { schema: 3, threads: 1, receipts: 1, events: 1 },
    );
    assert.equal(taken.bytes, statSync(backup).size);
    for (const suffix of ['-wal', '-shm', '-journal']) assert.equal(existsSync(backup + suffix), false);
    if (process.platform !== 'win32') {
      assert.equal(statSync(backup).mode & 0o777, 0o600);
      assert.equal(statSync(backup + '.json').mode & 0o777, 0o600);
    }
    assert.ok(!readFileSync(backup + '.json', 'utf8').includes(marker));

    // Work after the snapshot stays out of it, and the source keeps everything.
    store.write([thread('t2')], 'update');
    assert.equal(store.read().length, 2);
    assert.deepEqual(verifyBackup(backup), taken);

    const target = join(folder(ctx), 'restored.sqlite');
    const restored = restoreBackup(backup, target);
    assert.equal(restored.sha256, taken.sha256);
    assert.deepEqual(readFileSync(target), readFileSync(backup));
    if (process.platform !== 'win32') assert.equal(statSync(target).mode & 0o777, 0o600);
    assert.deepEqual(
      readdirSync(dir).sort(),
      [
        'backup.hive',
        'backup.hive.json',
        'project.sqlite',
        'project.sqlite-shm',
        'project.sqlite-wal',
      ].sort(),
    );

    const raw = new DatabaseSync(target, { readOnly: true });
    assert.equal(raw.prepare('PRAGMA user_version').get()!.user_version, 3);
    raw.close();
    const copy = new Store(target);
    try {
      assert.deepEqual(copy.read(), [scheduled]);
      assert.deepEqual(copy.read()[0].schedule, { at: 9_000_000, prompt: marker, every: 3_600_000 });
      assert.deepEqual({ ...copy.receipt('r1') }, { command: 'create t1', result: '{"ok":true}' });
      assert.deepEqual(copy.context(), { enabled: false, notes: 'Use pnpm. Keep tests small.', version: 1 });
      assert.equal(copy.revision, 1);
    } finally {
      copy.close();
    }
  } finally {
    store.close();
  }
});

test('backup and restore never replace an existing file', (ctx) => {
  const dir = folder(ctx);
  const db = join(dir, 'project.sqlite');
  project(db).store.close();
  const backup = join(dir, 'backup.hive');
  createBackup(db, backup);
  const before = readFileSync(backup);

  rejects(() => createBackup(db, backup), /already exists/);
  const occupied = join(dir, 'occupied');
  writeFileSync(occupied, 'keep me');
  rejects(() => createBackup(db, occupied), /already exists/);
  rejects(() => restoreBackup(backup, occupied), /already exists/);
  rejects(() => restoreBackup(backup, db), /already exists/);
  assert.equal(readFileSync(occupied, 'utf8'), 'keep me');
  assert.deepEqual(readFileSync(backup), before);

  // A manifest or SQLite journal left at the name is as bad as the file itself.
  writeFileSync(join(dir, 'second.hive.json'), '{}');
  rejects(() => createBackup(db, join(dir, 'second.hive')), /already exists/);
  writeFileSync(join(dir, 'fresh.sqlite-wal'), 'stale');
  rejects(() => restoreBackup(backup, join(dir, 'fresh.sqlite')), /already exists/);
  assert.equal(existsSync(join(dir, 'second.hive')), false);
  assert.equal(existsSync(join(dir, 'fresh.sqlite')), false);

  rejects(() => restoreBackup(backup, join(dir, 'missing', 'fresh.sqlite')), /folder does not exist/);
  rejects(() => createBackup(db, join(dir, 'missing', 'b.hive')), /folder does not exist/);
  rejects(() => createBackup(join(dir, 'absent.sqlite'), join(dir, 'b.hive')), /not found/);
  assert.equal(existsSync(join(dir, 'absent.sqlite')), false);
  assert.deepEqual(
    readdirSync(dir).filter((name) => name.endsWith('.partial')),
    [],
  );
});

test('damaged, incomplete and foreign backups are rejected before anything is restored', (ctx) => {
  const dir = folder(ctx);
  const db = join(dir, 'project.sqlite');
  const { store } = project(db);
  try {
    const good = join(dir, 'good.hive');
    createBackup(db, good);
    const target = join(dir, 'restored.sqlite');
    const refused = (file: string, pattern: RegExp) => {
      rejects(() => verifyBackup(file), pattern);
      rejects(() => restoreBackup(file, target), pattern);
      assert.equal(existsSync(target), false);
    };
    const variant = (name: string, withManifest = true) => {
      const file = join(dir, name);
      copyFileSync(good, file);
      if (withManifest) copyFileSync(good + '.json', file + '.json');
      return file;
    };
    const edited = (name: string, sql: string) => {
      const file = variant(name, false);
      const handle = new DatabaseSync(file);
      handle.exec(sql);
      handle.close();
      forge(file);
      return file;
    };

    refused(variant('no-manifest.hive', false), /manifest not found/);

    const flipped = variant('flipped.hive');
    const bytes = readFileSync(flipped);
    bytes[bytes.length - 1] ^= 0xff;
    writeFileSync(flipped, bytes);
    refused(flipped, /does not match its manifest/);

    const short = variant('short.hive');
    truncateSync(short, statSync(short).size - 4096);
    refused(short, /does not match its manifest/);

    // The same damage with a manifest rewritten to match still fails SQLite's own checks.
    const torn = variant('torn.hive', false);
    truncateSync(torn, statSync(torn).size - 4096);
    forge(torn);
    refused(torn, /failed verification/);

    const junk = join(dir, 'junk.hive');
    writeFileSync(junk, 'not a database '.repeat(400));
    forge(junk);
    refused(junk, /not a SQLite database/);

    // Copying the live file skips whatever is still in its write-ahead log.
    const raw = join(dir, 'raw-copy.hive');
    copyFileSync(db, raw);
    forge(raw);
    refused(raw, /raw copy of a live database/);

    refused(edited('future.hive', 'PRAGMA user_version=12'), /unknown Hive schema version 12/);
    refused(edited('blank.hive', 'PRAGMA user_version=0'), /unknown Hive schema version 0/);
    refused(
      edited('trigger.hive', 'CREATE TRIGGER extra AFTER INSERT ON threads BEGIN DELETE FROM receipts; END'),
      /unexpected trigger/,
    );
    refused(edited('table.hive', 'CREATE TABLE extra(x)'), /unexpected table/);
    refused(edited('missing.hive', 'DROP TABLE receipts'), /missing table receipts/);
    refused(edited('record.hive', "UPDATE threads SET data='{not json'"), /unreadable thread record/);
    refused(edited('counts.hive', "INSERT INTO receipts VALUES('r2','x','y')"), /receipts differs/);

    const journal = variant('journal.hive');
    writeFileSync(journal + '-wal', 'stale');
    refused(journal, /journal beside it/);

    const newer = variant('newer.hive');
    writeFileSync(
      newer + '.json',
      JSON.stringify({ ...JSON.parse(readFileSync(good + '.json', 'utf8')), version: 2 }),
    );
    refused(newer, /newer Hive/);

    if (process.platform !== 'win32') {
      const link = join(dir, 'link.hive');
      symlinkSync(good, link);
      copyFileSync(good + '.json', link + '.json');
      refused(link, /regular file/);
    }

    // The untouched backup still restores after all of that.
    restoreBackup(good, target);
    assert.deepEqual(readFileSync(target), readFileSync(good));
  } finally {
    store.close();
  }
});

test('the command line backs up the selected project only while Hive is stopped', (ctx) => {
  const root = folder(ctx, 'hive-backup-home-');
  const cwd = folder(ctx, 'hive-backup-project-');
  const out = folder(ctx, 'hive-backup-out-');
  const lines: string[] = [];
  const cli = (...args: string[]) => {
    lines.length = 0;
    return run(
      args,
      (line) => lines.push(line),
      (line) => lines.push(line),
    );
  };
  const said = () => lines.join('\n');

  const home = openHome(root);
  const selected = home.project(cwd);
  const other = home.project();
  home.close();
  const { store } = project(selected.db);
  store.close();
  const backup = join(out, 'backup.hive');
  const base = ['--home', root, '--project', cwd];

  assert.equal(cli('path', ...base), 0);
  assert.equal(lines[0], selected.db);

  // A running service holds the home. The tool waits its turn instead of racing it.
  const running = openHome(root);
  assert.equal(cli('backup', ...base, '--to', backup), 1);
  assert.match(said(), /running service/);
  assert.equal(existsSync(backup), false);
  running.close();

  assert.equal(cli('backup', '--home', root, '--to', backup), 1);
  assert.match(said(), /no database for this project/);
  assert.equal(existsSync(other.db), false);

  assert.equal(cli('backup', ...base, '--to', backup), 0);
  assert.match(said(), /1 threads, 1 receipts, 1 events/);
  assert.ok(!said().includes(marker));
  assert.equal(cli('backup', ...base, '--to', backup), 1);
  assert.match(said(), /already exists/);

  assert.equal(cli('verify', '--from', backup), 0);
  assert.match(said(), /intact/);

  const target = join(out, 'restored.sqlite');
  assert.equal(cli('restore', '--from', backup, '--to', target), 0);
  assert.ok(!said().includes(marker));
  const copy = new Store(target);
  assert.equal(copy.read()[0].schedule?.prompt, marker);
  copy.close();
  assert.equal(cli('restore', '--from', backup, '--to', target), 1);
  assert.match(said(), /already exists/);

  const flipped = readFileSync(backup);
  flipped[200] ^= 0xff;
  writeFileSync(backup, flipped);
  assert.equal(cli('verify', '--from', backup), 1);
  assert.match(said(), /does not match its manifest/);

  // Mistakes do not create homes, projects or files.
  const absent = join(out, 'no-home');
  assert.equal(cli('backup', '--home', absent, '--to', join(out, 'b.hive')), 1);
  assert.match(said(), /Hive home not found/);
  assert.equal(existsSync(absent), false);
  assert.equal(cli('backup', '--home', root, '--project', join(out, 'gone'), '--to', join(out, 'b.hive')), 1);
  assert.match(said(), /Project folder not found/);
  for (const args of [
    [],
    ['backup'],
    ['restore', '--from', backup],
    ['purge'],
    ['verify', '--to', backup],
    ['backup', '--force'],
  ])
    assert.equal(cli(...args), 2);
  assert.equal(cli('--help'), 0);
  assert.equal(existsSync(join(out, 'b.hive')), false);
});

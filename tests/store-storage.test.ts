import assert from 'node:assert/strict';
import { linkSync, lstatSync, mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Thread } from '../packages/contracts/src/index.ts';
import type { StoredFile } from '../packages/core/src/attachments.ts';
import { Store } from '../packages/core/src/store.ts';

function attachment(id: string, size: number): StoredFile {
  return {
    ref: { id, name: 'private.bin', marker: '[File 1]', size, type: 'application/octet-stream' },
    data: Buffer.alloc(size, 0xab),
  };
}

function thread(id: string, file?: StoredFile): Thread {
  return {
    id,
    title: 'Private project',
    provider: 'demo',
    created: 1,
    updated: 2,
    status: file ? 'queued' : 'stopped',
    children: [],
    messages: [],
    queue: file ? [{ id, at: 1, kind: 'chat', prompt: 'Private [File 1]', attachments: [file.ref] }] : [],
  };
}

function diskBytes(path: string) {
  return ['', '-wal', '-shm'].reduce(
    (sum, suffix) => sum + (lstatSync(path + suffix, { throwIfNoEntry: false })?.size ?? 0),
    0,
  );
}

for (const operation of ['write', 'receive', 'personal'] as const) {
  test(`a full database preserves the SQLite error and earlier data during ${operation}`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hive-page-limit-'));
    const filePath = join(dir, 'project.sqlite');
    let store = new Store(filePath);
    t.after(() => {
      store.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    });
    const saved = thread('saved');
    store.write([saved], 'create', ['original', 'create', saved.id]);
    const revision = store.revision;
    const context = store.context();
    // Limit this connection only. A real SQLITE_FULL can end the transaction
    // automatically, unlike a trigger that aborts a single statement.
    const db = store['db'];
    const pages = Number(db.prepare('PRAGMA page_count').get()!.page_count);
    db.exec('PRAGMA max_page_count=' + pages);
    const file = attachment('oversized', 256 * 1024);
    const next = thread('new', file);
    const attempt = () => {
      if (operation === 'write')
        store.write([next], 'create', ['retry', 'create', next.id], undefined, [file]);
      else if (operation === 'receive')
        store.receive([next], [{ ...file.ref, data: file.data }], store.schema, 3);
      else
        store.personalTransaction(() => store.saveContext({ ...context, notes: 'x'.repeat(file.ref.size) }));
    };
    assert.throws(attempt, { errcode: 13 });
    assert.equal(db.isTransaction, false);
    assert.deepEqual(store.read(), [saved]);
    assert.equal(store.revision, revision);
    assert.deepEqual(store.context(), context);
    assert.equal(store.receipt('original')?.result, saved.id);
    assert.equal(store.receipt('retry'), undefined);
    assert.equal(store.attachment(file.ref.id), undefined);
    store.close();
    store = new Store(filePath);
    assert.deepEqual(store.read(), [saved]);
    assert.equal(store.receipt('retry'), undefined);
    store.write([next], 'create', ['retry', 'create', next.id], undefined, [file]);
    assert.equal(store.receipt('retry')?.result, next.id);
    assert.equal(store.storage().attachmentCount, 1);
  });
}

test('a new family and its old rows commit together even when cleanup or attachment verification fails', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const file = attachment('incoming', 8);
  const old = thread('original', file);
  const replacement = thread('replacement', file);
  store.write([old], 'create', undefined, undefined, [file]);
  const revision = store.revision;
  const write = (next: StoredFile) =>
    store.write([replacement], 'create', undefined, undefined, [next], [old]);
  function unchanged() {
    assert.deepEqual(
      store.read().map((t) => t.id),
      [old.id],
    );
    assert.equal(store.revision, revision);
    assert.deepEqual(Buffer.from(store.attachment(file.ref.id)!.data), file.data);
  }
  assert.throws(() => write({ ...file, data: Buffer.alloc(8) }), /Attachment differs/);
  unchanged();
  assert.throws(() => write({ ...file, ref: { ...file.ref, type: 'image/png' } }), /Attachment differs/);
  unchanged();
  const db = store['db'];
  db.exec(
    "CREATE TRIGGER fail_cleanup BEFORE DELETE ON threads BEGIN SELECT RAISE(ABORT, 'test cleanup failure'); END",
  );
  assert.throws(() => write(file), /test cleanup failure/);
  unchanged();
  db.exec('DROP TRIGGER fail_cleanup');
  write(file);
  assert.deepEqual(
    store.read().map((t) => t.id),
    [replacement.id],
  );
  assert.deepEqual(Buffer.from(store.attachment(file.ref.id)!.data), file.data);
});

test('in-memory storage counts stored bytes once, including files shared by queued turns', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const empty = { databaseBytes: null, reusableBytes: 0, attachmentCount: 0, attachmentBytes: 0, threads: 0 };
  assert.deepEqual(store.storage(), empty);
  const file = attachment('shared-file-id', 137);
  const twins = [thread('one', file), thread('two', file)];
  store.write(twins, 'create', undefined, undefined, [file]);
  const revision = store.revision;
  const expected = { ...empty, attachmentCount: 1, attachmentBytes: 137, threads: 2 };
  assert.deepEqual(store.storage(), expected);
  assert.deepEqual(store.storage(), expected);
  assert.equal(store.revision, revision);
  assert.deepEqual(store.read(), twins);
  store.write([thread('one')], 'stop');
  assert.deepEqual(store.storage(), expected);
  store.write([thread('two')], 'stop');
  assert.deepEqual(store.storage(), { ...empty, threads: 2 });
});

test('storage includes SQLite sidecars and tracks freed and reused pages across restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-storage-'));
  const path = join(dir, 'private.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const large = attachment('large-file-id', 512 * 1024);
  const first = new Store(path);
  try {
    first.write([thread('one', large)], 'create', undefined, undefined, [large]);
    const bytes = diskBytes(path);
    assert.ok(bytes > lstatSync(path).size);
    assert.deepEqual(first.storage(), {
      databaseBytes: bytes,
      reusableBytes: 0,
      attachmentBytes: large.data.length,
      attachmentCount: 1,
      threads: 1,
    });
    assert.equal(diskBytes(path), bytes);
  } finally {
    first.close();
  }
  const second = new Store(path);
  try {
    assert.equal(second.storage().attachmentBytes, large.data.length);
    second.write([thread('one')], 'deleteQueued');
    const freed = second.storage();
    assert.equal(freed.attachmentBytes, 0);
    assert.equal(freed.attachmentCount, 0);
    assert.equal(freed.databaseBytes, diskBytes(path));
    assert.ok(freed.reusableBytes !== null && freed.reusableBytes > 0);
    const small = attachment('small-file-id', 128 * 1024);
    second.write([thread('one', small)], 'send', undefined, undefined, [small]);
    const reused = second.storage();
    assert.equal(reused.attachmentBytes, small.data.length);
    assert.equal(reused.attachmentCount, 1);
    assert.ok(reused.reusableBytes !== null && reused.reusableBytes < freed.reusableBytes);
  } finally {
    second.close();
  }
});

test('a linked database has unknown private size without hiding logical totals', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-storage-'));
  const path = join(dir, 'private.sqlite');
  const alias = join(dir, 'alias.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  function read(create = false) {
    const store = new Store(path);
    try {
      if (create) store.write([thread('one')], 'create');
      const report = store.storage();
      if (report.databaseBytes !== null) assert.equal(report.databaseBytes, diskBytes(path));
      return report;
    } finally {
      store.close();
    }
  }
  // Windows can deny link operations while SQLite has the database open.
  const before = read(true);
  assert.ok(before.databaseBytes);
  linkSync(path, alias);
  assert.deepEqual(read(), { ...before, databaseBytes: null });
  unlinkSync(alias);
  assert.ok(read().databaseBytes);
});

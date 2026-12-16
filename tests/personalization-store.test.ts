import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import type { Thread } from '../packages/contracts/src/index.ts';
import {
  BackupError,
  createBackup,
  manifestSuffix,
  restoreBackup,
  verifyBackup,
} from '../packages/core/src/backup.ts';
import { Store, type PersonalKind } from '../packages/core/src/store.ts';

const memory = { version: 1, enabled: true, items: [] };
const documents = {
  memory,
  models: { version: 1, enabled: false, rules: [] },
  specialists: { version: 1, items: [] },
  dictionary: { version: 1, entries: [] },
} satisfies Record<PersonalKind, unknown>;
const kinds = Object.keys(documents) as PersonalKind[];
const invalid = { message: 'Invalid personalization data.' };
const stale = { message: 'Personalization changed. Reload before saving.' };

function fixture(ctx: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-personal-'));
  const handles: (Store | DatabaseSync)[] = [];
  ctx.after(() => {
    for (const handle of handles) handle.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const file = (name = 'project') => join(dir, name + '.sqlite');
  function open(name?: string) {
    const store = new Store(file(name));
    handles.push(store);
    return store;
  }
  function database() {
    const db = new DatabaseSync(file());
    handles.push(db);
    return db;
  }
  return { open, database, file };
}

test('personal documents are independent per project and never create thread history', (ctx) => {
  const { open, database, file } = fixture(ctx);
  const store = open();
  const other = open('other');
  for (const kind of kinds) {
    assert.equal(store.personal(kind), undefined);
    store.savePersonal(kind, 0, documents[kind]);
    assert.deepEqual(store.personal(kind), documents[kind]);
    assert.equal(other.personal(kind), undefined);
  }
  const db = database();
  const table = db.prepare("SELECT strict FROM pragma_table_list WHERE name='project_personal'").get();
  assert.equal(table?.strict, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM project_personal').get()!.n, 4);
  assert.equal(store.revision, 0);
  for (const table of [
    'threads',
    'receipts',
    'events',
    'project_specialist',
    'project_context',
    'project_agent_library',
    'project_usage',
    'attachments',
  ])
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, 0);
  const backup = createBackup(file(), file('backup'));
  assert.equal(backup.schema, 1);
  assert.deepEqual(verifyBackup(backup.file), backup);
  restoreBackup(backup.file, file('restored'));
  const restored = open('restored');
  for (const kind of kinds) assert.deepEqual(restored.personal(kind), documents[kind]);
});

test('only the first writer can advance a document from each version, including zero', (ctx) => {
  const { open, file } = fixture(ctx);
  const left = open();
  const right = open();
  const disabled = { ...memory, version: 2, enabled: false };
  assert.throws(() => right.savePersonal('memory', 1, disabled), stale);
  left.savePersonal('memory', 0, memory);
  assert.throws(() => right.savePersonal('memory', 0, memory), stale);
  right.savePersonal('memory', 1, disabled);
  assert.throws(() => left.savePersonal('memory', 1, { ...memory, version: 2 }), stale);
  assert.deepEqual(left.personal('memory'), disabled);
  createBackup(file(), file('backup'));
  restoreBackup(file('backup'), file('restored'));
  const restored = open('restored');
  assert.deepEqual(restored.personal('memory'), disabled);
  assert.throws(() => restored.savePersonal('memory', 0, memory), stale);
  restored.savePersonal('memory', 2, { ...memory, version: 3 });
  assert.deepEqual(restored.personal('memory'), { ...memory, version: 3 });
});

test('invalid kinds, versions and documents fail without exposing or writing private data', (ctx) => {
  const { open, database } = fixture(ctx);
  const store = open();
  const unknown = 'private-marker' as PersonalKind;
  assert.throws(() => store.personal(unknown), invalid);
  assert.throws(() => store.savePersonal(unknown, 0, memory), invalid);
  for (const version of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])
    assert.throws(() => store.savePersonal('memory', version, { ...memory, version: version + 1 }), invalid);
  for (const next of [
    null,
    documents.models,
    { ...memory, version: '1' },
    { ...memory, version: 2 },
    { ...memory, items: ['private-marker'] },
  ])
    assert.throws(() => store.savePersonal('memory', 0, next), invalid);
  const insert = database().prepare('INSERT INTO project_personal VALUES(?, ?, ?)');
  assert.throws(() => insert.run(unknown, 1, JSON.stringify(memory)));
  assert.throws(() => insert.run('memory', 0, JSON.stringify(memory)));
  assert.throws(() => insert.run('memory', 1, 'é'.repeat(128 * 1024 + 1)));
  assert.equal(store.personal('memory'), undefined);
});

test('old databases and backups without the optional table start with no documents', (ctx) => {
  const { open, database, file } = fixture(ctx);
  new Store(file()).close();
  database().exec('DROP TABLE project_personal');
  assert.equal(createBackup(file(), file('legacy')).schema, 1);
  restoreBackup(file('legacy'), file('restored'));
  for (const store of [open(), open('restored')]) {
    for (const kind of kinds) assert.equal(store.personal(kind), undefined);
    store.savePersonal('memory', 0, memory);
  }
  assert.equal(createBackup(file(), file('new')).schema, 1);
});

test('reads and snapshots reject corrupt, mismatched or non-normalized documents privately', (ctx) => {
  const { open, database, file } = fixture(ctx);
  const store = open();
  const db = database();
  const write = db.prepare("INSERT OR REPLACE INTO project_personal VALUES('memory', 1, ?)");
  for (const data of [
    'private-marker',
    JSON.stringify({ ...memory, version: 2 }),
    JSON.stringify(documents.dictionary),
    JSON.stringify(memory) + ' ',
    '{"version":1,"enabled":false,"enabled":true,"items":[]}',
  ]) {
    write.run(data);
    assert.throws(() => store.personal('memory'), invalid);
    assert.throws(() => createBackup(file(), file('bad')), {
      message: 'New backup failed verification: invalid personalization data',
    });
  }
  db.exec('ALTER TABLE project_personal ADD COLUMN history TEXT');
  assert.throws(() => createBackup(file(), file('bad')), /unexpected columns in project_personal/);
});

test('a matching manifest cannot authorize restoring an invalid document', (ctx) => {
  const { open, file } = fixture(ctx);
  open().savePersonal('memory', 0, memory);
  const backup = file('backup');
  createBackup(file(), backup);
  const db = new DatabaseSync(backup);
  try {
    db.exec("UPDATE project_personal SET data='private-marker'");
  } finally {
    db.close();
  }
  const bytes = readFileSync(backup);
  const manifest = JSON.parse(readFileSync(backup + manifestSuffix, 'utf8'));
  manifest.sha256 = createHash('sha256').update(bytes).digest('hex');
  manifest.bytes = bytes.length;
  writeFileSync(backup + manifestSuffix, JSON.stringify(manifest));
  const refused = { message: 'Backup failed verification: invalid personalization data' };
  assert.throws(() => verifyBackup(backup), refused);
  assert.throws(() => restoreBackup(backup, file('restored')), refused);
  assert.equal(existsSync(file('restored')), false);
});

test('a stale second document rolls back both changes when forgetting a specialist', (ctx) => {
  const { open } = fixture(ctx);
  const store = open();
  const reader = open();
  store.savePersonal('memory', 0, memory);
  const forget = (version: number) =>
    store.personalTransaction(() => {
      store.savePersonal('specialists', 0, documents.specialists);
      store.savePersonal('memory', version, { ...memory, version: version + 1 });
      return store.personal('memory');
    });
  assert.throws(() => forget(0), stale);
  assert.equal(reader.personal('specialists'), undefined);
  assert.deepEqual(reader.personal('memory'), memory);
  assert.deepEqual(forget(1), { ...memory, version: 2 });
  assert.deepEqual(reader.personal('specialists'), documents.specialists);
  assert.deepEqual(reader.personal('memory'), { ...memory, version: 2 });
});

test('thread grants upgrade any write to schema 11 atomically and never downgrade', (ctx) => {
  const { open, database, file } = fixture(ctx);
  const store = open();
  const db = database();
  const version = () => db.prepare('PRAGMA user_version').get()!.user_version;
  const plain: Thread = {
    id: randomUUID(),
    title: 'A task',
    provider: 'demo',
    created: 1,
    updated: 2,
    status: 'queued',
    children: [],
    messages: [],
    queue: [{ id: randomUUID(), prompt: 'Review', at: 2, kind: 'chat' }],
  };
  const granted: Thread = {
    ...plain,
    personal: { profile: { id: randomUUID(), revision: 1, access: 'ask', maxAgents: 0, memory: true } },
  };
  const receipt: [string, string, string] = ['duplicate', 'command', '{}'];
  store.write([plain], 'create', receipt);
  assert.equal(version(), 1);
  assert.throws(() => store.write([granted], 'update', receipt));
  assert.equal(version(), 1);
  assert.deepEqual(store.read(), [plain]);
  store.write([granted, { ...plain, id: randomUUID(), pairedRound: randomUUID() }], 'update');
  assert.equal(version(), 11);
  assert.equal(createBackup(file(), file('backup')).schema, 11);
  assert.equal(restoreBackup(file('backup'), file('restored')).schema, 11);
  assert.deepEqual(
    open('restored')
      .read()
      .find((t) => t.id === granted.id),
    granted,
  );
  store.write([plain], 'create');
  assert.equal(version(), 11);
  store.write([{ ...plain, personal: { skip: true } }], 'send');
  db.exec('PRAGMA user_version=10');
  assert.throws(() => createBackup(file(), file('downgraded')), BackupError);
  const queued: Thread = {
    ...plain,
    provider: 'codex',
    queue: [
      {
        ...plain.queue[0],
        recall: { provider: 'codex', items: [{ id: randomUUID(), revision: 1, scope: 'project' }] },
      },
    ],
  };
  store.write([queued], 'retry');
  assert.equal(version(), 11);
  db.exec('PRAGMA user_version=10');
  assert.throws(() => createBackup(file(), file('downgraded')), /thread grants require schema 11/);
});

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { agentLibrarySchema } from '../packages/contracts/src/agent-library.ts';
import {
  BackupError,
  createBackup,
  manifestSuffix,
  restoreBackup,
  verifyBackup,
} from '../packages/core/src/backup.ts';
import { Store } from '../packages/core/src/store.ts';

const empty = { version: 0, roles: [] };
const docs = { name: 'Docs', focus: 'Check the examples.' };
const ux = { name: 'UX', focus: 'Review keyboard navigation.' };
const stale = { message: 'Agent library changed. Reload before saving.' };
const secret = 'sk-' + 'abcd'.repeat(5);

function fixture(ctx: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-agent-library-'));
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
  return { file, open, database };
}

test('library accepts only bounded, unique, single-line roles with no execution settings', (ctx) => {
  const { open } = fixture(ctx);
  const store = open();
  const full = Array.from({ length: 24 }, (_, i) => ({
    name: String(i).padStart(40, 'a'),
    focus: 'b'.repeat(160),
  }));
  const invalid = [
    { ...empty, version: -1 },
    { ...empty, version: 1.1 },
    { ...empty, accountId: 'other' },
    { version: 0, roles: [...full, docs] },
    { version: 0, roles: [docs, { ...ux, name: ' DOCS ' }] },
    ...[
      { ...docs, name: ' ' },
      { ...docs, name: 'a'.repeat(41) },
      { ...docs, name: 'A\u200bB' },
      { ...docs, focus: '' },
      { ...docs, focus: 'b'.repeat(161) },
      { ...docs, focus: 'one\ntwo' },
      { ...docs, focus: 'one\u2028two' },
      { ...docs, focus: 'one\0two' },
      { ...docs, provider: 'demo' },
      { ...docs, model: 'custom' },
      { ...docs, permission: 'auto' },
    ].map((role) => ({ version: 0, roles: [role] })),
  ];
  for (const input of invalid) {
    assert.equal(agentLibrarySchema.safeParse(input).success, false);
    assert.throws(() => store.saveAgentLibrary(input), { message: 'Invalid agent library.' });
  }
  assert.deepEqual(store.agentLibrary(), empty);
  assert.deepEqual(store.saveAgentLibrary({ version: 0, roles: full }), { version: 1, roles: full });
});

test('the store rejects credentials in either field without echoing or saving them', (ctx) => {
  const { open } = fixture(ctx);
  const store = open();
  const initial = store.saveAgentLibrary({ version: 0, roles: [ux] });
  for (const text of [secret, 'password=example', 'Bearer ' + 'a'.repeat(20)]) {
    for (const role of [
      { ...docs, name: text },
      { ...docs, focus: text },
    ])
      assert.throws(() => store.saveAgentLibrary({ version: 1, roles: [role] }), {
        message: 'Remove secrets from agent roles before saving.',
      });
  }
  assert.deepEqual(store.agentLibrary(), initial);
});

test('two windows cannot overwrite a change or resurrect deleted roles', (ctx) => {
  const { open } = fixture(ctx);
  const left = open();
  const right = open();
  assert.deepEqual(left.agentLibrary(), empty);
  assert.throws(() => right.saveAgentLibrary({ version: 1, roles: [ux] }), stale);
  const saved = left.saveAgentLibrary({ version: 0, roles: [ux, docs] });
  assert.throws(() => right.saveAgentLibrary(empty), stale);
  assert.deepEqual(right.agentLibrary(), saved);
  const edited = right.saveAgentLibrary({ version: saved.version, roles: [docs] });
  assert.throws(() => left.saveAgentLibrary(saved), stale);
  assert.deepEqual(left.agentLibrary(), { version: 2, roles: [docs] });
  const cleared = left.saveAgentLibrary({ version: edited.version, roles: [] });
  assert.deepEqual(cleared, { version: 3, roles: [] });
  assert.throws(() => right.saveAgentLibrary(edited), stale);
  assert.deepEqual(right.agentLibrary(), cleared);
});

test('each project keeps only its current roles outside threads, events and receipts', (ctx) => {
  const { open, file, database } = fixture(ctx);
  const store = new Store(file());
  try {
    const saved = store.saveAgentLibrary({
      version: 0,
      roles: [ux, { name: ' Docs ', focus: ' Check the examples. ' }],
    });
    assert.deepEqual(saved, { version: 1, roles: [ux, docs] });
    assert.deepEqual(open('another').agentLibrary(), empty);
    store.saveAgentLibrary({ version: saved.version, roles: [docs] });
    assert.equal(store.revision, 0);
    assert.deepEqual(store.read(), []);
  } finally {
    store.close();
  }
  assert.deepEqual(open().agentLibrary(), { version: 2, roles: [docs] });
  const db = database();
  assert.deepEqual(
    db
      .prepare('SELECT roles FROM project_agent_library')
      .all()
      .map((r) => r.roles),
    [JSON.stringify([docs])],
  );
  for (const table of ['threads', 'receipts', 'events', 'project_context', 'project_specialist'])
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, 0);
});

test('backup preserves role order and deletion versions without exposing text in the manifest', (ctx) => {
  const { open, file } = fixture(ctx);
  const store = open();
  for (const roles of [[ux, docs], []]) {
    const saved = store.saveAgentLibrary({ version: store.agentLibrary().version, roles });
    const backup = file('backup' + saved.version);
    const name = 'restored' + saved.version;
    createBackup(file(), backup);
    assert.equal(readFileSync(backup + manifestSuffix, 'utf8').includes(ux.focus), false);
    verifyBackup(backup);
    restoreBackup(backup, file(name));
    const restored = open(name);
    assert.deepEqual(restored.agentLibrary(), saved);
    assert.throws(() => restored.saveAgentLibrary(empty), stale);
  }
});

test('old databases and backups without the optional table start with an empty library', (ctx) => {
  const { open, file, database } = fixture(ctx);
  new Store(file()).close();
  database().exec('DROP TABLE project_agent_library');
  assert.equal(createBackup(file(), file('old')).schema, 1);
  restoreBackup(file('old'), file('restored'));
  for (const store of [open(), open('restored')]) {
    assert.deepEqual(store.agentLibrary(), empty);
    assert.equal(store.saveAgentLibrary({ version: 0, roles: [docs] }).version, 1);
  }
  assert.equal(createBackup(file(), file('new')).schema, 1);
});

test('invalid rows and credentials fail backup verification without leaking their contents', (ctx) => {
  const { open, file, database } = fixture(ctx);
  const store = open();
  const db = database();
  const write = db.prepare('INSERT OR REPLACE INTO project_agent_library VALUES(1, ?, ?)');
  for (const roles of [
    'broken JSON',
    JSON.stringify({ roles: [docs] }),
    JSON.stringify([docs, docs]),
    JSON.stringify([{ ...ux, focus: secret }]),
    JSON.stringify([{ ...docs, provider: 'demo' }]),
  ]) {
    write.run(1, roles);
    assert.throws(() => store.agentLibrary(), { message: 'Invalid agent library.' });
    assert.throws(() => createBackup(file(), file('bad')), {
      message: 'New backup failed verification: invalid agent library',
    });
  }
  write.run(0, '[]');
  assert.throws(() => createBackup(file(), file('bad')), BackupError);
  db.exec('ALTER TABLE project_agent_library ADD COLUMN history TEXT');
  assert.throws(() => createBackup(file(), file('bad')), /unexpected columns in project_agent_library/);
});

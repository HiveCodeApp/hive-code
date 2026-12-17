import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { bundledExtensions } from '../packages/extensions/src/bundled.ts';
import { parseManifest, type Manifest } from '../packages/extensions/src/manifest.ts';
import { openRegistry, type ExtensionBook } from '../packages/extensions/src/registry.ts';
import { signManifest } from '../packages/extensions/src/verification.ts';

const id = 'lab.memory';
function pairs(version = '1.0.0', activity = true, name = id): Manifest {
  return parseManifest({
    api: 1,
    id: name,
    version,
    author: 'Lab',
    name: 'Pulse',
    summary: 'Match shapes',
    kind: 'game',
    permissions: activity ? ['activity'] : [],
    game: { template: 'pairs', seed: 42, pairs: 6, palette: 'mint' },
  });
}

function workload(): Manifest {
  return parseManifest({
    api: 1,
    id,
    version: '2.0.0',
    author: 'Lab',
    name: 'Capacity',
    summary: 'Estimate parallel jobs',
    kind: 'workload',
    permissions: ['hardware'],
    workload: { template: 'parallel', cores: 2, memoryMiB: 512, diskMiB: 0, limit: 3 },
  });
}

function disk(ctx: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-extensions-'));
  const file = join(dir, 'extensions.sqlite');
  const handles: ReturnType<typeof openRegistry>[] = [];
  ctx.after(() => {
    for (const handle of handles) handle.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  function open(builtins: Manifest[] = [], disabled?: string[]) {
    const handle = openRegistry(file, builtins, disabled);
    handles.push(handle);
    return handle;
  }
  function inspect(work: (db: DatabaseSync) => void) {
    const db = new DatabaseSync(file);
    try {
      work(db);
    } finally {
      db.close();
    }
  }
  return { file, open, inspect };
}

test('custom extensions start disabled and only accept exact grants and strict actions', (ctx) => {
  const registry = openRegistry(':memory:', []);
  ctx.after(registry.close);
  const source = pairs();
  const installed = registry.apply({ kind: 'install', revision: 0, manifest: source });
  const expected = { manifest: pairs(), enabled: false, grants: [], bundled: false };
  assert.deepEqual(installed, { revision: 1, entries: [expected] });
  source.name = 'Changed';
  installed.entries[0].enabled = true;
  installed.entries[0].manifest.name = 'Changed';
  const enable = { kind: 'enable', revision: 1, id, grants: ['activity'] };
  for (const request of [
    null,
    { ...enable, revision: '1' },
    { ...enable, revision: 1.5 },
    { ...enable, revision: 2 },
    { ...enable, id: 'lab.unknown' },
    { ...enable, grants: [] },
    { ...enable, grants: ['activity', 'activity'] },
    { ...enable, grants: ['hardware'] },
    { ...enable, grants: ['activity', 'hardware'] },
    { ...enable, grants: ['approval'] },
    { ...enable, enabled: true },
    { ...enable, kind: 'disable' },
    { kind: 'execute', id, revision: 1 },
    { kind: 'rollback', id, revision: 1 },
    { kind: 'install', revision: 1, manifest: pairs() },
    { kind: 'install', revision: 1, manifest: { ...pairs(), id: 'hive.other' } },
    { kind: 'install', revision: 1, manifest: { ...pairs(), game: { template: 'bundled', game: 'roll' } } },
    { kind: 'install', revision: 1, manifest: { ...pairs(), command: 'private-marker' } },
  ]) {
    assert.throws(
      () => registry.apply(request),
      (error) => !String(error).includes('private-marker'),
    );
  }
  assert.deepEqual(registry.read(), { revision: 1, entries: [expected] });
  assert.deepEqual(registry.apply(enable).entries[0], { ...expected, enabled: true, grants: ['activity'] });
  assert.deepEqual(registry.apply({ kind: 'disable', revision: 2, id }).entries[0], expected);
  assert.deepEqual(registry.apply({ kind: 'uninstall', revision: 3, id }), { revision: 4, entries: [] });
  assert.deepEqual(registry.apply({ kind: 'install', revision: 4, manifest: pairs() }).entries[0], expected);
});

test('revocation persists across restarts and defeats stale writes on a second connection', (ctx) => {
  const { file, open, inspect } = disk(ctx);
  const left = open();
  const right = open();
  const beforeLeft = left.dataVersion();
  const beforeRight = right.dataVersion();
  left.apply({ kind: 'install', revision: 0, manifest: workload() });
  assert.equal(left.dataVersion(), beforeLeft);
  assert.notEqual(right.dataVersion(), beforeRight);
  assert.throws(() => right.apply({ kind: 'install', revision: 0, manifest: pairs() }), /Reload/);
  const enable = { kind: 'enable', revision: 1, id, grants: ['hardware'] };
  assert.equal(right.apply(enable).entries[0].enabled, true);
  assert.notEqual(left.dataVersion(), beforeLeft);
  assert.deepEqual(left.read().entries[0].grants, ['hardware']);
  const revoked = left.apply({ kind: 'disable', revision: 2, id });
  assert.throws(() => right.apply({ ...enable, revision: 2 }), /Reload/);
  assert.deepEqual(right.read(), revoked);
  assert.equal(revoked.entries[0].enabled, false);
  assert.deepEqual(revoked.entries[0].grants, []);
  left.close();
  left.close();
  right.close();
  assert.throws(left.read, /closed/);
  assert.throws(left.dataVersion, /closed/);
  assert.deepEqual(open().read(), revoked);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  inspect((db) => {
    assert.equal(
      db.prepare("SELECT strict FROM pragma_table_list WHERE name='extension_registry'").get()?.strict,
      1,
    );
    assert.throws(() =>
      db.exec('INSERT INTO extension_registry SELECT 2,revision,body,digest FROM extension_registry'),
    );
    assert.throws(() => db.exec('UPDATE extension_registry SET body=hex(zeroblob(140000))'));
  });
});

test('updates compare numeric versions and rollback never restores a permission that was dropped', (ctx) => {
  const registry = openRegistry(':memory:', []);
  ctx.after(registry.close);
  registry.apply({ kind: 'install', revision: 0, manifest: pairs('1.9.0') });
  registry.apply({ kind: 'enable', revision: 1, id, grants: ['activity'] });
  for (const manifest of [
    pairs('1.9.0'),
    pairs('1.8.99'),
    pairs('2.0.0', true, 'lab.other'),
    { ...pairs('2.0.0'), author: 'Other' },
    workload(),
  ])
    assert.throws(() => registry.apply({ kind: 'update', revision: 2, manifest }));
  const update = (revision: number, manifest: Manifest) =>
    registry.apply({ kind: 'update', revision, manifest }).entries[0];
  assert.equal(update(2, pairs('1.10.0')).enabled, true);
  const reduced = update(3, pairs('1.10.1', false));
  assert.equal(reduced.enabled, true);
  assert.deepEqual(reduced.grants, []);
  assert.deepEqual(reduced.previous, pairs('1.10.0'));
  const restored = registry.apply({ kind: 'rollback', revision: 4, id }).entries[0];
  assert.deepEqual(restored, { manifest: pairs('1.10.0'), enabled: false, grants: [], bundled: false });
  assert.throws(() => registry.apply({ kind: 'rollback', revision: 5, id }));
  update(5, pairs('2.0.0', false));
  registry.apply({ kind: 'enable', revision: 6, id, grants: [] });
  const expanded = update(7, pairs('2.0.1'));
  assert.equal(expanded.enabled, false);
  assert.deepEqual(expanded.grants, []);
  registry.apply({ kind: 'enable', revision: 8, id, grants: ['activity'] });
  registry.apply({ kind: 'disable', revision: 9, id });
  assert.equal(registry.apply({ kind: 'rollback', revision: 10, id }).entries[0].enabled, false);
});

test('updates pin the signing identity, including the unsigned state', (ctx) => {
  const registry = openRegistry(':memory:', []);
  ctx.after(registry.close);
  const publisher = generateKeyPairSync('ed25519').privateKey;
  const other = generateKeyPairSync('ed25519').privateKey;
  const first = signManifest(pairs(), publisher);
  const next = signManifest(pairs('1.0.1'), publisher);
  const forged = { ...first, name: 'Altered' };
  assert.throws(() => registry.apply({ kind: 'install', revision: 0, manifest: forged }));
  registry.apply({ kind: 'install', revision: 0, manifest: first });
  for (const manifest of [pairs('1.0.1'), signManifest(pairs('1.0.1'), other), { ...next, name: 'Altered' }])
    assert.throws(() => registry.apply({ kind: 'update', revision: 1, manifest }));
  const updated = registry.apply({ kind: 'update', revision: 1, manifest: next });
  assert.deepEqual(updated.entries[0].previous, first);
  assert.deepEqual(registry.read(), updated);
  registry.apply({ kind: 'uninstall', id, revision: 2 });
  registry.apply({ kind: 'install', revision: 3, manifest: pairs() });
  assert.throws(() => registry.apply({ kind: 'update', revision: 4, manifest: next }));
});

test('bundled defaults apply once, catalog changes invalidate older hosts, and grants never expand', (ctx) => {
  const { open } = disk(ctx);
  const roll = parseManifest({ ...pairs(), id: 'hive.roll', game: { template: 'bundled', game: 'roll' } });
  const quiet = pairs('1.0.0', false, 'hive.quiet');
  const optional = pairs('1.0.0', true, 'hive.optional');
  assert.throws(() => open([pairs()]));
  assert.throws(() => open([roll, roll]));
  const old = open([roll, quiet]);
  assert.deepEqual(old.read().entries[0], {
    manifest: roll,
    enabled: true,
    grants: ['activity'],
    bundled: true,
  });
  for (const kind of ['uninstall', 'rollback'])
    assert.throws(() => old.apply({ kind, revision: 0, id: roll.id }));
  for (const kind of ['install', 'update'])
    assert.throws(() => old.apply({ kind, revision: 0, manifest: { ...roll, version: '2.0.0' } }));
  old.apply({ kind: 'disable', revision: 0, id: roll.id });
  old.apply({ kind: 'install', revision: 1, manifest: pairs() });
  const updated = [{ ...roll, version: '2.0.0' }, pairs('2.0.0', true, quiet.id), optional];
  const current = open(updated, [optional.id]);
  const book = current.read();
  assert.equal(book.revision, 3);
  assert.deepEqual(
    book.entries.map((e) => e.manifest),
    [...updated, pairs()],
  );
  assert.ok(book.entries.every((e) => !e.enabled && e.grants.length === 0));
  assert.throws(old.read, /Reload/);
  assert.throws(() => old.apply({ kind: 'disable', revision: 3, id }), /Reload/);
  assert.deepEqual(open(updated).read(), book);
  const enabled = current.apply({ kind: 'enable', id: optional.id, revision: 3, grants: ['activity'] });
  assert.deepEqual(open(updated, [optional.id]).read(), enabled);
  const removed = open([optional]).read();
  assert.deepEqual(
    removed.entries.map((e) => e.manifest.id),
    [optional.id, id],
  );
  assert.equal(removed.entries[0].enabled, true);
});

test('upgrading a saved Arcade catalog retires old games without losing grants or custom games', (ctx) => {
  const { open, inspect } = disk(ctx);
  const aim = bundledExtensions.find((m) => m.id === 'hive.aim-relay')!;
  const registry = open([aim]);
  registry.apply({ kind: 'disable', revision: 0, id: aim.id });
  const book = registry.apply({ kind: 'install', revision: 1, manifest: pairs() });
  registry.close();
  const retired = Object.entries({
    stratos: 'hive.stratos',
    midway: 'hive.midway-magic',
    tokenwild: 'hive.tokenwild',
    survival: 'hive.swarm-survival',
  }).map(([game, id]) => ({
    manifest: { ...book.entries[0].manifest, id, game: { template: 'bundled', game } },
    enabled: true,
    grants: ['activity'],
    bundled: true,
  }));
  const body = JSON.stringify({ revision: 2, entries: [...retired, ...book.entries] });
  inspect((db) =>
    db
      .prepare('UPDATE extension_registry SET body=?, digest=?')
      .run(body, createHash('sha256').update(body).digest('hex')),
  );
  const upgraded = open([aim]).read();
  assert.deepEqual(upgraded, { ...book, revision: 3 });
  assert.deepEqual(open([aim]).read(), upgraded);
  for (const entry of retired) assert.throws(() => parseManifest(entry.manifest));
});

test('only custom installations count toward the limit, and uninstall frees one slot', (ctx) => {
  const registry = openRegistry(':memory:', [pairs('1.0.0', true, 'hive.game')]);
  ctx.after(registry.close);
  for (let i = 0; i < 24; i++)
    registry.apply({ kind: 'install', revision: i, manifest: pairs('1.0.0', false, 'lab.game' + i) });
  assert.throws(() => registry.apply({ kind: 'install', revision: 24, manifest: pairs() }), /24/);
  registry.apply({ kind: 'uninstall', revision: 24, id: 'lab.game1' });
  assert.equal(registry.apply({ kind: 'install', revision: 25, manifest: pairs() }).entries.length, 25);
});

test('unexpected schemas and damaged files are refused without resetting or exposing them', (ctx) => {
  const { open, file, inspect } = disk(ctx);
  const marker = 'private-marker';
  writeFileSync(file, marker);
  assert.throws(() => open(), /unavailable/);
  assert.equal(readFileSync(file, 'utf8'), marker);
  writeFileSync(file, '');
  const registry = open();
  inspect((db) => db.exec('PRAGMA user_version=99'));
  assert.throws(registry.read, /unavailable/);
  assert.throws(() => open(), /unavailable/);
  inspect((db) => {
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 99);
    db.exec('PRAGMA user_version=1; CREATE TABLE unexpected(value TEXT)');
    db.prepare('INSERT INTO unexpected VALUES (?)').run(marker);
  });
  assert.throws(() => registry.apply({ kind: 'install', revision: 0, manifest: pairs() }), /unavailable/);
  assert.throws(() => open(), /unavailable/);
  inspect((db) => assert.equal(db.prepare('SELECT value FROM unexpected').get()?.value, marker));
});

test('stored snapshots revalidate signatures, grants, history and revision before use', (ctx) => {
  const { open, inspect } = disk(ctx);
  const registry = open();
  const key = generateKeyPairSync('ed25519').privateKey;
  registry.apply({ kind: 'install', revision: 0, manifest: signManifest(pairs(), key) });
  const book = registry.apply({ kind: 'update', revision: 1, manifest: signManifest(pairs('1.0.1'), key) });
  function corrupt(edit: (copy: ExtensionBook) => void) {
    const copy = structuredClone(book);
    edit(copy);
    const body = JSON.stringify(copy);
    inspect((db) => {
      db.prepare('UPDATE extension_registry SET body=?, digest=?').run(
        body,
        createHash('sha256').update(body).digest('hex'),
      );
    });
    assert.throws(registry.read);
    assert.throws(() => open());
    inspect((db) => assert.equal(db.prepare('SELECT body FROM extension_registry').get()?.body, body));
  }
  corrupt((b) => (b.entries[0].manifest.name = 'Changed'));
  corrupt((b) => (b.entries[0].previous!.name = 'Changed'));
  corrupt((b) => (b.entries[0].previous = pairs()));
  corrupt((b) => (b.entries[0].grants = ['activity']));
  corrupt((b) => (b.entries[0].bundled = true));
  corrupt((b) => b.entries.push(b.entries[0]));
  corrupt((b) => b.revision++);
  inspect((db) => db.exec('DELETE FROM extension_registry'));
  assert.throws(() => open(), /unavailable/);
});

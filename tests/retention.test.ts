import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRetention, type Retention } from '../apps/server/src/retention.ts';

const off: Retention = { auto: false, days: 7 };
const on: Retention = { auto: true, days: 60 };
const windows = process.platform === 'win32';

function fixture(t: TestContext) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'hive-retention-')));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(tmp, 'state');
  mkdirSync(root, { mode: 0o700 });
  const project = join(tmp, 'repo');
  const path = (name: string) => join(root, 'cleanup-' + createHash('sha256').update(name).digest('hex'));
  return { tmp, root, project, path, file: path(project), store: openRetention(root, project) };
}

test('only exact legacy flags are recognized and reads never create or rewrite state', (t) => {
  const { root, file, store } = fixture(t);
  assert.deepEqual(store.read(), off);
  assert.deepEqual(readdirSync(root), []);
  for (const raw of ['enabled', 'disabled', 'enabled\n', ' enabled', 'Enabled', 'enabled\0', '', 'true']) {
    writeFileSync(file, raw, { mode: 0o600 });
    assert.deepEqual(store.read(), { auto: raw === 'enabled', days: 7 });
    assert.equal(readFileSync(file, 'utf8'), raw);
  }
});

test('all retention windows survive restart without authorizing the legacy seven-day sweep', (t) => {
  const { root, project, file, store } = fixture(t);
  writeFileSync(file, 'enabled', { mode: 0o600 });
  for (const auto of [true, false]) {
    for (const days of [7, 14, 30, 60, 90] as const) {
      const next = { auto, days };
      assert.deepEqual(store.save(next), next);
      assert.notEqual(readFileSync(file, 'utf8'), 'enabled');
      assert.deepEqual(openRetention(root, project).read(), next);
    }
  }
  assert.equal(readdirSync(root).length, 1);
  if (!windows) assert.equal(lstatSync(file).mode & 0o777, 0o600);
  const before = lstatSync(file, { bigint: true });
  openRetention(root, project).save(on);
  assert.notEqual(before.ino, lstatSync(file, { bigint: true }).ino);
  assert.deepEqual(store.read(), on);
  rmSync(file);
  assert.deepEqual(store.read(), off);
});

test('projects do not share preferences, even if a policy file gets copied', (t) => {
  const { tmp, root, file, store, path } = fixture(t);
  const other = join(tmp, 'other');
  const second = openRetention(root, other);
  store.save(on);
  assert.deepEqual(second.read(), off);
  copyFileSync(file, path(other));
  assert.deepEqual(second.read(), off);
  second.save({ auto: false, days: 14 });
  assert.deepEqual(store.read(), on);
  assert.deepEqual(second.read(), { auto: false, days: 14 });
});

test('invalid saves leave the existing choice intact and ambiguous disk data disables cleanup', (t) => {
  const { file, store } = fixture(t);
  store.save(on);
  const raw = readFileSync(file, 'utf8');
  for (const invalid of [
    null,
    {},
    { days: 7 },
    { auto: true },
    { ...on, auto: 'true' },
    { ...on, days: '7' },
    { ...on, days: 1 },
    { ...on, days: 15 },
    { ...on, other: true },
  ]) {
    assert.throws(() => store.save(invalid as Retention));
    assert.equal(readFileSync(file, 'utf8'), raw);
  }
  for (const invalid of [
    'null',
    JSON.stringify(on),
    raw.slice(0, -1),
    raw.replace('"v":1', '"v":2'),
    raw.replace('"days":60', '"days":3'),
    raw.replace('"auto":true', '"auto":false,"auto":true'),
    raw.replace('"auto":true', '"auto":1'),
    raw.replace('{', '{"extra":true,'),
    raw + ' '.repeat(1024),
  ]) {
    writeFileSync(file, invalid);
    assert.equal(store.readValid(), undefined);
    assert.deepEqual(store.read(), off);
  }
  store.save(on);
  assert.deepEqual(store.read(), on);
});

test('a linked or non-file setting cannot opt in or be overwritten', (t) => {
  const { tmp, root, file, store } = fixture(t);
  const target = join(tmp, 'other');
  writeFileSync(target, 'enabled');
  const refused = () => {
    assert.deepEqual(store.read(), off);
    assert.throws(() => store.save(on));
    assert.equal(readFileSync(target, 'utf8'), 'enabled');
    assert.equal(readdirSync(root).length, 1);
  };
  linkSync(target, file);
  refused();
  assert.equal(lstatSync(target).nlink, 2);
  rmSync(file);
  if (!windows) {
    symlinkSync(target, file);
    refused();
    assert.ok(lstatSync(file).isSymbolicLink());
    rmSync(file);
  }
  mkdirSync(file);
  refused();
  assert.ok(lstatSync(file).isDirectory());
});

test('a replaced home or redirected state directory cannot supply an opt-in', (t) => {
  const { tmp, root, project, file, store } = fixture(t);
  store.save(on);
  const moved = join(tmp, 'moved');
  renameSync(root, moved);
  symlinkSync(moved, root, windows ? 'junction' : 'dir');
  const redirected = openRetention(root, project);
  assert.deepEqual(redirected.read(), off);
  assert.throws(() => redirected.save(off));
  assert.deepEqual(store.read(), off);
  assert.throws(() => store.save(off));
  rmSync(root);
  mkdirSync(root, { mode: 0o700 });
  writeFileSync(file, 'enabled', { mode: 0o600 });
  assert.deepEqual(store.read(), off);
  assert.throws(() => store.save(off));
  assert.equal(readFileSync(file, 'utf8'), 'enabled');
});

test('unsafe POSIX permissions disable cleanup', { skip: windows }, (t) => {
  const { root, file, store } = fixture(t);
  store.save(on);
  chmodSync(file, 0o666);
  assert.deepEqual(store.read(), off);
  assert.throws(() => store.save(on));
  chmodSync(file, 0o600);
  assert.deepEqual(store.read(), on);
  chmodSync(root, 0o777);
  assert.deepEqual(store.read(), off);
  assert.throws(() => store.save(on));
});

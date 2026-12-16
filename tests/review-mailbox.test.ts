import assert from 'node:assert/strict';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  maxReviewPacketBytes,
  openReviewMailbox,
  ReviewMailboxError,
} from '../packages/worker/src/review-mailbox.ts';

const id = '0123456789abcdef0123456789abcdef';
const other = 'fedcba9876543210fedcba9876543210';
const name = (transfer: string, lane: string, index: number) =>
  `hive-review-v1-${transfer}-${lane}-${String(index).padStart(2, '0')}.packet`;
const code = (expected: string) => (e: unknown) => e instanceof ReviewMailboxError && e.code === expected;

function setup(t: TestContext) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-mailbox-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const folder = mkdtempSync(join(base, 'shared-'));
  const state = mkdtempSync(join(base, 'state-'));
  const project = mkdtempSync(join(base, 'project-'));
  return { base, folder, state, project, box: openReviewMailbox(folder, [state, project]) };
}

test('packets use one predictable file per transfer, direction and step', (t) => {
  const h = setup(t);
  assert.equal(h.box.get(id, 'out', 0), null);
  h.box.put(id, 'out', 0, 'first');
  h.box.put(id, 'back', 0, 'reply');
  h.box.put(id, 'out', 63, 'last');
  h.box.put(other, 'out', 0, 'elsewhere');
  assert.deepEqual(readdirSync(h.folder).sort(), [
    name(id, 'back', 0),
    name(id, 'out', 0),
    name(id, 'out', 63),
    name(other, 'out', 0),
  ]);
  assert.equal(readFileSync(join(h.folder, name(id, 'out', 0)), 'utf8'), 'first');
  assert.equal(h.box.get(id, 'out', 0), 'first');
  assert.equal(h.box.get(id, 'back', 0), 'reply');
  assert.equal(h.box.get(id, 'out', 63), 'last');
  assert.equal(h.box.get(other, 'out', 0), 'elsewhere');
  assert.equal(h.box.get(id, 'back', 1), null);
  // A second handle on the same folder sees the same slots.
  assert.equal(openReviewMailbox(h.folder, []).get(id, 'back', 0), 'reply');
});

test('the same packet is idempotent and a different packet never replaces it', (t) => {
  const h = setup(t);
  const rival = openReviewMailbox(h.folder, [h.state]);
  h.box.put(id, 'out', 1, 'sealed-a');
  h.box.put(id, 'out', 1, 'sealed-a');
  rival.put(id, 'out', 1, 'sealed-a');
  assert.throws(() => rival.put(id, 'out', 1, 'sealed-b'), code('conflict'));
  assert.throws(() => h.box.put(id, 'out', 1, 'sealed-a '), code('conflict'));
  assert.equal(h.box.get(id, 'out', 1), 'sealed-a');
  assert.deepEqual(readdirSync(h.folder), [name(id, 'out', 1)]);
});

test('remove deletes only the expected packet', (t) => {
  const h = setup(t);
  assert.equal(h.box.remove(id, 'out', 2, 'mine'), false);
  h.box.put(id, 'out', 2, 'mine');
  h.box.put(id, 'back', 2, 'theirs');
  assert.equal(h.box.remove(id, 'out', 2, 'not mine'), false);
  assert.equal(h.box.remove(id, 'back', 2, 'mine'), false);
  assert.equal(h.box.get(id, 'out', 2), 'mine');
  assert.equal(h.box.remove(id, 'out', 2, 'mine'), true);
  assert.equal(h.box.remove(id, 'out', 2, 'mine'), false);
  assert.equal(h.box.get(id, 'out', 2), null);
  assert.equal(h.box.get(id, 'back', 2), 'theirs');
  // A removed step can be published again.
  h.box.put(id, 'out', 2, 'again');
  assert.equal(h.box.get(id, 'out', 2), 'again');
});

test('identifiers, lanes, steps and packets are validated before touching the folder', (t) => {
  const h = setup(t);
  const bad: [unknown, unknown, unknown][] = [
    [id.toUpperCase(), 'out', 0],
    [id.slice(1), 'out', 0],
    [id + '0', 'out', 0],
    [`../${id.slice(3)}`, 'out', 0],
    [id.slice(0, 31) + 'g', 'out', 0],
    [id, 'OUT', 0],
    [id, 'in', 0],
    [id, 'out/..', 0],
    [id, 'out', -1],
    [id, 'out', 64],
    [id, 'out', 1.5],
    [id, 'out', NaN],
    [id, 'out', '1'],
    [undefined, 'out', 0],
  ];
  for (const [transfer, lane, index] of bad) {
    const args = [transfer, lane, index] as [string, 'out', number];
    assert.throws(() => h.box.put(...args, 'packet'), code('invalid'));
    assert.throws(() => h.box.get(...args), code('invalid'));
    assert.throws(() => h.box.remove(...args, 'packet'), code('invalid'));
  }
  for (const packet of ['', '\ud800', 'a\udc00b', 'x'.repeat(maxReviewPacketBytes + 1), 7, null]) {
    assert.throws(() => h.box.put(id, 'out', 0, packet as string), code('invalid'));
    assert.throws(() => h.box.remove(id, 'out', 0, packet as string), code('invalid'));
  }
  // The limit counts UTF-8 bytes, not characters.
  assert.throws(() => h.box.put(id, 'out', 0, 'é'.repeat(maxReviewPacketBytes / 2 + 1)), code('invalid'));
  assert.deepEqual(readdirSync(h.folder), []);
  const largest = 'é'.repeat(maxReviewPacketBytes / 2);
  h.box.put(id, 'out', 0, largest);
  assert.equal(h.box.get(id, 'out', 0), largest);
  const text = '﻿paired 🐝 surrogates\r\n';
  h.box.put(id, 'out', 1, text);
  assert.equal(h.box.get(id, 'out', 1), text);
});

test('the folder must be an existing directory independent of every private path', (t) => {
  const h = setup(t);
  const nested = mkdtempSync(join(h.project, 'nested-'));
  const file = join(h.base, 'file');
  writeFileSync(file, 'x');
  const refused = (folder: unknown, paths: unknown = []) =>
    assert.throws(() => openReviewMailbox(folder as string, paths as string[]), code('unavailable'));
  refused('');
  refused('relative/folder');
  refused(undefined);
  refused(join(h.base, 'missing'));
  refused(file);
  refused(realpathSync.native(join(h.base, '..', '..')).split(/[\\/]/)[0] + '/');
  refused(process.platform === 'win32' ? '\\\\server\\share\\folder' : '//server/share/folder');
  refused(h.folder + '\n');
  // The folder may not be a private path, contain one or sit inside one.
  refused(h.project, [h.project]);
  refused(nested, [h.state, h.project]);
  refused(h.base, [h.state]);
  // Private paths that cannot be compared fail closed.
  refused(h.folder, [join(h.base, 'missing')]);
  refused(h.folder, ['relative']);
  refused(h.folder, 'not-a-list');
  // Independent temporary directories are accepted.
  openReviewMailbox(h.folder, [h.state, h.project, nested]).put(id, 'out', 0, 'ok');
});

test('symbolic links and junctions cannot stand in for the folder or its parents', (t) => {
  const h = setup(t);
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  const alias = join(h.base, 'alias');
  const child = mkdtempSync(join(h.folder, 'child-'));
  symlinkSync(h.folder, alias, kind);
  assert.throws(() => openReviewMailbox(alias, []), code('unavailable'));
  assert.throws(
    () => openReviewMailbox(join(alias, child.slice(h.folder.length + 1)), []),
    code('unavailable'),
  );
  // A private path reached through an alias is still compared by its real location.
  const hidden = join(h.base, 'hidden');
  symlinkSync(h.base, hidden, kind);
  assert.throws(() => openReviewMailbox(h.folder, [hidden]), code('unavailable'));

  // Swapping the folder for a link after opening stops every operation.
  h.box.put(id, 'out', 0, 'before');
  const moved = join(h.base, 'moved');
  renameSync(h.folder, moved);
  assert.throws(() => h.box.get(id, 'out', 0), code('unavailable'));
  symlinkSync(h.state, h.folder, kind);
  assert.throws(() => h.box.put(id, 'out', 1, 'after'), code('unavailable'));
  assert.throws(() => h.box.get(id, 'out', 0), code('unavailable'));
  assert.throws(() => h.box.remove(id, 'out', 0, 'before'), code('unavailable'));
  assert.deepEqual(readdirSync(h.state), []);
  assert.deepEqual(readdirSync(moved).sort(), [child.slice(h.folder.length + 1), name(id, 'out', 0)].sort());
});

test('only bounded regular files are read, replaced or removed', (t) => {
  const h = setup(t);
  const outside = join(h.base, 'outside');
  writeFileSync(outside, 'secret');
  const at = (index: number) => join(h.folder, name(id, 'out', index));
  const rejects = (index: number) => {
    assert.throws(() => h.box.get(id, 'out', index), code('invalid'));
    assert.throws(() => h.box.put(id, 'out', index, 'secret'), code('invalid'));
    assert.throws(() => h.box.remove(id, 'out', index, 'secret'), code('invalid'));
  };

  linkSync(outside, at(0));
  rejects(0);
  mkdirSync(at(1));
  rejects(1);
  writeFileSync(at(2), Buffer.alloc(maxReviewPacketBytes + 1, 0x61));
  rejects(2);
  if (process.platform !== 'win32') {
    symlinkSync(outside, at(3));
    rejects(3);
    symlinkSync(join(h.base, 'dangling'), at(4));
    rejects(4);
  }
  assert.equal(readFileSync(outside, 'utf8'), 'secret');

  // Bytes that are not UTF-8, and empty files, are never returned as packets.
  writeFileSync(at(5), Buffer.from([0x61, 0xff, 0xfe]));
  assert.throws(() => h.box.get(id, 'out', 5), code('invalid'));
  assert.throws(() => h.box.put(id, 'out', 5, 'a'), code('conflict'));
  assert.equal(h.box.remove(id, 'out', 5, 'a'), false);
  writeFileSync(at(6), '');
  assert.throws(() => h.box.get(id, 'out', 6), code('invalid'));
  assert.throws(() => h.box.put(id, 'out', 6, 'a'), code('conflict'));
  assert.equal(readFileSync(at(6), 'utf8'), '');
});

test('failures never reveal packet contents or leave staging files behind', (t) => {
  const h = setup(t);
  const packet = 'do-not-log-' + 'z'.repeat(64);
  h.box.put(id, 'out', 0, 'occupied');
  let seen: unknown;
  try {
    h.box.put(id, 'out', 0, packet);
  } catch (e) {
    seen = e;
  }
  assert.ok(seen instanceof ReviewMailboxError);
  for (const text of [seen.message, String(seen.stack), JSON.stringify(seen)]) {
    assert.ok(!text.includes(packet));
    assert.ok(!text.includes(h.folder));
  }
  assert.deepEqual(readdirSync(h.folder), [name(id, 'out', 0)]);
});

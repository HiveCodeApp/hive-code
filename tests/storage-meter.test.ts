import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { test, type TestContext } from 'node:test';
import { measureWorkspaces } from '../packages/worker/src/storage-meter.ts';

function fixture(t: TestContext) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-meter-')));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(base, 'worktree');
  mkdirSync(root);
  return { base, root };
}

test('workspace size counts logical bytes, preserving input order and returning only totals', async (t) => {
  const { base, root } = fixture(t);
  const empty = join(base, 'empty');
  mkdirSync(empty);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, '.git'), 'gitdir: elsewhere');
  writeFileSync(join(root, 'src', '私.txt'), 'hello 🐝');
  writeFileSync(join(root, 'src', 'zero'), '');
  assert.deepEqual(
    await measureWorkspaces([
      { id: 'b', path: root },
      { id: 'a', path: empty },
    ]),
    [
      { id: 'b', bytes: Buffer.byteLength('gitdir: elsewherehello 🐝'), partial: false },
      { id: 'a', bytes: 0, partial: false },
    ],
  );
});

test('workspace size skips metadata, dependencies, generated folders and caches', async (t) => {
  const { root } = fixture(t);
  for (const name of ['.git', 'node_modules', 'DIST', 'build', 'target', '.venv', '.cache', '__pycache__']) {
    const path = join(root, 'pkg', name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'huge'), 'excluded');
  }
  writeFileSync(join(root, 'pkg', 'source'), 'abc');
  assert.deepEqual(await measureWorkspaces([{ id: 'one', path: root }]), [
    { id: 'one', bytes: 3, partial: true },
  ]);
});

test('workspace size omits hard links, symlinks, junctions and linked ancestors', async (t) => {
  const { base, root } = fixture(t);
  const outside = join(base, 'sibling');
  const link = join(root, 'linked');
  mkdirSync(join(outside, 'inside'), { recursive: true });
  const file = join(outside, 'inside', 'private');
  writeFileSync(file, 'excluded');
  linkSync(file, join(root, 'shared'));
  writeFileSync(join(outside, 'inside', 'regular'), 'excluded');
  symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  if (process.platform !== 'win32') symlinkSync(file, join(root, 'alias'));
  writeFileSync(join(root, 'regular'), 'abc');
  assert.deepEqual(
    await measureWorkspaces([
      { id: 'one', path: root },
      { id: 'two', path: link },
      { id: 'three', path: join(link, 'inside') },
    ]),
    [
      { id: 'one', bytes: 3, partial: true },
      { id: 'two', bytes: 0, partial: true },
      { id: 'three', bytes: 0, partial: true },
    ],
  );
});

test('workspace size refuses unusable and unbounded roots without exposing paths or errors', async (t) => {
  const { root } = fixture(t);
  const file = join(root, 'private');
  writeFileSync(file, 'data');
  const paths = [file, join(root, 'missing'), '.', parse(root).root];
  const entries = paths.map((path, i) => ({ id: String(i), path }));
  assert.deepEqual(
    await measureWorkspaces(entries),
    entries.map(({ id }) => ({ id, bytes: 0, partial: true })),
  );
});

test('workspace size limits depth and the number of roots per call', async (t) => {
  const { root } = fixture(t);
  const deep = join(root, ...Array<string>(15).fill('nested'));
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'deep'), 'excluded');
  writeFileSync(join(root, 'top'), 'abc');
  assert.deepEqual(await measureWorkspaces([{ id: 'one', path: root }]), [
    { id: 'one', bytes: 3, partial: true },
  ]);

  const entries = Array.from({ length: 9 }, (_, i) => ({ id: String(i), path: deep }));
  assert.deepEqual(
    await measureWorkspaces(entries),
    entries.map(({ id }, i) => ({ id, bytes: i === 8 ? 0 : 8, partial: i === 8 })),
  );
});

test('workspace size stops on abort before or during a scan', async (t) => {
  const { root } = fixture(t);
  writeFileSync(join(root, 'file'), 'data');
  const entries = [{ id: 'one', path: root }];
  const expected = [{ id: 'one', bytes: 0, partial: true }];
  assert.deepEqual(await measureWorkspaces(entries, AbortSignal.abort()), expected);
  const controller = new AbortController();
  const pending = measureWorkspaces(entries, controller.signal);
  controller.abort();
  assert.deepEqual(await pending, expected);
});

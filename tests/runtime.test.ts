import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openHome, checkProject, turnLimit } from '../apps/server/src/runtime.ts';

test('only Hive scratch gets per-thread folders', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive home '));
  const home = openHome(dir);
  ctx.after(() => {
    home.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const scratch = home.project(home.scratch);
  const project = home.project(process.cwd());
  assert.equal(project.scratchWorkspace, undefined);
  const prepare = scratch.scratchWorkspace!;
  assert.throws(() => prepare('..'));
  const id = randomUUID();
  symlinkSync(home.root, join(home.scratch, id), 'junction');
  assert.throws(() => prepare(id));
});

test('scratch and project threads use the same configurable turn limit', () => {
  assert.equal(turnLimit(), Number(process.env.HIVE_LIMIT ?? 8));
  for (const n of [1, 8, 16, 32]) assert.equal(turnLimit(String(n)), n);
  for (const value of ['0', '33', '1.5', 'bad']) assert.throws(() => turnLimit(value));
});

test('Windows project validation respects path boundaries, drive roots and case', () => {
  const home = 'C:\\Users\\Owner',
    root = home + '\\AppData\\Local\\Hive\\state';
  const validate = (path: string) => checkProject(path, root, home, true);
  for (const path of [
    'C:\\',
    'C:\\USERS\\owner',
    root,
    root + '\\data',
    home + '\\APPDATA',
    'D:\\',
    'relative',
    '\\\\server\\share\\',
  ]) {
    assert.throws(() => validate(path));
  }
  for (const path of [
    root + '\\scratch',
    'C:\\Users\\Owner\\project',
    root + '-backup',
    'D:\\projects\\sample',
  ])
    validate(path);
});
test('private state is locked and project databases stay separate across restarts', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive home '));
  ctx.after(() => rmSync(dir, { force: true, recursive: true }));
  const home = openHome(dir);
  const first = home.project().db;
  try {
    assert.throws(() => openHome(dir), /already has/);
    assert.notEqual(first, home.project(process.cwd()).db);
  } finally {
    home.close();
  }
  const next = openHome(dir);
  try {
    assert.equal(first, next.project().db);
  } finally {
    next.close();
  }
});

test('a pending database restore blocks only its own home and releases the lock', (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive home '));
  ctx.after(() => rmSync(root, { force: true, recursive: true }));
  const marker = join(root, 'before-update.restore');
  mkdirSync(marker);
  assert.throws(() => openHome(root), /Recover.*before-update/);
  openHome(join(root, 'other')).close();
  rmSync(marker, { recursive: true });
  mkdirSync(join(root, 'before-update'));
  openHome(root).close();
});

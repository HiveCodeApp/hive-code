import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPortable } from '../scripts/portable-check.ts';

function fixture(ctx: TestContext) {
  const temp = mkdtempSync(join(tmpdir(), 'hive-portable-'));
  ctx.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));
  const runner = join(temp, 'runner');
  mkdirSync(runner);
  const root = join(temp, 'release', 'Hive-win32-x64');
  const file = (name: string) => join(root, name);
  mkdirSync(file('resources'), { recursive: true });
  mkdirSync(file('locales'));
  for (const name of [
    'Hive.exe',
    'LICENSE',
    'LICENSES.chromium.html',
    'chrome_100_percent.pak',
    'chrome_200_percent.pak',
    'd3dcompiler_47.dll',
    'dxcompiler.dll',
    'electron_wer.dll',
    'ffmpeg.dll',
    'icudtl.dat',
    'resources.pak',
    'snapshot_blob.bin',
    'v8_context_snapshot.bin',
    'version',
    'vk_swiftshader.dll',
    'vk_swiftshader_icd.json',
    'vulkan-1.dll',
    'resources/app.asar',
    'locales/en-US.pak',
    'locales/es-419.pak',
    'locales/fr.pak',
  ])
    writeFileSync(file(name), 'one');
  const check = (phase: 'before' | 'after') => checkPortable(phase, temp, runner);
  return { check, file, temp, runner, root };
}

test('the portable baseline stays outside the upload and permits identical archive replacement', (ctx) => {
  const { check, file, runner } = fixture(ctx);
  check('before');
  assert.deepEqual(readdirSync(runner), ['hive-portable.sha256']);
  assert.equal(statSync(join(runner, 'hive-portable.sha256')).size, 32);
  assert.throws(() => check('before'));
  unlinkSync(file('resources/app.asar'));
  writeFileSync(file('resources/app.asar'), 'one');
  check('after');
});

test('the portable check catches same-length changes, additions and deletions after tests', (ctx) => {
  const { check, file } = fixture(ctx);
  check('before');
  for (const name of ['Hive.exe', 'resources/app.asar', 'locales/fr.pak', 'LICENSE']) {
    writeFileSync(file(name), 'two');
    assert.throws(() => check('after'), /changed during Windows checks/);
    writeFileSync(file(name), 'one');
  }
  writeFileSync(file('locales/de.pak'), 'one');
  assert.throws(() => check('after'), /changed during Windows checks/);
  unlinkSync(file('locales/de.pak'));
  unlinkSync(file('locales/fr.pak'));
  assert.throws(() => check('after'), /changed during Windows checks/);
});

test('missing runtime, archive, fallback locale or license files fail before recording', (ctx) => {
  const { check, file, runner } = fixture(ctx);
  const required = [
    'Hive.exe',
    'resources/app.asar',
    'locales/en-US.pak',
    'LICENSE',
    'LICENSES.chromium.html',
  ];
  for (const name of required) {
    unlinkSync(file(name));
    assert.throws(() => check('before'));
    writeFileSync(file(name), 'one');
  }
  writeFileSync(file('resources/app.asar'), '');
  assert.throws(() => check('before'), /size/);
  assert.deepEqual(readdirSync(runner), []);
});

test('unexpected directories, hidden state and unpacked sidecars fail in both phases', (ctx) => {
  const { check, file } = fixture(ctx);
  for (const phase of ['before', 'after'] as const) {
    if (phase === 'after') check('before');
    for (const name of ['rollback-test', 'resources/.hive-stage-case', 'resources/app.asar.unpacked']) {
      mkdirSync(file(name));
      assert.throws(() => check(phase), /layout|resources/);
      rmSync(file(name), { recursive: true });
    }
    for (const name of ['.env.local', 'state.db', 'test.exe', 'locales/xx.pak', 'locales/extra.log']) {
      writeFileSync(file(name), 'fixture');
      assert.throws(() => check(phase), /layout|locales/);
      unlinkSync(file(name));
    }
  }
});

test('a required name cannot hide a directory, hard link or redirected resource tree', (ctx) => {
  const { check, file, temp } = fixture(ctx);
  const exe = file('Hive.exe');
  unlinkSync(exe);
  mkdirSync(exe);
  assert.throws(() => check('before'), /file type/);
  rmSync(exe, { recursive: true });
  linkSync(file('ffmpeg.dll'), exe);
  assert.throws(() => check('before'), /link/);
  unlinkSync(exe);
  writeFileSync(exe, 'one');
  const moved = join(temp, 'moved');
  renameSync(file('resources'), moved);
  symlinkSync(moved, file('resources'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => check('before'), /directory type/);
});

test('the inventory rejects an in-package baseline and redacts filesystem errors', (ctx) => {
  const { check, file, temp, root } = fixture(ctx);
  assert.throws(() => checkPortable('before', temp, root), /baseline location/);
  assert.throws(() => check('after'), { message: 'Could not access the portable inventory or baseline.' });
  rmSync(file('resources'), { recursive: true });
  assert.throws(() => check('before'), { message: 'Unexpected portable layout or missing runtime notices.' });
});

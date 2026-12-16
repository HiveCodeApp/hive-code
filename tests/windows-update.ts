// Run only on the disposable Windows build runner after packaging.
import { createPackageWithOptions } from '@electron/asar';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { ptyFiles } from '../scripts/archive-check.ts';
import { prepareInstall } from '../apps/desktop/src/install.ts';
if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') throw Error('Windows CI only');
const root = resolve('release/Hive-win32-x64');
const exe = join(root, 'Hive.exe');
const resources = join(root, 'resources');
const live = join(resources, 'app.asar');
const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const before = digest(live);
// Recreate the previous packager's layout. Stale native files must remain
// untouched for rollback and must not be loaded after installing the patch.
async function legacyLayout(temp: string) {
  const sidecar = live + '.unpacked';
  assert.ok(!existsSync(sidecar));
  const pristine = mkdtempSync(join(resources, '.hive-original-'));
  const original = join(pristine, 'app.asar');
  renameSync(live, original);
  try {
    await createPackageWithOptions(resolve('apps/desktop/dist'), live, { unpack: '**/{.**,**}/**/*.node' });
    assert.notEqual(digest(live), before);
    const old = ptyFiles
      .filter((name) => name.endsWith('.node'))
      .map((name) => join(sidecar, 'console-runtime/node_modules/node-pty', name));
    assert.equal(old.length, 2);
    for (const file of old) {
      assert.ok(existsSync(file));
      writeFileSync(file, 'old terminal');
    }
    await stage('install', original);
    execFileSync(exe, ['--hive-smoke', '--hive-terminal-smoke'], {
      env: { ...process.env, HIVE_SMOKE_ROOT: temp },
      stdio: 'ignore',
      windowsHide: true,
      timeout: 75000,
    });
    for (const file of old) assert.equal(readFileSync(file, 'utf8'), 'old terminal');
    console.log('Patched terminal works with stale native files from a previous version.');
  } finally {
    rmSync(sidecar, { recursive: true, force: true, maxRetries: 5 });
    if (!existsSync(live) || digest(live) !== before) renameSync(original, live);
    rmSync(pristine, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function stage(mode: 'bad-digest' | 'cancel' | 'install' | 'rollback', source = live) {
  console.log('Testing patch case', mode);
  const dir = mkdtempSync(join(resources, '.hive-stage-'));
  const archive = join(dir, 'patch.zip');
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Compress-Archive -LiteralPath $env:PACKAGE_FILE -DestinationPath $env:PACKAGE_ZIP',
    ],
    {
      env: { ...process.env, PACKAGE_FILE: source, PACKAGE_ZIP: archive },
      timeout: 60000,
    },
  );
  const app = mode === 'rollback' ? join(root, 'rollback-test', 'Hive.exe') : exe;
  // Use a cleanly failing test program, with a copy of the same layout.
  if (mode === 'rollback') {
    const { mkdirSync, copyFileSync } = await import('node:fs');
    mkdirSync(join(root, 'rollback-test', 'resources'), { recursive: true });
    writeFileSync(join(root, 'rollback-test', 'resources', 'app.asar'), 'original');
    copyFileSync(join(process.env.SystemRoot!, 'System32', 'where.exe'), app);
  }
  const parent = spawn(process.execPath, ['-e', 'setTimeout(()=>{},45000)'], { stdio: 'ignore' });
  try {
    const attempt = prepareInstall({
      dir,
      digest: mode === 'bad-digest' ? '0'.repeat(64) : digest(archive),
      exe: app,
      parent: parent.pid!,
      window: { x: 0, y: 0, width: 720, height: 540, maximized: false, dark: true },
      test: true,
      runtime: exe,
    });
    if (mode === 'bad-digest') await assert.rejects(attempt);
    else {
      const task = await attempt;
      if (mode === 'cancel') assert.equal(await task.cancel(), 2);
      else {
        await task.commit();
        assert.equal(existsSync(dir), true);
        parent.kill();
        assert.equal(await task.finished, mode === 'rollback' ? 5 : 0);
      }
    }
    if (mode === 'rollback') {
      assert.equal(readFileSync(join(root, 'rollback-test', 'resources', 'app.asar'), 'utf8'), 'original');
      rmSync(join(root, 'rollback-test'), { recursive: true, force: true });
    }
    assert.equal(digest(live), before);
    assert.equal(existsSync(dir), false);
  } finally {
    parent.kill();
  }
}
await stage('bad-digest');
await stage('cancel');
const temp = mkdtempSync(join(tmpdir(), 'hive-patched-terminal-'));
try {
  await legacyLayout(temp);
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
await stage('rollback');
console.log('Packaged Windows update checks passed');

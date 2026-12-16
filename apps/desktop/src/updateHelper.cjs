// Executed with -e under the packaged Node runtime, outside the archive being replaced.
const fs = require('node:fs'),
  path = require('node:path'),
  cp = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const {
  HIVE_PATCH_STAGE: dir,
  HIVE_PATCH_EXE: exe,
  HIVE_PATCH_PID: pid,
  HIVE_PATCH_TEST: test,
} = process.env;
const live = path.join(path.dirname(exe), 'resources', 'app.asar');
const backup = path.join(dir, 'previous.bin'),
  next = path.join(dir, 'next.bin');
// A blocked rollback or a missing replacement window needs manual recovery.
// Once a real project has opened, its data may require the newer application.
let keepPrevious = false;
async function cleanup() {
  const remove = (file) => fs.promises.rm(file, { recursive: true, force: true, maxRetries: 5 });
  if (!keepPrevious) return remove(dir);
  // Discard the download, temporary Electron runtime and smoke-test profile.
  const temporary = fs.readdirSync(dir).filter((name) => name !== path.basename(backup));
  await Promise.all(temporary.map((name) => remove(path.join(dir, name))));
}
const env = { ...process.env };
for (const key of Object.keys(env))
  if (key.startsWith('HIVE_PATCH_') || key === 'ELECTRON_RUN_AS_NODE' || key === 'ELECTRON_NO_ASAR')
    delete env[key];
// Use Windows' built-in zip reader, holding the same handle from digest check
// through extraction. The archive can provide exactly one fixed file.
const extract = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$file = [IO.File]::OpenRead('patch.zip')
try {
  $sha = [Security.Cryptography.SHA256]::Create()
  $digest = [BitConverter]::ToString($sha.ComputeHash($file)).Replace('-','').ToLowerInvariant()
  if ($digest -cne $env:HIVE_PATCH_HASH) { throw 'Bad archive' }
  $file.Position = 0
  $zip = [IO.Compression.ZipArchive]::new($file, [IO.Compression.ZipArchiveMode]::Read, $true)
  try {
    $entry = $zip.GetEntry('app.asar')
    if ($zip.Entries.Count -ne 1 -or !$entry -or $entry.Length -lt 1 -or $entry.Length -gt 536870912) { throw 'Invalid archive layout' }
    $dest = [IO.File]::Open('next.bin', [IO.FileMode]::CreateNew)
    try { $entry.Open().CopyTo($dest) } finally { $dest.Dispose() }
  } finally { $zip.Dispose() }
} finally { $file.Dispose() }
`.trim();

// A hard link reuses the installed Electron runtime without opening the live
// archive. Copy the archive itself: Windows locks even a second link to it.
function stageWindow() {
  const runtime = path.dirname(process.execPath);
  const root = path.join(dir, 'window');
  for (const folder of ['locales', 'resources']) fs.mkdirSync(path.join(root, folder), { recursive: true });
  function link(name) {
    const from = path.join(runtime, name),
      to = path.join(root, name);
    try {
      fs.linkSync(from, to);
    } catch {
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    }
  }
  link('Hive.exe');
  link('locales/en-US.pak');
  for (const name of fs.readdirSync(runtime)) if (/\.(dll|pak|dat|bin)$/i.test(name)) link(name);
  fs.copyFileSync(path.join(runtime, 'resources', 'app.asar'), path.join(root, 'resources', 'app.asar'));
  return path.join(root, 'Hive.exe');
}

const ipc = ['ignore', 'ignore', 'ignore', 'ipc'];
function waitForWindow(child, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(false), timeout);
    const ready = (message) => {
      if (message === 'hive-visible') finish(true);
    };
    const failed = () => finish(false);
    function finish(ok) {
      clearTimeout(timer);
      child.off('message', ready);
      child.off('exit', failed);
      child.off('error', failed);
      if (ok) resolve();
      else reject(Error('Hive window did not open'));
    }
    child.on('message', ready);
    child.once('exit', failed);
    child.once('error', failed);
  });
}
function running() {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
}
async function replace(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (attempt >= 24 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await delay(200);
    }
  }
}
async function install() {
  for (let i = 0; i < 600 && running(); i++) await delay(100);
  if (running()) return 3;
  let failed = false;
  try {
    fs.copyFileSync(live, backup, fs.constants.COPYFILE_EXCL);
    await replace(next, live);
    keepPrevious = true;
    const check = cp.spawnSync(exe, ['--hive-smoke'], {
      env: { ...env, HIVE_SMOKE_ROOT: dir },
      timeout: 75000,
      windowsHide: true,
      stdio: 'ignore',
    });
    if (check.status !== 0) throw Error('Startup failed');
  } catch (error) {
    failed = true;
    if (test === 'yes') console.error('Patch smoke:', error.message);
    if (keepPrevious) await replace(backup, live);
    keepPrevious = false;
    env.HIVE_PATCH_ROLLBACK = 'yes';
  }

  if (test !== 'yes' || !failed) {
    const child = cp.spawn(exe, test === 'yes' ? ['--hive-smoke'] : [], {
      detached: true,
      stdio: ipc,
      env: {
        ...env,
        HIVE_RESTORE_WINDOW: process.env.HIVE_PATCH_WINDOW,
        ...(test === 'yes' ? { HIVE_SMOKE_ROOT: dir } : {}),
      },
    });
    try {
      await waitForWindow(child, 60000);
      keepPrevious = false;
      if (!splash.connected) throw Error('Animation ended before the workspace was visible');
    } finally {
      if (child.connected) child.disconnect();
      if (test === 'yes' && child.pid && child.exitCode === null && child.signalCode === null)
        await new Promise((resolve) => child.once('exit', resolve));
      child.unref();
    }
  }
  return failed ? 5 : 0;
}

let splash;
async function main() {
  splash = cp.spawn(stageWindow(), ['--hive-update-window', '--lang=en-US'], {
    stdio: ipc,
    env: { ...env, HIVE_PATCH_WINDOW: process.env.HIVE_PATCH_WINDOW, HIVE_PATCH_TEST: test },
  });
  await waitForWindow(splash, 15000);
  const extraction = cp.spawnSync(
    process.env.HIVE_PATCH_PS,
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', extract],
    {
      cwd: dir,
      timeout: 30000,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...env, HIVE_PATCH_HASH: process.env.HIVE_PATCH_HASH },
    },
  );
  if (extraction.status !== 0) throw Error('Could not verify and extract patch');
  process.stdout.write('staged\n');
  let command = '';
  for await (const data of process.stdin) command += data;
  if (command.trim() !== 'commit') return 2;
  if (splash.exitCode !== null || !splash.connected) throw Error('Update window closed');
  process.stdout.write('committed\n');
  return install();
}
main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    if (test === 'yes') console.error(error);
    process.exitCode = 4;
  })
  .finally(async () => {
    if (splash?.connected) splash.disconnect();
    if (splash?.pid && splash.exitCode === null && splash.signalCode === null)
      await new Promise((resolve) => splash.once('exit', resolve));
    try {
      await cleanup();
    } catch (error) {
      if (test === 'yes') console.error(error);
    }
  });

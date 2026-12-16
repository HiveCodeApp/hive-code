// The service manager that the desktop app carries to a server, as one bundled file:
//   node service.mjs install | check | status | uninstall
// It needs no checkout, build tools or installed packages. See docs/always-on.md.
import { spawn } from 'node:child_process';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  symlinkSync,
} from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { basename, dirname, join, relative } from 'node:path';
import { openHome, restoreFolder } from '../apps/server/src/runtime.ts';
import {
  manifestFile,
  parseManifest,
  releaseFolder,
  releaseName,
  sha256,
  type ServerManifest,
} from '../apps/desktop/src/server-manifest.ts';
import {
  checkRecovery,
  chooseSettings,
  finds,
  lingerCommand,
  lockInstalls,
  logs,
  openService,
  programFolder,
  readPath,
  readPort,
  refusable,
  renderUnit,
  ServiceError,
  servicePath,
  thisHost,
  unitName,
} from './service-manager.ts';

/** Reads the manifest of a folder and checks that it holds exactly the files listed there. */
export function verifyPackage(folder: string) {
  let bytes: Buffer;
  let manifest: ServerManifest;
  try {
    bytes = readFileSync(join(folder, manifestFile));
    manifest = parseManifest(bytes);
    const found = readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => {
        if (!entry.isFile()) throw Error();
        return relative(folder, join(entry.parentPath, entry.name));
      });
    if (found.length !== Object.keys(manifest.files).length + 1) throw Error();
    for (const [path, hash] of Object.entries(manifest.files))
      if (sha256(readFileSync(join(folder, path))) !== hash) throw Error();
  } catch {
    throw new ServiceError('The copy of Hive on the server is incomplete or damaged. Nothing was changed.');
  }
  return { manifest, name: releaseName(manifest, bytes) };
}

/** Whether a program of this account listens there. Another account must never be sent the access key. */
function listens(port: number) {
  const address = '0100007F:' + port.toString(16).toUpperCase().padStart(4, '0');
  return readFileSync('/proc/net/tcp', 'utf8')
    .split('\n')
    .some((line) => {
      const [, local, , state, , , , uid] = line.trim().split(/\s+/);
      return local === address && state === '0A' && Number(uid) === process.getuid!();
    });
}

/** Asks the Hive on a port which version it is. Undefined while it doesn't answer, or is too old to say. */
async function identity(port: number, home: string) {
  try {
    if (!listens(port)) return;
    const origin = 'http://127.0.0.1:' + port;
    const unlocked = await fetch(origin + '/api/unlock', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(readFileSync(join(home, 'access'), 'utf8').trim()),
      signal: AbortSignal.timeout(5000),
    });
    const cookie = unlocked.headers.get('set-cookie')?.split(';')[0];
    if (!unlocked.ok || !cookie) return;
    const reply = await fetch(origin + '/api/host-info', {
      headers: { cookie },
      signal: AbortSignal.timeout(5000),
    });
    if (!reply.ok) return;
    const { api, build } = (await reply.json()) as { api?: unknown; build?: unknown };
    return { api: String(api), build: Number(build) };
  } catch {
    return;
  }
}

/** Hive's own one-line reason for not starting, from its output. */
const refusal = (output: string) => {
  const line = output
    .split('\n')
    .filter((text) => text.startsWith('Hive did not start. '))
    .at(-1);
  return line ? ' ' + line.slice(0, 400) : '';
};

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, 'close');
  return port;
}

/** Starts a version with an empty home of its own, so a broken one is found while the real Hive still runs. */
async function startCheck(folder: string, manifest: ServerManifest, root: string) {
  const home = mkdtempSync(join(root, 'check-'));
  const state = join(home, 'state');
  const port = await freePort();
  const child = spawn(process.execPath, [join(folder, 'hive.mjs')], {
    cwd: home,
    // No provider tools on this path. The check must not touch the owner's sign-ins.
    env: { HOME: home, PATH: home, HIVE_HOME: state, HIVE_PORT: String(port) },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let output = '';
  child.stderr.on('data', (chunk) => (output = (output + chunk).slice(-16384)));
  const ended = new Promise<void>((done) => {
    child.once('error', () => done());
    child.once('close', () => done());
  });
  let running = true;
  void ended.then(() => (running = false));
  // The child keeps this process alive, so a pause that lost its race must not.
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms).unref());
  try {
    for (let i = 0; i < 240 && running; i++) {
      await Promise.race([pause(250), ended]);
      const found = await identity(port, state);
      if (!found) continue;
      if (found.api === manifest.api && found.build === manifest.build) return;
      break;
    }
    throw new ServiceError(
      'The new Hive didn’t pass its start check on the server, so nothing was changed.' + refusal(output),
    );
  } finally {
    if (running) {
      child.kill();
      await Promise.race([ended, pause(10000)]);
      if (running) child.kill('SIGKILL');
      await ended;
    }
    rmSync(home, { recursive: true, force: true });
  }
}

const saved = 'before-update';
/** The databases a Hive home opens. A provider's own files in `profiles/` are not Hive's to copy. */
function databases(home: string) {
  if (!existsSync(home)) return [];
  // The lock only marks a home as in use. It holds no data.
  const names = readdirSync(home).filter((name) => name.endsWith('.sqlite') && name !== 'host-lock.sqlite');
  const workspaces = lstatSync(join(home, 'workspaces'), { throwIfNoEntry: false });
  if (workspaces && !workspaces.isDirectory()) throw Error('Expected a workspace folder');
  const ledger = 'workspaces/ownership.sqlite';
  return lstatSync(join(home, ledger), { throwIfNoEntry: false }) ? [...names, ledger] : names;
}
const sizeOf = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

const journals = ['-wal', '-journal'];
type Snapshot = { names: string[]; files: Map<string, number> };

function fileSize(path: string) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file && !file.isFile()) throw Error('Expected a database file');
  return file?.size;
}

/** Only copy into an empty private directory. Never infer a missing WAL is optional during restore. */
function copyFiles(from: string, to: string, files: Map<string, number>) {
  for (const [file, size] of files) {
    const source = join(from, file);
    const target = join(to, file);
    if (fileSize(source) !== size) throw Error('Incomplete database backup');
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    copyFileSync(source, target, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    if (fileSize(target) !== size) throw Error('Incomplete database copy');
  }
}

/** Inventory again after shutdown. A new project or a final commit can arrive during the start check. */
function backupDatabases(home: string): Snapshot | undefined {
  const names = databases(home);
  if (!names.length) return;
  const files = new Map<string, number>();
  for (const name of names) {
    for (const suffix of ['', ...journals]) {
      const size = fileSize(join(home, name + suffix));
      if (size !== undefined) files.set(name + suffix, size);
      else if (!suffix) throw Error('Missing database');
    }
  }
  const backup = join(home, saved);
  const replace = lstatSync(backup, { throwIfNoEntry: false });
  if (replace && !replace.isDirectory()) throw Error('Expected a backup folder');
  const stage = mkdtempSync(backup + '.next-');
  const previous = stage + '.previous';
  try {
    copyFiles(home, stage, files);
    if (replace) renameSync(backup, previous);
    try {
      renameSync(stage, backup);
    } catch (error) {
      if (replace) renameSync(previous, backup);
      throw error;
    }
    if (replace) rmSync(previous, { recursive: true, force: true });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return { names, files };
}

/** Stage the entire snapshot first. Keep both sets if the swap or its reversal fails. */
function restoreDatabases(home: string, snapshot: Snapshot) {
  const recovery = join(home, restoreFolder);
  const next = join(recovery, 'next');
  const failed = join(recovery, 'failed');
  mkdirSync(recovery, { mode: 0o700 });
  const backup = join(home, saved);
  if (!lstatSync(backup).isDirectory()) throw Error('Expected a backup folder');
  copyFiles(backup, next, snapshot.files);
  const moves: [string, string][] = [];
  function move(from: string, to: string) {
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    renameSync(from, to);
    moves.push([to, from]);
  }
  try {
    // Keep databases created by the failed version separate from the old version's data.
    const added = databases(home).filter((name) => !snapshot.files.has(name));
    const created = join(backup, 'created');
    if (added.length) mkdirSync(created, { mode: 0o700 });
    for (const name of [...snapshot.names, ...added]) {
      const dest = snapshot.files.has(name) ? failed : created;
      // The shared-memory index belongs to the current WAL. SQLite rebuilds it when it reopens.
      for (const suffix of ['', ...journals, '-shm']) {
        const file = name + suffix;
        const path = join(home, file);
        if (fileSize(path) !== undefined) move(path, join(dest, file));
      }
    }
    for (const file of snapshot.files.keys()) move(join(next, file), join(home, file));
  } catch (error) {
    for (const [from, to] of moves.reverse()) renameSync(from, to);
    throw error;
  }
  rmSync(recovery, { recursive: true });
}
/** Holds the home as a running Hive would. */
function withHome<T>(home: string, action: () => T) {
  const held = openHome(home);
  try {
    return action();
  } finally {
    held.close();
  }
}

type Installed = { port: number; home: string; warnings: string[]; linger?: string };

async function install(folder: string, checked: boolean): Promise<Installed> {
  const host = { ...thisHost(), booted: true };
  const { home, env } = host;
  const root = programFolder(home);
  const service = openService(host, '');
  const { installed, previous, systemctl } = service;
  service.check();
  const { manifest, name } = verifyPackage(folder);

  const settings = chooseSettings(env, previous, home);
  const port = readPort(settings.HIVE_PORT);
  const data = service.dataOf(settings);
  checkRecovery(data);
  // The desktop app finds the owner's tools with a login shell and passes them here. An
  // update keeps the folders the service already used, in case that shell finds fewer.
  const path = servicePath(
    [env.HIVE_TOOL_PATH || env.PATH, installed && readPath(installed)].filter(Boolean).join(':'),
    host.node,
    home,
    root,
  );
  const unit = renderUnit({
    node: host.node,
    script: join(root, 'current/hive.mjs'),
    path,
    settings,
    change: 'Install Hive again from the desktop app to change it.',
  });
  const before = service.show().ActiveState;
  // A service that keeps failing counts as running, so a failed update leaves it trying.
  const active = ['active', 'activating', 'reloading'].includes(before);
  if (!(before === 'active' && readPort(previous.HIVE_PORT) === port) && !(await host.free(port)))
    throw new ServiceError(
      `Port ${port} on the server is used by a program that isn’t the Hive service. Stop it, then try again.`,
    );

  if (!active && existsSync(data))
    try {
      withHome(data, () => {});
    } catch (error) {
      throw new ServiceError(
        `Hive’s folder on the server can’t be used. ${(error as Error).message}. (${data})`,
      );
    }

  const link = join(root, 'current');
  const linked = existsSync(link) ? basename(readlinkSync(link)) : undefined;
  const files = (release: string | undefined) => {
    try {
      return parseManifest(readFileSync(join(root, release!, manifestFile)));
    } catch {
      return;
    }
  };
  // The unit can also belong to a checkout, which leaves `current` as it was.
  const old = installed?.includes('/hive-app/current/hive.mjs') ? files(linked) : undefined;
  const running = active ? await identity(readPort(previous.HIVE_PORT), service.dataOf(previous)) : undefined;
  const newest = Math.max(running?.build ?? 0, old?.build ?? 0);
  if (manifest.build && newest > manifest.build)
    throw new ServiceError(
      `This server already has a newer Hive (build ${newest}). Update the app on this PC instead.`,
    );

  const warnings: string[] = [];
  if (!finds(path, 'git'))
    warnings.push('Git wasn’t found on the server. Install it, then install Hive again.');
  if (!finds(path, 'claude') && !finds(path, 'codex'))
    warnings.push(
      'Neither claude nor codex was found on the server, so only the demo will work. Install one there, then install Hive again.',
    );

  // The same service can't change a database in a new way.
  const same = old?.files['hive.mjs'] === manifest.files['hive.mjs'] && service.dataOf(previous) === data;
  let bytes = 0;
  if (!same)
    for (const name of databases(data))
      for (const suffix of ['', ...journals]) bytes += sizeOf(join(data, name + suffix));
  if (bytes) {
    const disk = statfsSync(data);
    const needed = bytes + 64 * 1024 * 1024;
    if (disk.bavail * disk.bsize < needed)
      throw new ServiceError(
        `The server needs ${Math.ceil(needed / 1024 / 1024)} MB of free disk space to copy Hive’s chats before the update. Nothing was changed.`,
      );
  }
  if (!checked) await startCheck(folder, manifest, root);

  const target = join(root, name);
  // By name, because a home can be reached through a link.
  if (basename(folder) !== name) {
    let usable = false;
    if (existsSync(target))
      try {
        verifyPackage(target);
        usable = true;
      } catch {
        renameSync(target, join(root, 'broken-' + Date.now()));
      }
    if (usable) rmSync(folder, { recursive: true, force: true });
    else renameSync(folder, target);
  }
  function point(release: string | undefined) {
    rmSync(link + '.next', { force: true });
    if (!release) return rmSync(link, { force: true });
    symlinkSync(release, link + '.next');
    renameSync(link + '.next', link);
  }

  // From here the switch runs to its end, even when the connection drops.
  for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const) process.on(signal, () => {});
  const stop = () => {
    if (!systemctl('stop', unitName).ok) return false;
    const state = service.show();
    return state.MainPID === '0' && ['inactive', 'failed'].includes(state.ActiveState);
  };
  const enabled = installed && systemctl('is-enabled', unitName).ok;
  if (installed && !stop())
    throw new ServiceError('systemd could not stop Hive on the server. Nothing was changed. Check: ' + logs);
  let snapshot: Snapshot | undefined;
  if (!same && existsSync(data)) {
    let locked = false;
    try {
      snapshot = withHome(data, () => {
        locked = true;
        return backupDatabases(data);
      });
    } catch {
      const back = !active || (locked && systemctl('start', unitName).ok);
      throw new ServiceError(
        'Hive’s chats on the server could not be copied, so the update was not installed. ' +
          (back ? 'The previous version is still in place.' : 'Hive is stopped. Check: ' + logs),
      );
    }
  }

  const since = Math.floor(Date.now() / 1000);
  let wroteUnit = false;
  let attempted = false;
  let started = false;
  try {
    point(name);
    service.write(unit);
    wroteUnit = true;
    if (systemctl('daemon-reload').ok && systemctl('enable', unitName).ok) {
      attempted = true;
      started = systemctl('restart', unitName).ok;
    }
    started &&= await service.settled(async () => {
      const found = await identity(port, data);
      return found?.api === manifest.api && found.build === manifest.build;
    }, 90);
  } catch {
    // A full disk, for example. Undo it like a failed start.
    started = false;
  }
  if (!started) {
    const reason = refusal(
      host.run('journalctl', ['--user', '-u', unitName, '-o', 'cat', '-n', '50', '--since=@' + since]).output,
    );
    throw new ServiceError((await undo()) + reason);
  }

  async function undo() {
    const copy = snapshot ? ` The copy is in ${join(data, saved)}.` : '';
    if (attempted && !stop())
      return (
        'The new Hive could not be stopped safely. No rollback was attempted.' + copy + ' Check: ' + logs
      );
    // Prevent a reboot from starting either version over a partial restore.
    if (wroteUnit && !systemctl('disable', unitName).ok)
      return (
        'Hive could not disable automatic startup. No rollback was attempted.' + copy + ' Check: ' + logs
      );
    const backup = snapshot;
    if (attempted && backup)
      try {
        withHome(data, () => restoreDatabases(data, backup));
      } catch {
        return 'Hive is stopped. Its chats could not be put back. Recover them before starting Hive.' + copy;
      }
    try {
      point(linked);
      if (installed) {
        service.write(installed);
        if (!systemctl('daemon-reload').ok || (enabled && !systemctl('enable', unitName).ok))
          throw Error('Failed to restore the service');
      } else if (wroteUnit) service.remove();
    } catch {
      return 'Hive is stopped. Its previous service could not be put back.' + copy + ' Check: ' + logs;
    }
    if (linked !== name) rmSync(target, { recursive: true, force: true });
    if (!installed) return 'Hive didn’t start on the server. Nothing was left running.';
    if (!active)
      return 'The new Hive didn’t start. The previous version is back in place and stopped, as before.';
    // Versions from before computers can't say who they are, so any answer counts.
    const back =
      systemctl('restart', unitName).ok &&
      (await service.settled(() => host.answers(readPort(previous.HIVE_PORT)), 60));
    return back
      ? 'The new Hive didn’t start, so the previous version is running again.'
      : 'The new Hive didn’t start, and the previous version isn’t answering either. Check on the server: ' +
          logs;
  }

  tidy(root, linked === name ? undefined : [name, linked]);
  return { port, home: data, warnings, ...(service.stopsAtLogout() && { linger: lingerCommand }) };
}

/** Removes leftovers of interrupted installs, and versions other than the ones to keep. */
function tidy(root: string, keep?: (string | undefined)[]) {
  for (const entry of readdirSync(root)) {
    const path = join(root, entry);
    // Another PC could be uploading right now.
    const stale = /^(?:incoming|check)-/.test(entry) && Date.now() - statSync(path).mtimeMs > 60 * 60 * 1000;
    if (stale || entry.startsWith('broken-') || (keep && releaseFolder.test(entry) && !keep.includes(entry)))
      rmSync(path, { recursive: true, force: true });
  }
}

async function main(args: string[]) {
  const [command, ...flags] = args;
  const checked = flags.includes('--checked');
  // The desktop app finds its answer by this mark, whatever else the server prints.
  const report = flags.indexOf('--report');
  const mark = report < 0 ? undefined : flags[report + 1];
  if (!['install', 'check', 'status', 'uninstall'].includes(command))
    throw new ServiceError('Use install, check, status or uninstall.');
  if (process.platform !== 'linux') throw new ServiceError('The always-on service needs Linux with systemd.');
  // A dropped connection must not end a switch halfway.
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});

  const folder = realpathSync(import.meta.dirname);
  const host = { ...thisHost(), booted: true };
  const root = programFolder(host.home);
  async function act(): Promise<Installed | undefined> {
    if (dirname(folder) !== realpathSync(root))
      throw new ServiceError('Run this from the folder where the desktop app installed Hive.');
    if (command === 'check') {
      await startCheck(folder, verifyPackage(folder).manifest, root);
      return;
    }
    const lock = lockInstalls(host.home);
    try {
      if (command === 'install') return await install(folder, checked);
      openService(host, '').uninstall();
      rmSync(root, { recursive: true, force: true });
    } finally {
      lock?.close();
    }
  }
  if (command === 'status') {
    const service = openService(host, 'Install it from the Hive desktop app.');
    service.check();
    return service.status();
  }
  if (!mark) {
    const result = await act();
    if (command === 'check') console.log('This version starts.');
    if (!result) return;
    for (const line of result.warnings) console.error(line);
    console.log(`Hive is running at http://127.0.0.1:${result.port}`);
    console.log('Access key file: ' + join(result.home, 'access'));
    if (result.linger)
      console.log('Hive will stop when you log out. To keep it running, run:\n  ' + result.linger);
    return;
  }
  let answer: object;
  try {
    answer = { ok: true, ...(await act()) };
  } catch (error) {
    // A code such as ENOSPC helps. Other text could hold anything.
    const code = /^[A-Z][A-Z0-9_]{2,30}$/.exec(String((error as NodeJS.ErrnoException).code))?.[0];
    const reason =
      error instanceof ServiceError
        ? error.message
        : `Installing Hive failed on the server${code ? ` (${code})` : ''}. Check its disk space, then try again.`;
    answer = { ok: false, reason: reason.slice(0, 1000) };
  }
  process.stdout.write('\n' + mark + JSON.stringify(answer) + '\n');
}

await refusable(() => main(process.argv.slice(2)));

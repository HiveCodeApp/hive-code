// The service manager that the desktop app carries to a server, as one bundled file:
//   node service.mjs install | check | status | uninstall
// It needs no checkout, build tools or installed packages. See docs/always-on.md.
import { spawn } from 'node:child_process';
import {
  constants,
  copyFileSync,
  existsSync,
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
import { openHome } from '../apps/server/src/runtime.ts';
import {
  manifestFile,
  parseManifest,
  releaseFolder,
  releaseName,
  sha256,
  type ServerManifest,
} from '../apps/desktop/src/server-manifest.ts';
import {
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
  const names = readdirSync(home, { withFileTypes: true })
    // The lock only marks a home as in use. It holds no data.
    .filter((entry) => entry.isFile() && /\.sqlite$/.test(entry.name) && entry.name !== 'host-lock.sqlite')
    .map((entry) => entry.name);
  const ledger = 'workspaces/ownership.sqlite';
  return existsSync(join(home, ledger)) ? [...names, ledger] : names;
}
const sizeOf = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/**
 * Copies databases while no Hive has the home open, so the files are complete together with
 * their logs. File systems that can share blocks make this instant.
 */
function copyDatabases(from: string, to: string, names: string[]) {
  for (const name of names) {
    const target = join(to, name);
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    copyFileSync(join(from, name), target + '.next', constants.COPYFILE_FICLONE);
    for (const log of ['-wal', '-shm']) rmSync(target + log, { force: true });
    renameSync(target + '.next', target);
    if (existsSync(join(from, name + '-wal')))
      copyFileSync(join(from, name + '-wal'), target + '-wal', constants.COPYFILE_FICLONE);
  }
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
  const same = old?.files['hive.mjs'] === manifest.files['hive.mjs'];
  const copied = same ? [] : databases(data);
  const bytes = copied.reduce(
    (sum, file) => sum + sizeOf(join(data, file)) + sizeOf(join(data, file + '-wal')),
    0,
  );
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
  const resume = () => !active || systemctl('start', unitName).ok;
  if (installed && !systemctl('stop', unitName).ok) {
    resume();
    throw new ServiceError('systemd could not stop Hive on the server. Nothing was changed. Check: ' + logs);
  }
  if (copied.length)
    try {
      withHome(data, () => {
        const next = join(data, saved + '.next');
        rmSync(next, { recursive: true, force: true });
        copyDatabases(data, next, copied);
        rmSync(join(data, saved), { recursive: true, force: true });
        renameSync(next, join(data, saved));
      });
    } catch {
      rmSync(join(data, saved + '.next'), { recursive: true, force: true });
      const back = resume();
      throw new ServiceError(
        'Hive’s chats on the server could not be copied, so the update was not installed. ' +
          (back ? 'The previous version is still in place.' : 'Hive is stopped. Check: ' + logs),
      );
    }

  const since = Math.floor(Date.now() / 1000);
  let started = false;
  try {
    point(name);
    service.write(unit);
    started =
      systemctl('daemon-reload').ok && systemctl('enable', unitName).ok && systemctl('restart', unitName).ok;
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
    systemctl('stop', unitName);
    let chats = '';
    if (copied.length)
      try {
        withHome(data, () => copyDatabases(join(data, saved), data, copied));
      } catch {
        chats = ` Its chats could not be put back. The copy is in ${join(data, saved)}.`;
      }
    point(linked);
    if (installed) {
      service.write(installed);
      systemctl('daemon-reload');
    } else service.remove();
    if (linked !== name) rmSync(target, { recursive: true, force: true });
    if (!installed) return 'Hive didn’t start on the server. Nothing was left running.' + chats;
    if (!active)
      return (
        'The new Hive didn’t start. The previous version is back in place and stopped, as before.' + chats
      );
    // Versions from before computers can't say who they are, so any answer counts.
    const back =
      systemctl('restart', unitName).ok &&
      (await service.settled(() => host.answers(readPort(previous.HIVE_PORT)), 60));
    return (
      (back
        ? 'The new Hive didn’t start, so the previous version is running again.'
        : 'The new Hive didn’t start, and the previous version isn’t answering either. Check on the server: ' +
          logs) + chats
    );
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

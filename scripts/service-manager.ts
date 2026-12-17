// What an always-on Hive service needs on Linux, wherever it runs from. `service.ts`
// installs it from a checkout and `service-package.ts` from the desktop app.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { restoreFolder, turnLimit } from '../apps/server/src/runtime.ts';

export const unitName = 'hive.service';
/** Every unit Hive wrote starts like this, from a checkout or from the desktop app. */
const written = '# Written by Hive. ';
const settingNames = ['HIVE_HOME', 'HIVE_PORT', 'HIVE_PROJECT', 'HIVE_PROJECTS', 'HIVE_LIMIT'] as const;
export type Settings = Partial<Record<(typeof settingNames)[number], string>>;

/** A refusal to print without a stack trace. */
export class ServiceError extends Error {}

/**
 * Quotes one word of a unit file. Inside quotes systemd reads C-style escapes, and
 * it expands `%` everywhere. It expands `$` only in a command's arguments, so a
 * doubled `$` in a program path or an environment value would stay doubled.
 */
export function unitWord(value: string, argument = false) {
  if (/[\x00-\x1f\x7f]/.test(value))
    throw new ServiceError('A path or setting contains a line break or another control character.');
  const text = value.replace(/["\\]/g, '\\$&').replaceAll('%', '%%');
  return '"' + (argument ? text.replace(/\$/g, '$$$$') : text) + '"';
}

export function renderUnit(unit: {
  node: string;
  script: string;
  path: string;
  settings: Settings;
  /** How the owner changes this file, for whoever opens it. */
  change?: string;
}) {
  // systemd refuses these in a program path, even when they are escaped.
  if (/["'\\]/.test(unit.node))
    throw new ServiceError('Node is in a folder whose name has a quote or backslash. Move it: ' + unit.node);
  const environment = [
    ['HIVE_SERVICE', '1'],
    ['PATH', unit.path],
    ...settingNames.flatMap((name) => (unit.settings[name] ? [[name, unit.settings[name]]] : [])),
  ];
  return `${written}${unit.change ?? 'Run `pnpm host:install` again to change it.'}
[Unit]
Description=Hive, a home for your coding agents
# Keep trying. A busy port or a home in use by another Hive can clear up later.
StartLimitIntervalSec=0

[Service]
ExecStart=${unitWord(unit.node)} ${unitWord(unit.script, true)}
${environment.map(([name, value]) => `Environment=${unitWord(name + '=' + value)}`).join('\n')}
Restart=always
# Wait 5 seconds, then longer each time, up to a minute. Before systemd 254 it is always 5.
RestartSec=5
RestartSteps=4
RestartMaxDelaySec=60
# Only Hive gets the stop signal. It saves unfinished turns and stops their agents
# itself. Signaling the agents too would end those turns before they were saved.
# Anything still running after Hive exits is killed.
KillMode=mixed
TimeoutStopSec=90
# When a build runs out of memory, lose that build and keep Hive running.
OOMPolicy=continue

[Install]
WantedBy=default.target
`;
}

/** The settings of a unit this file wrote, so an update keeps them. */
export function readSettings(unit: string): Settings {
  const settings: Settings = {};
  for (const [, name, value] of unit.matchAll(/^Environment="(HIVE_[A-Z]+)=(.*)"$/gm)) {
    const known = settingNames.find((item) => item === name);
    if (known) settings[known] = plainValue(value);
  }
  return settings;
}

const plainValue = (value: string) => value.replace(/\\(["\\])|%%/g, (_, escaped) => escaped ?? '%');

/** The search path of a unit this file wrote. */
export const readPath = (unit: string) => plainValue(/^Environment="PATH=(.*)"$/m.exec(unit)?.[1] ?? '');

function isFolder(path: string) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
export function finds(path: string, name: string) {
  return path.split(delimiter).some((dir) => {
    try {
      const file = statSync(join(dir, name));
      return file.isFile() && (file.mode & 0o111) !== 0;
    } catch {
      return false;
    }
  });
}

/**
 * The search path for the service, from the shell that installs it. Agents then find
 * the same tools as in that shell. It drops folders that won't outlive it: the ones
 * pnpm adds for this script, and temporary links that some Node managers make.
 */
export function servicePath(path: string, node: string, home: string, checkout: string) {
  // fnm links each shell to its Node version in a folder of its own.
  const temporary = /^\/(?:run|tmp|dev\/shm)\/|\/fnm_multishells\//;
  const own = join(checkout, 'node_modules') + '/';
  const dirs = path.split(delimiter).flatMap((dir) => {
    if (!isAbsolute(dir) || !isFolder(dir)) return [];
    const lasting = temporary.test(dir) ? realpathSync(dir) : dir;
    if (temporary.test(lasting) || (lasting + '/').startsWith(own) || /\/node-gyp-bin\/?$/.test(lasting))
      return [];
    return [lasting.replace(/(.)\/+$/, '$1')];
  });
  // Codex and Claude can be Node scripts, so `node` itself must be found as well.
  for (const dir of [join(home, '.local/bin'), dirname(node), '/usr/local/bin', '/usr/bin', '/bin'])
    if (isFolder(dir)) dirs.push(dir);
  return Array.from(new Set(dirs)).join(delimiter);
}

export function readPort(value: string | undefined) {
  const port = Number(value || 4317);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new ServiceError('HIVE_PORT must be a whole number from 1024 to 65535.');
  return port;
}

/** What is set now, then what the installed service already used. An empty value clears a setting. */
export function chooseSettings(env: NodeJS.ProcessEnv, previous: Settings, home: string): Settings {
  const settings: Settings = {};
  for (const name of settingNames) {
    const value = (env[name] ?? previous[name])?.trim();
    if (!value) continue;
    // The service starts in another folder, so relative paths must be resolved here.
    settings[name] = /^HIVE_(?:HOME|PROJECTS?)$/.test(name)
      ? resolve(value.startsWith('~/') ? join(home, value.slice(2)) : value)
      : value;
  }
  readPort(settings.HIVE_PORT);
  if (settings.HIVE_PROJECT && !isFolder(settings.HIVE_PROJECT))
    throw new ServiceError('HIVE_PROJECT is not an existing folder: ' + settings.HIVE_PROJECT);
  if (settings.HIVE_LIMIT)
    try {
      turnLimit(settings.HIVE_LIMIT);
    } catch {
      throw new ServiceError('HIVE_LIMIT must be a whole number from 1 to 32.');
    }
  return settings;
}

/** Where the desktop app installs Hive. `current` links to the version in use. */
export const programFolder = (home: string) => join(home, '.local/share/hive-app');

/** A retry must never replace the backup of an unfinished restore. */
export function checkRecovery(data: string) {
  if (lstatSync(join(data, restoreFolder), { throwIfNoEntry: false }))
    throw new ServiceError(
      `A previous update could not restore Hive’s databases. Recover the copy in ${join(data, 'before-update')} before installing again.`,
    );
}

/**
 * Two installs at once would switch each other's files. The lock ends with the process
 * that holds it. A server the desktop app never installed on has nothing to lock.
 */
export function lockInstalls(home: string) {
  const root = programFolder(home);
  if (!existsSync(root)) return;
  // Two simultaneous readers upgrading to exclusive can both lose without a busy wait.
  const lock = new DatabaseSync(join(root, 'lock.sqlite'), { timeout: 250 });
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch {
    lock.close();
    throw new ServiceError(
      'Hive is already being installed or updated on this server. Wait for that to finish.',
    );
  }
  return { close: () => lock.close() };
}

const portFree = (port: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer();
    probe.once('error', () => done(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)));
  });

/** Everything outside these files, so tests never reach the real service manager. */
export type Host = {
  platform: NodeJS.Platform;
  /** systemd is running this computer. */
  booted: boolean;
  home: string;
  user: string;
  env: NodeJS.ProcessEnv;
  node: string;
  run: (command: string, args: string[]) => { ok: boolean; output: string };
  free: (port: number) => Promise<boolean>;
  answers: (port: number) => Promise<boolean>;
  wait: (ms: number) => Promise<unknown>;
  print: (line: string) => void;
  warn: (line: string) => void;
};

export const thisHost = (): Host => ({
  platform: process.platform,
  booted: existsSync('/run/systemd/system'),
  home: homedir(),
  user: userInfo().username,
  env: process.env,
  node: process.execPath,
  run(command, args) {
    // Longer than TimeoutStopSec, because stopping waits for agents to finish.
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120000 });
    return { ok: result.status === 0, output: (result.stdout ?? '').trim() };
  },
  free: portFree,
  answers: (port) =>
    fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }).then(
      (response) => response.ok,
      () => false,
    ),
  wait: delay,
  print: (line) => console.log(line),
  warn: (line) => console.error(line),
});

export const logs = 'journalctl --user -u hive -n 50';
export const lingerCommand = 'loginctl enable-linger';

/** The service as it is installed now. `again` tells the owner how to install it. */
export function openService(host: Host, again: string) {
  const { print, run, home } = host;
  const file = join(home, '.config/systemd/user', unitName);
  const installed = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const ours = !!installed?.startsWith(written);
  const previous = ours ? readSettings(installed!) : {};
  const systemctl = (...rest: string[]) => run('systemctl', ['--user', ...rest]);
  const dataOf = (settings: Settings) => settings.HIVE_HOME ?? join(home, '.local/share/hive');
  const show = (): Record<string, string> =>
    Object.fromEntries(
      systemctl('show', unitName, '--property=ActiveState,SubState,MainPID,NRestarts,ActiveEnterTimestamp')
        .output.split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
  /** Hive stops at logout. Without a session, loginctl doesn't know the user. The service then runs only because of lingering. */
  const stopsAtLogout = () =>
    run('loginctl', ['show-user', host.user, '--property=Linger', '--value']).output === 'no';
  function lingerNotice() {
    if (!stopsAtLogout()) return;
    print('');
    print('Hive will stop when you log out, and won’t start after a reboot. To keep it running, run:');
    print('  ' + lingerCommand);
  }
  /** Throws unless this account's service manager can be used and the unit is Hive's. */
  function check() {
    if (!host.booted)
      throw new ServiceError(
        'This computer doesn’t run systemd, so Hive can’t install its service here. Use `pnpm start`.',
      );
    if (!systemctl('show', '--property=Version').ok)
      throw new ServiceError(
        'Your systemd user session isn’t available. Sign in to this account directly, for example over SSH, instead of using su or sudo.',
      );
    if (installed !== undefined && !ours)
      throw new ServiceError(`Hive didn’t write ${file}, so it won’t touch it. Move it away first.`);
  }
  function write(unit: string) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.next', unit);
    renameSync(file + '.next', file);
  }
  function remove() {
    if (!systemctl('disable', '--now', unitName).ok)
      throw new ServiceError('systemd could not stop Hive. Nothing was removed. Check: ' + logs);
    rmSync(file, { force: true });
    systemctl('daemon-reload');
  }
  /** Waits for the service that was just started. Gives up early when systemd had to start it again. */
  async function settled(ready: () => Promise<boolean>, seconds: number) {
    const restarts = show().NRestarts;
    for (let i = 0; i < seconds * 2; i++) {
      await host.wait(500);
      const state = show();
      if (state.NRestarts !== restarts || state.ActiveState !== 'active') return false;
      if (await ready()) return true;
    }
    return false;
  }
  function status() {
    if (!ours) {
      print('Hive isn’t installed as a service. ' + again);
      return;
    }
    const state = show();
    const port = readPort(previous.HIVE_PORT);
    if (state.ActiveState === 'active')
      print(
        `Hive is running since ${state.ActiveEnterTimestamp} (process ${state.MainPID}) at http://127.0.0.1:${port}`,
      );
    else if (state.SubState === 'auto-restart')
      print(`Hive keeps stopping and is waiting to try again (${state.NRestarts} restarts).`);
    else print(`Hive is not running (${state.ActiveState || 'unknown'}).`);
    print('Access key file: ' + join(dataOf(previous), 'access'));
    print('Logs: ' + logs);
    lingerNotice();
  }
  function uninstall() {
    if (!ours) {
      print('Hive isn’t installed as a service. Nothing to remove.');
      return;
    }
    remove();
    print('Removed the Hive service.');
    print('Your projects are untouched. Chats, settings and sign-ins are still in ' + dataOf(previous));
  }
  return {
    installed: ours ? installed : undefined,
    previous,
    systemctl,
    dataOf,
    show,
    stopsAtLogout,
    lingerNotice,
    check,
    write,
    remove,
    settled,
    status,
    uninstall,
  };
}

/** Runs a command's main function. A refusal is one line, without a stack trace. */
export async function refusable(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}

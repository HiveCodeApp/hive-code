// Run Hive as an always-on systemd user service on Linux:
//   node scripts/service.ts install [--dry-run] | status | uninstall
// See docs/always-on.md. Nothing here needs root, and it never asks for it.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { turnLimit } from '../apps/server/src/runtime.ts';
import { hostDefines } from './api-version.ts';

const unitName = 'hive.service';
const marker = '# Written by Hive. Run `pnpm host:install` again to change it.';
const settingNames = ['HIVE_HOME', 'HIVE_PORT', 'HIVE_PROJECT', 'HIVE_PROJECTS', 'HIVE_LIMIT'] as const;
type Settings = Partial<Record<(typeof settingNames)[number], string>>;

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

export function renderUnit(unit: { node: string; script: string; path: string; settings: Settings }) {
  // systemd refuses these in a program path, even when they are escaped.
  if (/["'\\]/.test(unit.node))
    throw new ServiceError('Node is in a folder whose name has a quote or backslash. Move it: ' + unit.node);
  const environment = [
    ['HIVE_SERVICE', '1'],
    ['PATH', unit.path],
    ...settingNames.flatMap((name) => (unit.settings[name] ? [[name, unit.settings[name]]] : [])),
  ];
  return `${marker}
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
    if (known) settings[known] = value.replace(/\\(["\\])|%%/g, (_, escaped) => escaped ?? '%');
  }
  return settings;
}

function isFolder(path: string) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
function finds(path: string, name: string) {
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
  const temporary = /^\/(?:run|tmp|dev\/shm)\//;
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

function readPort(value: string | undefined) {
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

/**
 * Bundles the service with its own copy of the web client in a new folder, then
 * switches the `current` link to it. A running Hive keeps reading the folder it
 * started from, so neither `git pull` nor a failed build can break it.
 */
export async function buildService(checkout: string, web: string) {
  const { build } = await import('esbuild');
  const root = join(checkout, 'release/service');
  const name = new Date().toISOString().replace(/\D/g, '');
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  try {
    await build({
      absWorkingDir: checkout,
      entryPoints: ['apps/server/src/main.ts'],
      outfile: join(folder, 'hive.mjs'),
      platform: 'node',
      target: 'node24',
      format: 'esm',
      bundle: true,
      define: { __HIVE_WEB__: '"web"', ...hostDefines(checkout) },
      logLevel: 'error',
    });
    cpSync(web, join(folder, 'web'), { recursive: true });
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  const link = join(root, 'current');
  const previous = existsSync(link) ? basename(readlinkSync(link)) : undefined;
  rmSync(link + '.next', { force: true });
  symlinkSync(name, link + '.next');
  renameSync(link + '.next', link);
  // Keep the last build for the Hive that is still running from it.
  for (const old of readdirSync(root))
    if (/^\d{17}$/.test(old) && old !== name && old !== previous)
      rmSync(join(root, old), { recursive: true, force: true });
}

const portFree = (port: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer();
    probe.once('error', () => done(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)));
  });

/** Everything outside this file, so tests never reach the real service manager. */
export type Machine = {
  platform: NodeJS.Platform;
  /** systemd is running this computer. */
  booted: boolean;
  home: string;
  user: string;
  env: NodeJS.ProcessEnv;
  node: string;
  checkout: string;
  run: (command: string, args: string[]) => { ok: boolean; output: string };
  build: typeof buildService;
  free: (port: number) => Promise<boolean>;
  answers: (port: number) => Promise<boolean>;
  wait: (ms: number) => Promise<unknown>;
  print: (line: string) => void;
  warn: (line: string) => void;
};

const thisMachine = (): Machine => ({
  platform: process.platform,
  booted: existsSync('/run/systemd/system'),
  home: homedir(),
  user: userInfo().username,
  env: process.env,
  node: process.execPath,
  checkout: resolve(import.meta.dirname, '..'),
  run(command, args) {
    // Longer than TimeoutStopSec, because stopping waits for agents to finish.
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 120000 });
    return { ok: result.status === 0, output: (result.stdout ?? '').trim() };
  },
  build: buildService,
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

const logs = 'journalctl --user -u hive -n 50';

export async function manage(args: string[], machine: Machine = thisMachine()) {
  const { print, warn, run, home } = machine;
  const [command, ...flags] = args;
  const dry = command === 'install' && flags.length === 1 && flags[0] === '--dry-run';
  if (!['install', 'status', 'uninstall'].includes(command) || (flags.length && !dry))
    throw new ServiceError('Use install, install --dry-run, status or uninstall.');
  if (machine.platform !== 'linux')
    throw new ServiceError(
      'The always-on service needs Linux with systemd. Elsewhere, use `pnpm start` or the desktop app.',
    );

  const file = join(home, '.config/systemd/user', unitName);
  const installed = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const ours = !!installed?.startsWith(marker);
  const previous = ours ? readSettings(installed!) : {};
  const systemctl = (...rest: string[]) => run('systemctl', ['--user', ...rest]);
  const dataOf = (settings: Settings) => settings.HIVE_HOME ?? join(home, '.local/share/hive');
  const show = () =>
    Object.fromEntries(
      systemctl('show', unitName, '--property=ActiveState,SubState,MainPID,NRestarts,ActiveEnterTimestamp')
        .output.split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
  function lingerNotice() {
    const state = run('loginctl', ['show-user', machine.user, '--property=Linger', '--value']);
    // Without a session, loginctl doesn't know the user. The service then runs only because of lingering.
    if (state.output !== 'no') return;
    print('');
    print('Hive will stop when you log out, and won’t start after a reboot. To keep it running, run:');
    print('  loginctl enable-linger');
  }

  if (dry) {
    const settings = chooseSettings(machine.env, previous, home);
    print(render(settings).trimEnd());
    return;
  }
  if (!machine.booted)
    throw new ServiceError(
      'This computer doesn’t run systemd, so Hive can’t install its service here. Use `pnpm start`.',
    );
  if (!systemctl('show', '--property=Version').ok)
    throw new ServiceError(
      'Your systemd user session isn’t available. Sign in to this account directly, for example over SSH, instead of using su or sudo.',
    );
  if (installed !== undefined && !ours)
    throw new ServiceError(`Hive didn’t write ${file}, so it won’t touch it. Move it away first.`);

  function render(settings: Settings) {
    return renderUnit({
      node: machine.node,
      script: join(machine.checkout, 'release/service/current/hive.mjs'),
      path: servicePath(machine.env.PATH ?? '', machine.node, home, machine.checkout),
      settings,
    });
  }

  if (command === 'status') {
    if (!ours) {
      print('Hive isn’t installed as a service. Run `pnpm host:install`.');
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
    return;
  }

  if (command === 'uninstall') {
    if (!ours) {
      print('Hive isn’t installed as a service. Nothing to remove.');
      return;
    }
    if (!systemctl('disable', '--now', unitName).ok)
      throw new ServiceError('systemd could not stop Hive. Nothing was removed. Check: ' + logs);
    rmSync(file);
    systemctl('daemon-reload');
    print('Removed the Hive service.');
    print('Your projects are untouched. Chats, settings and sign-ins are still in ' + dataOf(previous));
    return;
  }

  const settings = chooseSettings(machine.env, previous, home);
  const unit = render(settings);
  const web = join(machine.checkout, 'apps/web/dist');
  if (!['index.html', 'phone.html', 'arcade.html'].every((name) => existsSync(join(web, name))))
    throw new ServiceError('The web client isn’t built yet. Run `pnpm build`, then try again.');
  const port = readPort(settings.HIVE_PORT);
  const replaces = show().ActiveState === 'active' && readPort(previous.HIVE_PORT) === port;
  if (!replaces && !(await machine.free(port)))
    throw new ServiceError(
      `Port ${port} is already in use. Stop the other Hive, or choose another port with HIVE_PORT.`,
    );
  const path = servicePath(machine.env.PATH ?? '', machine.node, home, machine.checkout);
  if (!finds(path, 'git')) warn('Git wasn’t found. Install it, then run `pnpm host:install` again.');
  if (!finds(path, 'claude') && !finds(path, 'codex'))
    warn(
      'Neither claude nor codex was found, so only the demo will work. Install one, then run `pnpm host:install` again.',
    );

  await machine.build(machine.checkout, web);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.next', unit);
  renameSync(file + '.next', file);
  if (
    !systemctl('daemon-reload').ok ||
    !systemctl('enable', unitName).ok ||
    !systemctl('restart', unitName).ok
  )
    throw new ServiceError('systemd could not start Hive. Check: ' + logs);
  const restarts = show().NRestarts;
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    await machine.wait(500);
    const state = show();
    if (state.NRestarts !== restarts || state.ActiveState !== 'active') break;
    ready = await machine.answers(port);
  }
  if (!ready) throw new ServiceError('Hive is installed but didn’t start. The reason is in: ' + logs);
  print(`Hive is running at http://127.0.0.1:${port}`);
  print('Access key file: ' + join(dataOf(settings), 'access'));
  print('Logs: ' + logs);
  lingerNotice();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  try {
    await manage(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }

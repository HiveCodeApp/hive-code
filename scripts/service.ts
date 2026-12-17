// Run Hive as an always-on systemd user service on Linux:
//   node scripts/service.ts install [--dry-run] | status | uninstall
// See docs/always-on.md. Nothing here needs root, and it never asks for it.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostDefines } from './api-version.ts';
import {
  checkRecovery,
  chooseSettings,
  finds,
  lockInstalls,
  logs,
  openService,
  readPort,
  refusable,
  renderUnit,
  ServiceError,
  servicePath,
  thisHost,
  unitName,
  type Host,
  type Settings,
} from './service-manager.ts';

export {
  chooseSettings,
  readPath,
  readSettings,
  renderUnit,
  ServiceError,
  servicePath,
  unitWord,
} from './service-manager.ts';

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

export type Machine = Host & { checkout: string; build: typeof buildService };

const thisMachine = (): Machine => ({
  ...thisHost(),
  checkout: resolve(import.meta.dirname, '..'),
  build: buildService,
});

export async function manage(args: string[], machine: Machine = thisMachine()) {
  const { print, warn, home } = machine;
  const [command, ...flags] = args;
  const dry = command === 'install' && flags.length === 1 && flags[0] === '--dry-run';
  if (!['install', 'status', 'uninstall'].includes(command) || (flags.length && !dry))
    throw new ServiceError('Use install, install --dry-run, status or uninstall.');
  if (machine.platform !== 'linux')
    throw new ServiceError(
      'The always-on service needs Linux with systemd. Elsewhere, use `pnpm start` or the desktop app.',
    );

  const service = openService(machine, 'Run `pnpm host:install`.');
  const { previous, systemctl } = service;
  const path = () => servicePath(machine.env.PATH ?? '', machine.node, home, machine.checkout);
  const render = (settings: Settings) =>
    renderUnit({
      node: machine.node,
      script: join(machine.checkout, 'release/service/current/hive.mjs'),
      path: path(),
      settings,
    });
  if (dry) {
    print(render(chooseSettings(machine.env, previous, home)).trimEnd());
    return;
  }
  service.check();
  if (command === 'status') return service.status();
  if (command === 'uninstall') return service.uninstall();

  const settings = chooseSettings(machine.env, previous, home);
  const unit = render(settings);
  const web = join(machine.checkout, 'apps/web/dist');
  if (!['index.html', 'phone.html', 'arcade.html'].every((name) => existsSync(join(web, name))))
    throw new ServiceError('The web client isn’t built yet. Run `pnpm build`, then try again.');
  const port = readPort(settings.HIVE_PORT);
  const replaces = service.show().ActiveState === 'active' && readPort(previous.HIVE_PORT) === port;
  if (!replaces && !(await machine.free(port)))
    throw new ServiceError(
      `Port ${port} is already in use. Stop the other Hive, or choose another port with HIVE_PORT.`,
    );
  if (!finds(path(), 'git')) warn('Git wasn’t found. Install it, then run `pnpm host:install` again.');
  if (!finds(path(), 'claude') && !finds(path(), 'codex'))
    warn(
      'Neither claude nor codex was found, so only the demo will work. Install one, then run `pnpm host:install` again.',
    );

  // The desktop app may be updating the same service over SSH.
  const lock = lockInstalls(home);
  try {
    checkRecovery(service.dataOf(settings));
    await machine.build(machine.checkout, web);
    service.write(unit);
    if (
      !systemctl('daemon-reload').ok ||
      !systemctl('enable', unitName).ok ||
      !systemctl('restart', unitName).ok
    )
      throw new ServiceError('systemd could not start Hive. Check: ' + logs);
    if (!(await service.settled(() => machine.answers(port), 30)))
      throw new ServiceError('Hive is installed but didn’t start. The reason is in: ' + logs);
  } finally {
    lock?.close();
  }
  print(`Hive is running at http://127.0.0.1:${port}`);
  print('Access key file: ' + join(service.dataOf(settings), 'access'));
  print('Logs: ' + logs);
  service.lingerNotice();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  await refusable(() => manage(process.argv.slice(2)));

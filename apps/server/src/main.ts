import { join, resolve } from 'node:path';
import { serve } from './server.ts';
import { installed } from './tools.ts';
import { openProjectCatalog } from './project-catalog.ts';
import { browserAccess, defaultHome, openHome, turnLimit } from './runtime.ts';

// Defined only by `pnpm host:install`, whose bundle carries its own copy of the web client.
declare const __HIVE_WEB__: string;

// Under systemd this line is all the owner sees in the journal.
function refuse(reason: string): never {
  console.error('Hive did not start. ' + reason);
  process.exit(1);
}
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

process.umask(0o077);
const service = process.env.HIVE_SERVICE === '1';
// Agents inherit this environment. A Hive they start while working isn't the service.
delete process.env.HIVE_SERVICE;

const port = Number(process.env.HIVE_PORT || 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  refuse('HIVE_PORT must be a whole number from 1024 to 65535.');
let home: ReturnType<typeof openHome>;
let catalog: ReturnType<typeof openProjectCatalog>;
let access: ReturnType<typeof browserAccess>;
try {
  turnLimit();
} catch {
  refuse('HIVE_LIMIT must be a whole number from 1 to 32.');
}
try {
  home = openHome();
  access = browserAccess(home.root);
  catalog = openProjectCatalog(home);
} catch (error) {
  refuse(`${reasonOf(error)} (${defaultHome()})`);
}
let project = home.project();
if (process.env.HIVE_PROJECT) {
  try {
    ({ project } = await catalog.resolve({ kind: 'folder', path: resolve(process.env.HIVE_PROJECT) }));
  } catch (error) {
    refuse(`${reasonOf(error)} (HIVE_PROJECT=${process.env.HIVE_PROJECT})`);
  }
}
const app = await serve({
  ...project,
  port,
  limit: turnLimit(),
  secret: access.secret,
  available: installed(),
  accountRoot: home.root,
  webRoot: typeof __HIVE_WEB__ === 'undefined' ? undefined : join(import.meta.dirname, __HIVE_WEB__),
  // INTEGRATOR: replace this line with `catalog,` once serve() declares the option.
  ...{ catalog },
}).catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE')
    refuse(`Port ${port} is already in use. Stop the program using it, or set HIVE_PORT.`);
  throw error;
});
console.log('Hive at ' + app.origin + ' · access key file ' + access.access);

// A service stop is usually an update or a reboot, so unfinished turns are saved and
// continue on the next start, as after a desktop update. Ctrl+C interrupts them.
async function suspend() {
  // INTEGRATOR: call app.suspend() directly once serve() returns it.
  const host: { suspend?: unknown } & object = app;
  if (typeof host.suspend !== 'function') return app.close();
  try {
    await host.suspend();
  } catch (error) {
    console.error('Hive could not save unfinished turns. They will need a retry. ' + reasonOf(error));
    await app.close();
  }
}
let closing = false;
for (const event of ['SIGTERM', 'SIGINT'])
  process.once(event, async () => {
    if (closing) return;
    closing = true;
    await (service && event === 'SIGTERM' ? suspend() : app.close());
    catalog.close();
    home.close();
    process.exit(0);
  });

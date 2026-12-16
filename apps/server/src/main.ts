import { serve } from './server.ts';
import { installed } from './tools.ts';
import { openHome, turnLimit, browserAccess } from './runtime.ts';

process.umask(0o077);
const port = Number(process.env.HIVE_PORT ?? 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port');
const home = openHome();
const { secret, access } = browserAccess(home.root);
const project = home.project(process.env.HIVE_PROJECT);
const app = await serve({
  ...project,
  port,
  limit: turnLimit(),
  secret,
  available: installed(),
  accountRoot: home.root,
});
console.log('Hive at ' + app.origin + ' · access key file ' + access);
let closing = false;
for (const event of ['SIGTERM', 'SIGINT'])
  process.once(event, async () => {
    if (closing) return;
    closing = true;
    await app.close();
    home.close();
    process.exit(0);
  });

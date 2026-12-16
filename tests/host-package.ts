import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdtempDisposable, readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseNotices } from '../packages/contracts/src/notices.ts';

await using sandbox = await mkdtempDisposable(join(tmpdir(), 'hive-host-'));
const cwd = join(sandbox.path, 'package');
const home = join(sandbox.path, 'state');
await cp('release/Hive-host', cwd, { recursive: true });
assert.deepEqual((await readdir(cwd)).sort(), ['LICENSE', 'components.json', 'host.mjs', 'third-party.txt']);
assert.deepEqual(await readFile(join(cwd, 'LICENSE')), await readFile('LICENSE'));
const service = await readFile(join(cwd, 'host.mjs'), 'utf8');
assert.ok(
  !/arcade\.html|index\.html|phone\.html|extensions\.sqlite|rooftop-rhythm|rhythm-import|Hive Rhythm/.test(
    service,
  ),
  'The host bundle should contain neither the browser documents nor the game catalog',
);
const inventory = JSON.parse(await readFile(join(cwd, 'components.json'), 'utf8'));
assert.equal(inventory.metadata.component.name, 'Hive host');
assert.deepEqual(
  parseNotices(await readFile(join(cwd, 'third-party.txt'), 'utf8')).map((n) => n.name),
  ['zod'],
);

const portProbe = createServer().listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const address = portProbe.address();
assert.ok(address && typeof address !== 'string');
await new Promise<void>((resolve) => portProbe.close(() => resolve()));
const origin = 'http://127.0.0.1:' + address.port;
const child = spawn(process.execPath, ['host.mjs'], {
  cwd,
  env: { PATH: cwd, HIVE_HOME: home, HIVE_PORT: String(address.port), HOME: sandbox.path },
  stdio: ['ignore', 'pipe', 'ignore'],
});
const exit = once(child, 'exit');
try {
  await Promise.race([
    once(child.stdout, 'data', { signal: AbortSignal.timeout(15000) }),
    exit.then(() => {
      throw Error('Packaged host exited before startup');
    }),
  ]);
  let cookie = '';
  async function request(path: string, status: number, body?: unknown) {
    const response = await fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status, path);
    return response;
  }
  for (const path of ['/', '/phone', '/arcade', '/assets/components.json'])
    assert.match(await (await request(path, 404)).text(), /API only/);
  await request('/api/state', 401);
  const unlocked = await request('/api/unlock', 200, (await readFile(join(home, 'access'), 'utf8')).trim());
  cookie = unlocked.headers.get('set-cookie')!.split(';')[0];
  await request('/api/extensions', 404);
  await request('/api/rhythm-import/' + randomUUID() + '/' + randomUUID() + '/map', 404);
  await request('/api/extensions/inspect', 404, {});
  const command = { key: randomUUID(), command: { kind: 'create', provider: 'demo', prompt: '/approval' } };
  const id = await (await request('/api/command', 200, command)).json();
  const state = await (await request('/api/state', 200)).json();
  assert.equal(state.extensions, undefined);
  assert.equal(state.threads[0].id, id);
  assert.deepEqual(state.installed, ['demo']);
  assert.ok(!(await readdir(home)).includes('extensions.sqlite'));
} finally {
  child.kill();
  const kill = setTimeout(() => child.kill('SIGKILL'), 5000);
  await exit;
  clearTimeout(kill);
}
console.log('Packaged host passed · authenticated demo session without client files or installed packages');

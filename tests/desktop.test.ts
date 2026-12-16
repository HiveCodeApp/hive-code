import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../apps/server/src/server.ts';
import type { Inventory } from '../packages/worker/src/inventory.ts';

const specs: Inventory = {
  os: 'Windows 11',
  arch: 'x64',
  cpu: 'Sample CPU',
  physicalCores: 8,
  logicalCores: 16,
  memoryBytes: 32 * 2 ** 30,
  gpus: [{ name: 'Sample GPU', vramBytes: 12 * 2 ** 30, driver: null }],
  graphicsStatus: 'detected',
  battery: null,
  warnings: [],
};

test('desktop session needs no access file and reports hardware independently of a CLI', async (ctx) => {
  let count = 0;
  const app = await serve({
    cwd: tmpdir(),
    db: ':memory:',
    port: 0,
    available: ['demo'],
    limit: 2,
    discover: async () => {
      count++;
      return specs;
    },
  });
  ctx.after(() => app.close());
  const origin = app.origin;
  const cookie = 'hive=' + app.createSession();
  const headers = { origin, 'content-type': 'application/json' };
  assert.equal(
    (await fetch(origin + '/api/unlock', { method: 'POST', headers, body: JSON.stringify('') })).status,
    401,
  );
  assert.equal((await fetch(origin + '/api/state')).status, 401);
  const get = async () => await (await fetch(origin + '/api/state', { headers: { cookie } })).json();
  const status = await get();
  assert.deepEqual(status.specs, specs);
  assert.equal(status.host.gpu, true);
  assert.equal(status.inventoryStatus, 'ready');
  assert.equal(status.secret, undefined);
  assert.equal(
    await (
      await fetch(origin + '/api/state', { headers: { cookie, origin: 'https://other.invalid' } })
    ).status,
    403,
  );
  await get();
  assert.equal(count, 1, 'do not run expensive discovery for every event');
  const refresh = await fetch(origin + '/api/inventory', {
    method: 'POST',
    headers: { ...headers, cookie },
    body: '{}',
  });
  assert.equal(refresh.status, 202);
  assert.equal(count, 2);
});
test('machine concurrency settings validate input and persist across project restarts', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-turn-settings-'));
  const start = () =>
    serve({
      cwd: tmpdir(),
      db: ':memory:',
      accountRoot: root,
      port: 0,
      available: ['demo'],
      limit: 8,
      discover: async () => specs,
    });
  let app = await start();
  ctx.after(async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  });
  const headers = () => ({
    origin: app.origin,
    'content-type': 'application/json',
    cookie: 'hive=' + app.createSession(),
  });
  const state = async () => (await fetch(app.origin + '/api/state', { headers: headers() })).json();
  const configure = (limit: number, shared: boolean) =>
    fetch(app.origin + '/api/concurrency', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ limit, shared }),
    });
  const heavy = (value: unknown) =>
    fetch(app.origin + '/api/heavy-turns', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(value),
    });
  assert.equal((await state()).heavy.configured, null);
  assert.equal((await heavy(3)).status, 200);
  for (const bad of [0, -1, 1.5, 33, '2', false, { limit: 4 }]) assert.equal((await heavy(bad)).status, 400);
  assert.equal((await state()).heavy.limit, 3);
  assert.equal((await state()).sharedTurns, true);
  assert.equal((await configure(0, false)).status, 400);
  assert.equal((await configure(33, false)).status, 400);
  const limit = (await state()).limitLocked ? 8 : 12;
  assert.equal((await configure(limit, false)).status, 200);
  await app.close();
  app = await start();
  const saved = await state();
  assert.equal(saved.limit, limit);
  assert.equal(saved.sharedTurns, false);
  assert.equal(saved.heavy.configured, 3);
  assert.equal(saved.heavy.active, 0);
  assert.equal((await heavy(null)).status, 200);
  const after = await state();
  assert.equal(after.heavy.limit, after.heavy.automatic);
  assert.equal(after.heavy.configured, null);
  assert.equal(after.sharedTurns, false);
  assert.equal(after.limit, limit);
});

test('failed hardware inventory never disables the workspace', async (ctx) => {
  const app = await serve({
    cwd: tmpdir(),
    db: ':memory:',
    port: 0,
    available: ['demo'],
    limit: 1,
    discover: async () => {
      throw Error('no hardware access');
    },
  });
  ctx.after(() => app.close());
  const cookie = 'hive=' + app.createSession();
  const status = await (await fetch(app.origin + '/api/state', { headers: { cookie } })).json();
  assert.equal(status.inventoryStatus, 'unavailable');
  assert.equal(status.specs, null);
  assert.ok(status.host.memoryTotal > 0);
});

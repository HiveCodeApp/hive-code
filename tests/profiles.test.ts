import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../apps/server/src/server.ts';
import { openHome } from '../apps/server/src/runtime.ts';

async function desktop(root: string) {
  const app = await serve({
    accountRoot: root,
    cwd: root,
    db: ':memory:',
    port: 0,
    limit: 1,
    available: ['demo', 'codex'],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  // Even a regression in command validation must not dispatch a real provider.
  app.setDraining(true);
  const { origin } = app;
  const cookie = 'hive=' + app.createSession();
  const post = (path: string, body: unknown, auth = true) =>
    fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { origin, cookie: auth ? cookie : '', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const state = async () => (await fetch(origin + '/api/state', { headers: { cookie } })).json();
  return { close: app.close, post, state };
}

test('a detected CLI and a pending profile cannot authorize a live turn', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-profile-api-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  const app = await desktop(root);
  try {
    const initial = await app.state();
    assert.deepEqual(initial.installed, ['demo', 'codex']);
    assert.deepEqual(initial.available, ['demo']);
    assert.deepEqual(initial.accounts, []);
    const add = { kind: 'add', provider: 'codex', label: 'Work' };
    assert.equal((await app.post('accounts', add, false)).status, 401);
    const id = await (await app.post('accounts', add)).json();
    const pending = await app.state();
    assert.equal(pending.accounts[0].id, id);
    assert.equal(pending.accounts[0].connected, false);
    assert.equal(pending.accounts[0].verified, false);
    const rename = { kind: 'rename', id, label: 'Office' };
    assert.equal((await app.post('accounts', rename, false)).status, 401);
    assert.equal((await app.post('accounts', { ...rename, billing: 'api' })).status, 409);
    assert.equal((await app.post('accounts', { ...rename, label: 'x'.repeat(49) })).status, 409);
    assert.equal((await app.post('accounts', rename)).status, 200);
    assert.deepEqual((await app.state()).accounts, [{ ...pending.accounts[0], label: 'Office' }]);
    const duplicate = await app.post('accounts', { ...add, label: 'office' });
    assert.equal(duplicate.status, 409);
    assert.match(await duplicate.json(), /already in use/);
    assert.equal((await app.post('accounts', { kind: 'confirm', id })).status, 409);
    const command = { kind: 'create', provider: 'codex', accountId: id, prompt: 'offline' };
    const submit = () => app.post('command', { key: randomUUID(), command });
    assert.equal((await submit()).status, 409);
    assert.equal((await app.post('accounts', { kind: 'remove', id })).status, 200);
    assert.equal((await app.post('accounts', rename)).status, 409);
    assert.equal((await submit()).status, 409);
    assert.deepEqual((await app.state()).threads, []);
  } finally {
    await app.close();
  }
});

test('only a fresh desktop home starts with Full access', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-first-mode-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  async function start(folder: string, expected: string, change?: string) {
    const home = openHome(folder, 'full');
    try {
      const app = await desktop(home.root);
      try {
        assert.equal((await app.state()).permission, expected);
        if (change) assert.equal((await app.post('permission', change)).status, 200);
      } finally {
        await app.close();
      }
    } finally {
      home.close();
    }
  }
  const fresh = join(root, 'fresh');
  await start(fresh, 'full');
  await start(fresh, 'full', 'ask');
  await start(fresh, 'ask');
  const existing = join(root, 'existing');
  openHome(existing).close();
  await start(existing, 'auto');
  writeFileSync(join(existing, 'permission'), 'invalid');
  await start(existing, 'ask');
});

test('permission and title preferences require a session and survive a desktop restart', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-mode-api-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  const app = await desktop(root);
  try {
    assert.equal((await app.state()).autoTitles, true);
    assert.equal((await app.post('auto-titles', false, false)).status, 401);
    assert.equal((await app.post('auto-titles', false)).status, 200);
    assert.equal((await app.post('auto-titles', 'true')).status, 400);
    assert.equal((await app.state()).autoTitles, false);
    assert.equal((await app.state()).permission, 'auto');
    assert.equal((await app.post('permission', 'ask', false)).status, 401);
    assert.equal((await app.post('permission', 'ask')).status, 200);
    assert.equal((await app.post('permission', 'unsupported')).status, 400);
    assert.equal((await app.post('permission', { mode: 'auto', thread: randomUUID() })).status, 409);
    assert.equal((await app.post('permission', { mode: 'any', thread: randomUUID() })).status, 400);
    assert.equal(
      (await app.post('permission', { mode: 'auto', thread: randomUUID(), turn: randomUUID() })).status,
      409,
    );
    assert.equal((await app.state()).permission, 'ask');
  } finally {
    await app.close();
  }
  const next = await desktop(root);
  try {
    assert.equal((await next.state()).permission, 'ask');
    assert.equal((await next.state()).autoTitles, false);
    assert.deepEqual((await next.state()).accounts, []);
  } finally {
    await next.close();
  }
});

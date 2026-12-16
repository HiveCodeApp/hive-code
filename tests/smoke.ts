import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { serve } from '../apps/server/src/server.ts';
const cwd = mkdtempSync(join(tmpdir(), 'hive-smoke-')),
  secret = randomUUID();
const app = await serve({ db: join(cwd, 'db'), cwd, port: 0, limit: 1, available: ['demo'], secret });
try {
  const { origin } = app;
  const state = origin + '/api/state';
  assert.equal((await fetch(state)).status, 401);
  const headers = { 'content-type': 'application/json', origin };
  const unlock = await fetch(origin + '/api/unlock', {
    method: 'POST',
    body: JSON.stringify(secret),
    headers,
  });
  const cookie = unlock.headers.get('set-cookie')!.split(';')[0];
  const body = JSON.stringify({
    key: randomUUID(),
    command: { kind: 'create', provider: 'demo', prompt: '/approval' },
  });
  const cmd = (from = origin) =>
    fetch(origin + '/api/command', { method: 'POST', headers: { ...headers, cookie, origin: from }, body });
  assert.equal((await cmd('https://outside.invalid')).status, 403);
  const id = await (await cmd()).json();
  assert.equal(await (await cmd()).json(), id);
  const snapshot = await (await fetch(state, { headers: { cookie } })).json();
  assert.equal(snapshot.threads.length, 1);
  console.log('Hive 0.1.0 smoke passed · authenticated local requests and idempotent command');
} finally {
  await app.close();
  rmSync(cwd, { recursive: true, force: true });
}

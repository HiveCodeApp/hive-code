import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openHome } from '../apps/server/src/runtime.ts';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

type Call = {
  host?: string;
  origin?: string | null;
  owner?: boolean;
  method?: string;
  body?: unknown;
  type?: string;
};

async function forwarded(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-phone-forward-'));
  const home = openHome(join(root, 'home'));
  const cwd = join(root, 'project');
  const webRoot = join(root, 'web');
  let service: Awaited<ReturnType<typeof serve>> | undefined;
  t.after(async () => {
    try {
      await service?.close();
    } finally {
      home.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  mkdirSync(cwd);
  mkdirSync(join(webRoot, 'assets'), { recursive: true });
  writeFileSync(join(webRoot, 'phone.html'), 'Companion');
  writeFileSync(join(webRoot, 'index.html'), 'Desktop');
  writeFileSync(join(webRoot, 'assets', 'phone-123.js'), 'Phone script');
  const secret = randomUUID();
  service = await serve({
    ...home.project(cwd),
    accountRoot: home.root,
    webRoot,
    secret,
    port: 0,
    available: ['demo'],
    limit: 1,
    discover: async () => {
      throw Error('Offline fixture');
    },
    sampleGpu: async () => [],
    sampleHost: () => syntheticSample(),
  });
  const desktop = new URL(service.origin);
  const cookie = 'hive=' + service.createSession();
  const alias = desktop.port === '5001' ? '127.0.0.1:5002' : '127.0.0.1:5001';

  // The tunnel preserves the phone's HTTP headers. Send every socket to our
  // ephemeral loopback server, including the deliberately invalid hosts.
  function call(path: string, options: Call = {}) {
    const { owner, host = alias, body, method = body === undefined ? 'GET' : 'POST' } = options;
    const origin = options.origin === undefined ? 'http://' + host : options.origin;
    const data = JSON.stringify(body);
    return new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port: desktop.port,
          agent: false,
          method,
          path,
          signal: AbortSignal.timeout(8000),
          headers: {
            host,
            ...(origin !== null && { origin }),
            ...(owner && { cookie }),
            ...(data !== undefined && {
              'content-length': Buffer.byteLength(data),
              'content-type': options.type ?? 'application/json',
            }),
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            text += chunk;
          });
          res.on('error', reject);
          res.on('end', () => resolve({ status: res.statusCode!, text }));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  }
  async function json<T>(path: string, options: Call) {
    const result = await call(path, options);
    assert.equal(result.status, 200, path);
    return JSON.parse(result.text) as T;
  }
  return { desktop, alias, secret, call, json };
}

test('a phone forward serves only the companion and its assets on canonical loopback ports', async (t) => {
  const { desktop, alias, call, secret } = await forwarded(t);
  for (const host of [alias, '127.0.0.1:1024', '127.0.0.1:65535']) {
    assert.deepEqual(await call('/phone', { host, origin: null }), { status: 200, text: 'Companion' });
    assert.deepEqual(await call('/assets/phone-123.js', { host }), { status: 200, text: 'Phone script' });
  }
  assert.equal((await call('/', { host: desktop.host })).text, 'Desktop');
  assert.equal((await call('/api/state', { host: desktop.host, owner: true })).status, 200);
  for (const path of [
    '/',
    '/index.html',
    '/phone.html',
    '/api/state',
    '/api/phones',
    '/assets/../index.html',
    '/assets/sub/phone.js',
    '/assets/.hidden',
  ]) {
    assert.equal((await call(path, { owner: true, origin: null })).status, 403, path);
  }
  assert.equal((await call('/api/unlock', { owner: true, body: secret })).status, 403);
  assert.equal(
    (await call('/api/state', { host: desktop.host, origin: 'http://' + alias, owner: true })).status,
    403,
  );
  assert.equal(
    (await call('/api/phones', { owner: true, body: { kind: 'invite', role: 'control' } })).status,
    403,
  );
  for (const [method, path] of [
    ['HEAD', '/phone'],
    ['POST', '/assets/phone-123.js'],
    ['POST', '/phone'],
    ['GET', '/api/phone/request'],
    ['PUT', '/api/phone/join'],
    ['POST', '/api/phone/other'],
  ]) {
    assert.equal((await call(path, { method, owner: true })).status, 403, method + ' ' + path);
  }
  for (const host of [
    '127.0.0.1',
    '127.0.0.1:0',
    '127.0.0.1:1023',
    '127.0.0.1:05001',
    '127.0.0.1:65536',
    '127.0.0.2:5001',
    'localhost:5001',
    '[::1]:5001',
    '127.0.0.1.example.invalid:5001',
  ]) {
    assert.equal((await call('/phone', { host, origin: null })).status, 403, host);
  }
  for (const origin of [desktop.origin, 'null', 'https://' + alias]) {
    assert.equal((await call('/phone', { origin })).status, 403, origin);
  }
});

test('a forwarded phone pairs and signs requests, but only the actual desktop can approve it', async (t) => {
  const { call, json, desktop, alias } = await forwarded(t);
  const owner = { host: desktop.host, owner: true };
  const { invite } = await json<{ invite: { code: string } }>('/api/phones', {
    ...owner,
    body: { kind: 'invite', role: 'watch' },
  });
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  const raw = await crypto.subtle.exportKey('raw', keys.publicKey);
  const signup = { code: invite.code, name: 'Phone', publicKey: Buffer.from(raw).toString('base64url') };
  for (const origin of [null, 'null', desktop.origin, 'https://' + alias, 'http://127.0.0.1:1023']) {
    assert.equal((await call('/api/phone/join', { origin, body: signup })).status, 403);
  }
  assert.equal((await call('/api/phone/join', { type: 'text/plain', body: signup })).status, 403);
  const { id, audience } = await json<{ id: string; audience: string }>('/api/phone/join', { body: signup });
  const { pending } = await json<{ pending: { id: string; createdAt: number } }>('/api/phones', owner);
  assert.equal(pending.id, id);
  const decision = { kind: 'approve', role: 'watch', id, createdAt: pending.createdAt };
  assert.equal((await call('/api/phones', { owner: true, body: decision })).status, 403);
  const challenge = { body: { id, audience } };
  assert.equal((await call('/api/phone/challenge', challenge)).status, 425);
  await json('/api/phones', { ...owner, body: decision });
  const { nonce } = await json<{ nonce: string }>('/api/phone/challenge', challenge);
  const body = JSON.stringify({ kind: 'state' });
  const payload = JSON.stringify(['hive/phone/v1', audience, id, nonce, body]);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    keys.privateKey,
    new TextEncoder().encode(payload),
  );
  const action = {
    body: { id, audience, nonce, body, signature: Buffer.from(signature).toString('base64url') },
  };
  assert.equal((await call('/api/phone/request', { ...action, origin: desktop.origin })).status, 403);
  const state = await json<{ accounts: unknown[]; threads: unknown[] }>('/api/phone/request', action);
  assert.deepEqual(state.accounts, []);
  assert.deepEqual(state.threads, []);
  assert.equal((await call('/api/phone/request', action)).status, 401);
});

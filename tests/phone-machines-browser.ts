// Two actual loopback forwards in one browser profile. Each origin must keep
// its own key and pending thread. Fake the native bridge and transport only.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-phone-switch-'));
let browser: Browser | undefined;
const services: Awaited<ReturnType<typeof serve>>[] = [];
const closeForwards: (() => Promise<void>)[] = [];
const notices: unknown[] = [];
const blocked: string[] = [];
const originalFetch = globalThis.fetch;
const fakeToken = 'ExpoPushToken[local-simulation]';
const local = '127.0.0.1';
type Pairing = {
  invite?: { code: string };
  pending?: { id: string; role: string; createdAt: number; fingerprint: string };
  devices: { id: string; alerts: { enabled: boolean; subscribed: boolean } }[];
};

async function desktop(label: string) {
  const cwd = join(root, label),
    accountRoot = join(root, label + '-private');
  mkdirSync(cwd);
  mkdirSync(accountRoot, { mode: 0o700 });
  const app = await serve({
    cwd,
    accountRoot,
    db: join(accountRoot, 'test.db'),
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  services.push(app);
  const cookie = 'hive=' + app.createSession();
  const owner = async (body?: object): Promise<Pairing> => {
    const response = await originalFetch(app.origin + '/api/phones', {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin: app.origin, 'content-type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const port = Number(new URL(app.origin).port);
  let target: number | null = port;
  const connections = new Set<Socket>();
  const forward = createServer((socket) => {
    if (!target) {
      socket.destroy();
      return;
    }
    const dest = createConnection({ host: local, port: target });
    const drop = () => {
      socket.destroy();
      dest.destroy();
      connections.delete(socket);
    };
    connections.add(socket);
    for (const end of [socket, dest]) {
      end.on('error', drop);
      end.on('close', drop);
    }
    socket.pipe(dest).pipe(socket);
  });
  forward.listen(0, local);
  await once(forward, 'listening');
  function point(to: number | null) {
    target = to;
    for (const socket of connections) socket.destroy();
  }
  closeForwards.push(async () => {
    point(null);
    const finished = once(forward, 'close');
    forward.close();
    await finished;
  });
  const address = forward.address();
  assert.ok(address && typeof address !== 'string');
  return { host: app, owner, point, port, url: 'http://' + local + ':' + address.port + '/phone' };
}

try {
  // No real push endpoint is contacted, including on an unexpected request.
  globalThis.fetch = async (url, init) => {
    if (String(url) !== 'https://exp.host/--/api/v2/push/send') {
      blocked.push('Unexpected server request');
      throw Error('Network disabled');
    }
    notices.push(JSON.parse(String(init?.body)));
    return Response.json({ data: { status: 'ok' } });
  };
  const a = await desktop('Project-A'),
    b = await desktop('Project-B');
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const device = await browser.newContext({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  await device.route('**/*', (route) => {
    if (new URL(route.request().url()).hostname === local) return route.continue();
    blocked.push('Unexpected client request');
    return route.abort();
  });
  await device.addInitScript((token) => {
    Object.assign(window, {
      HivePhonePush: true,
      ReactNativeWebView: {
        postMessage(raw: string) {
          const { request, kind } = JSON.parse(raw);
          if (kind !== 'hive-phone-push') throw Error('Unexpected native action');
          window.dispatchEvent(new CustomEvent('hive-phone-push', { detail: { request, token } }));
        },
      },
    });
  }, fakeToken);
  const phone = await device.newPage();
  phone.setDefaultTimeout(16000);
  phone.on('pageerror', (error) => blocked.push(error.message));
  const button = (name: string) => phone.getByRole('button', { name, exact: true });
  async function connectTo(machine: typeof a) {
    const { invite } = await machine.owner({ kind: 'invite', role: 'control' });
    await phone.goto(machine.url);
    await phone.getByLabel('Device name').fill('Pocket');
    await phone.getByLabel('Pairing code').fill(invite!.code);
    await button('Request access').tap();
    await phone.getByLabel('Phone fingerprint').waitFor();
    const { pending } = await machine.owner();
    assert.equal(
      (await phone.getByLabel('Phone fingerprint').innerText()).replaceAll(' ', ''),
      pending!.fingerprint,
    );
    const { id, role, createdAt } = pending!;
    await machine.owner({ kind: 'approve', id, role, createdAt });
    await button('New thread').waitFor();
    assert.ok(await button('Approval alerts').isHidden());
    return id;
  }
  async function start(prompt: string) {
    await button('New thread').tap();
    await phone.getByLabel('Message', { exact: true }).fill(prompt);
    await button('Start thread').tap();
    await button('Allow once').waitFor();
  }
  const first = await connectTo(a);
  assert.equal((await a.owner({ kind: 'alerts', id: first, enabled: true })).devices[0].alerts.enabled, true);
  assert.deepEqual(blocked, []);
  assert.ok(await phone.evaluate(() => Reflect.get(window, 'HivePhonePush') === true));
  await button('Approval alerts').tap();
  assert.equal((await a.owner()).devices[0].alerts.subscribed, false);
  await button('Enable alerts').tap();
  await phone.getByRole('button', { name: 'Approval alerts', expanded: false }).tap();
  await button('Turn off alerts').waitFor();
  assert.equal((await a.owner()).devices[0].alerts.subscribed, true);
  await button('Approval alerts').tap();
  await start('/approval first-private-marker');
  const expected = { to: fakeToken, title: 'Hive', body: 'A decision is waiting on your computer.', ttl: 60 };
  assert.deepEqual(notices, [expected]);
  const pending = a.host.threads()[0].approval!.id;
  a.point(null);
  await button('Retry connection').waitFor();
  assert.ok(await button('Allow once').isDisabled());

  const second = await connectTo(b);
  assert.notEqual(first, second);
  await start('/approval second-private-marker');
  assert.ok(await phone.getByText(/first-private-marker/).isHidden());
  await button('Deny').tap();
  await phone.getByText('Denied.', { exact: true }).waitFor();
  assert.equal(a.host.threads()[0].approval!.id, pending);
  assert.deepEqual(notices, [expected]);

  // An accidental port mix-up cannot get project data with the other key.
  a.point(b.port);
  await phone.goto(a.url);
  await phone.getByText('Open this project', { exact: true }).waitFor();
  assert.ok(await button('Allow once').isHidden());
  assert.ok(await phone.getByText(/second-private-marker/).isHidden());
  a.point(a.port);
  await phone.reload();
  await button('Allow once').tap();
  await phone.getByText('Approved once.', { exact: true }).waitFor();
  assert.equal(a.host.threads().length, 1);
  assert.equal(b.host.threads().length, 1);
  assert.equal(a.host.threads()[0].messages.filter((m) => m.text === 'Approved once.').length, 1);
  assert.ok(b.host.threads()[0].messages.some((m) => m.text === 'Denied.'));
  await button('Computers').tap();
  await button('Forget Pocket').tap();
  await button('Forget device').tap();
  await button('Forget Pocket').waitFor({ state: 'hidden' });
  assert.equal((await a.owner()).devices[0].alerts.subscribed, false);
  await a.owner({ kind: 'revoke', id: first });
  await phone.goto(b.url);
  await phone.getByText('Denied.', { exact: true }).waitFor();
  assert.deepEqual(blocked, []);
  console.log(
    'Two phone forwards passed · private origins, wrong destination, independent work, exact decision, generic alert, unsubscribe on forget.',
  );
} finally {
  try {
    await browser?.close();
    for (const close of closeForwards) await close();
    for (const app of services) await app.close();
  } finally {
    globalThis.fetch = originalFetch;
    rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  }
}

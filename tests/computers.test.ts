import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { openComputers, type ComputersOptions, type Inspection } from '../apps/desktop/src/computers.ts';
import type { Upstream } from '../apps/desktop/src/gateway.ts';
import { tunnelSide } from '../apps/desktop/src/server-service.ts';
import { explain, openTunnel, readHostKey, sshConsole, sshRemote, word } from '../apps/desktop/src/ssh.ts';
import { browserAccess, openHome } from '../apps/server/src/runtime.ts';
import { openProjectCatalog } from '../apps/server/src/project-catalog.ts';
import { serve } from '../apps/server/src/server.ts';
import { computerRequest, type ComputerPhase } from '../packages/contracts/src/computers.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const tsx = import.meta.resolve('tsx');
async function until<T>(read: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (const end = Date.now() + 20000; Date.now() < end; await wait(25)) {
    const value = await read();
    if (value) return value as NonNullable<T>;
  }
  throw Error('Timed out');
}
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-computers-'));
  const cleanup: (() => Promise<void> | void)[] = [];
  t.after(async () => {
    for (const close of cleanup.reverse()) await close();
    rmSync(root, { recursive: true, force: true });
  });
  const control = join(root, 'control.json');
  let state: Record<string, unknown> = { key: randomBytes(32).toString('base64') };
  const set = (change: Record<string, unknown>) =>
    writeFileSync(control, JSON.stringify((state = { ...state, ...change })));
  set({});
  const launch = {
    program: process.execPath,
    args: ['--import', tsx, join(import.meta.dirname, 'fake-ssh.ts'), control],
  };
  return { root, set, launch, cleanup };
}
/** A real Hive service standing in for the one on the server. */
async function server(root: string, port = 0, sameAccess?: string) {
  const folder = join(root, 'server');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const home = openHome(folder);
  const catalog = openProjectCatalog(home, { folder: join(root, 'projects') });
  const access = sameAccess ?? browserAccess(home.root).secret;
  const app = await serve({
    ...home.project(),
    port,
    limit: 2,
    catalog,
    secret: access,
    service: true,
    available: ['demo'],
    accountRoot: home.root,
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  return {
    access,
    app,
    port: Number(new URL(app.origin).port),
    async stop() {
      await app.suspend();
      catalog.close();
      home.close();
    },
  };
}

test('an SSH destination can never become an option or a second argument', () => {
  const check = (address: string) => computerRequest.safeParse({ kind: 'check', address }).success;
  for (const good of [
    'user@server',
    'my-vps',
    'root@192.0.2.4',
    'a.b@host.private.example.test',
    '[2001:db8::1]',
  ])
    assert.ok(check(good), good);
  for (const bad of ['-oProxyCommand=x', 'a b', 'a;b', '$(x)', 'a\nb', '`x`', '', "a'b"])
    assert.ok(!check(bad), bad);
});

test('SSH failures are explained without repeating what the server printed', () => {
  const marker = 'private banner';
  for (const [text, expected] of [
    ['Permission denied (publickey).', /didn’t accept your SSH key/],
    ['Host key verification failed.', /not the one you confirmed/],
    ['ssh: Could not resolve hostname x', /address wasn’t found/],
    ['Connection timed out', /didn’t answer/],
    ['something new', /couldn’t connect/],
  ] as const) {
    const error = explain(marker + '\n' + text, 255);
    assert.match(error.message, expected);
    assert.ok(!error.message.includes(marker));
  }
});

test('the server key is confirmed first and pinned afterwards', async (t) => {
  const { root, set, launch } = fixture(t);
  const key = await readHostKey('user@server', launch);
  assert.match(key.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/);
  const knownHosts = join(root, 'a folder 100%', 'known');
  mkdirSync(join(root, 'a folder 100%'));
  writeFileSync(knownHosts, key.line + '\n');
  const remote = sshRemote({ address: 'user@server', knownHosts, launch });
  const odd = `it's "$HOME" \`x\` \\ ok`;
  const answer = await remote.run(`printf %s ${word(odd)}; exit 3`);
  assert.deepEqual([answer.ok, answer.code, answer.stdout], [false, 3, odd]);
  const copied = await remote.run('cat', { input: Buffer.from('from stdin') });
  assert.equal(copied.stdout, 'from stdin');
  await assert.rejects(remote.run('head -c 400000 /dev/zero'), /unexpected answer/);
  await assert.rejects(remote.run('sleep 30', { timeoutMs: 1500 }), /too long/);
  set({ key: randomBytes(32).toString('base64') });
  await assert.rejects(remote.run('true'), /not the one you confirmed/);
  await assert.rejects(openTunnel({ address: 'user@server', knownHosts, launch }, 4317), /not the one/);
});

test('a terminal may ask for a passphrase but keeps the confirmed key', () => {
  const { args } = sshConsole(
    { address: 'user@server', knownHosts: '/k', launch: { program: 'ssh' } },
    'sh -l',
  );
  assert.ok(!args.includes('BatchMode=yes') && !args.includes('-T'));
  assert.ok(args.includes('StrictHostKeyChecking=yes'));
  assert.deepEqual(args.slice(-3), ['--', 'user@server', 'sh -l']);
  for (const [i, arg] of args.entries()) if (arg === '-o') assert.match(args[i + 1], /^\w+=/);
});

async function open(f: ReturnType<typeof fixture>, more: Partial<ComputersOptions> = {}) {
  const root = join(f.root, 'pc');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const session = randomBytes(32).toString('hex');
  const links = await openComputers({
    root,
    webRoot: undefined,
    own: { api: 'dev', build: 0 },
    allowed: (value) => value === session,
    inspect: async () => ({ kind: 'setup', detail: 'Hive isn’t installed there.', installable: true }),
    install: async () => {},
    local: () => ({ name: 'PC', working: 0, waiting: 0 }),
    notify: () => {},
    launch: f.launch,
    pauses: [50, 200],
    ...more,
  });
  f.cleanup.push(() => links.close());
  const add = async () => {
    const check = await links.act({ kind: 'check', address: 'user@server' });
    assert.ok(check.ok && check.fingerprint);
    const added = await links.act({
      kind: 'add',
      address: 'user@server',
      name: 'Studio',
      fingerprint: check.fingerprint!,
    });
    assert.ok(added.ok && added.id);
    return added.id!;
  };
  const phase = (wanted: ComputerPhase) =>
    until(() => links.list().computers.find((c) => c.address && c.phase === wanted));
  /** What a page in the desktop window does. */
  const call = (id: string, path: string, init: RequestInit = {}) =>
    fetch(links.origin(id) + path, {
      ...init,
      headers: {
        cookie: 'hive=' + session,
        ...(init.method === 'POST' && { origin: links.origin(id)!, 'content-type': 'application/json' }),
        ...init.headers,
      },
    });
  return { links, add, phase, call, root };
}

test('a page reaches the server through the gateway and reconnects after a break and a restart', async (t) => {
  const f = fixture(t);
  let host = await server(f.root);
  f.cleanup.push(() => host.stop());
  const { port, access } = host;
  const inspect = async (): Promise<Inspection> => ({ kind: 'ready', port, access, managed: false });
  const { links, add, phase, call, root } = await open(f, { inspect });
  const id = await add();
  await phase('connected');
  assert.equal(links.list().preferred, id);
  assert.equal(links.list().computers[1].host, host.app.info!.host);

  const state = await call(id, '/api/state');
  assert.equal(state.status, 200);
  assert.equal(state.headers.get('set-cookie'), null);
  assert.match(state.headers.get('content-security-policy')!, /sandbox/);
  assert.equal((await call(id, '/api/state', { headers: { cookie: 'hive=' + 'a'.repeat(64) } })).status, 401);
  assert.equal((await call(id, '/api/state', { headers: { origin: 'http://127.0.0.1:1' } })).status, 403);
  assert.equal((await call(id, '/api/unlock', { method: 'POST', body: '"x"' })).status, 404);
  assert.equal((await call(id, '/api/phone/join', { method: 'POST', body: '{}' })).status, 404);

  const events = await call(id, '/api/events');
  const reader = events.body!.getReader();
  assert.equal(events.headers.get('content-type'), 'text/event-stream');
  assert.ok(!(await reader.read()).done);

  const send = (prompt: string) =>
    call(id, '/api/command', {
      method: 'POST',
      body: JSON.stringify({ key: randomUUID(), command: { kind: 'create', provider: 'demo', prompt } }),
    });
  assert.equal((await send('/approval')).status, 200);
  await until(() => links.list().computers[1].waiting === 1);

  // The network goes away. Open pages hear about it, and the server works on.
  f.set({ down: true });
  await until(async () => (await reader.read().catch(() => ({ done: true }))).done);
  await phase('offline');
  assert.match(links.list().computers[1].detail!, /didn’t answer/);
  assert.equal((await call(id, '/api/state')).status, 503);
  f.set({ down: false });
  links.wake();
  await phase('connected');
  assert.equal((await call(id, '/api/state')).status, 200);

  // The service restarts behind a tunnel that stays up. Its old sessions are gone.
  await host.stop();
  host = await server(f.root, port);
  const [again, sent] = await Promise.all([call(id, '/api/state'), send('Hello')]);
  assert.deepEqual([again.status, sent.status], [200, 200]);

  // Nothing private is kept on this PC.
  const saved = readFileSync(join(root, 'computers.json'), 'utf8');
  assert.ok(!saved.includes(access));
  if (process.platform !== 'win32') assert.equal(statSync(join(root, 'computers.json')).mode & 0o777, 0o600);

  assert.deepEqual(await links.act({ kind: 'rename', id, name: 'Server' }), { ok: true });
  links.show(id);
  assert.equal((await links.act({ kind: 'remove', id })).ok, false);
  assert.equal(links.first(true).id, id);
  links.show('local');
  assert.ok((await links.act({ kind: 'remove', id })).ok);
  assert.equal(links.list().computers.length, 1);
  assert.equal(links.list().preferred, 'local');
  assert.ok(!existsSync(join(root, 'known-host-' + id)));
});

test('a different Hive home cannot receive a replay or reconnect as a saved computer', async (t) => {
  const f = fixture(t);
  let host = await server(f.root);
  f.cleanup.push(() => host.stop());
  const { port, access } = host;
  const original = host.app.info!.host;
  const synced: string[] = [];
  const { links, add, phase, call, root } = await open(f, {
    inspect: async () => ({ kind: 'ready', port, access, managed: false }),
    connected: (_id, host) => {
      synced.push(host);
    },
  });
  const id = await add();
  await phase('connected');
  await host.stop();
  // Same SSH key, address, port and access key, but the project home was replaced.
  host = await server(join(f.root, 'replacement'), port, access);
  assert.notEqual(host.app.info!.host, original);
  const response = await call(id, '/api/command', {
    method: 'POST',
    body: JSON.stringify({
      key: randomUUID(),
      command: { kind: 'create', provider: 'demo', prompt: 'Original only' },
    }),
  }).catch(() => undefined);
  assert.ok(!response || response.status === 503);
  assert.equal(host.app.threads().length, 0);
  const offline = await phase('offline');
  assert.match(offline.detail!, /different Hive/);
  assert.equal(offline.host, original);
  assert.equal(JSON.parse(readFileSync(join(root, 'computers.json'), 'utf8')).computers[0].host, original);
  assert.deepEqual(synced, [original]);
  assert.equal(links.upstream(id), undefined);
  await host.stop();
  host = await server(f.root, port);
  links.wake();
  await phase('connected');
  assert.deepEqual(synced, [original, original]);
});

test('a saved computer connects by itself the next time, at the same address', async (t) => {
  const f = fixture(t);
  const host = await server(f.root);
  f.cleanup.push(() => host.stop());
  const inspect = async (): Promise<Inspection> => ({
    kind: 'ready',
    port: host.port,
    access: host.access,
    managed: false,
  });
  const first = await open(f, { inspect });
  const id = await first.add();
  await first.phase('connected');
  const origin = first.links.origin(id);
  await first.links.close();
  const second = await open(f, { inspect });
  await second.phase('connected');
  assert.equal(second.links.origin(id), origin);
  assert.equal(second.links.owner(origin!), id);
  assert.equal(second.links.first(false).id, id);
});

test('failed computer saves never start sync or change a saved preference, name or connection', async (t) => {
  const f = fixture(t);
  let inspected = 0;
  const { links, phase, root } = await open(f, {
    inspect: async () => {
      inspected++;
      return { kind: 'setup', detail: 'Not installed', installable: true };
    },
  });
  const address = 'user@server';
  const check = await links.act({ kind: 'check', address });
  assert.ok(check.ok && check.fingerprint);
  const add = { kind: 'add', address, name: 'Studio', fingerprint: check.fingerprint } as const;
  const file = join(root, 'computers.json');
  mkdirSync(file);
  const refused = await links.act(add);
  assert.ok(!refused.ok && /save/.test(refused.reason));
  assert.equal(inspected, 0);
  assert.deepEqual(
    links.list().computers.map((item) => item.id),
    ['local'],
  );
  assert.deepEqual(readdirSync(root), ['computers.json']);
  rmdirSync(file);
  const accepted = await links.act(add);
  assert.ok(accepted.ok && accepted.id);
  const id = accepted.id;
  await phase('setup');
  const original = links.list();
  const origin = links.origin(id);
  renameSync(file, file + '.saved');
  mkdirSync(file);
  for (const change of [
    { kind: 'prefer', id: 'local' },
    { kind: 'rename', id, name: 'Not saved' },
    { kind: 'remove', id },
  ] as const) {
    const answer = await links.act(change);
    assert.ok(!answer.ok && /save/.test(answer.reason));
    assert.deepEqual(links.list(), original);
    assert.equal(links.origin(id), origin);
    assert.ok(existsSync(join(root, 'known-host-' + id)));
  }
  rmdirSync(file);
  renameSync(file + '.saved', file);
  assert.ok((await links.act({ kind: 'rename', id, name: 'Saved' })).ok);
  const onDisk = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(onDisk.preferred, id);
  assert.equal(onDisk.computers[0].name, 'Saved');
  assert.equal(
    readdirSync(root).some((path) => path.endsWith('.next')),
    false,
  );
});

test('an unreadable or newer computer list stays untouched while the PC works locally', async (t) => {
  const f = fixture(t);
  const root = join(f.root, 'pc');
  const file = join(root, 'computers.json');
  mkdirSync(root);
  for (const contents of ['{', JSON.stringify({ version: 100, computers: [] })]) {
    writeFileSync(file, contents);
    const { links } = await open(f);
    assert.deepEqual(
      links.list().computers.map((item) => item.id),
      ['local'],
    );
    links.show('local');
    assert.equal((await links.act({ kind: 'prefer', id: 'local' })).ok, false);
    assert.equal(readFileSync(file, 'utf8'), contents);
    await links.close();
  }
});

test('an unconfirmed fingerprint adds nothing', async (t) => {
  const { links } = await open(fixture(t));
  const fingerprint = 'SHA256:' + 'A'.repeat(43);
  const add = { kind: 'add', address: 'user@server', name: 'Studio', fingerprint } as const;
  assert.equal((await links.act(add)).ok, false);
  await links.act({ kind: 'check', address: 'user@server' });
  assert.equal((await links.act(add)).ok, false);
  assert.equal(links.list().computers.length, 1);
});

test('an older managed server updates itself once and a newer one asks for an app update', async (t) => {
  const f = fixture(t);
  const host = await server(f.root);
  f.cleanup.push(() => host.stop());
  let installs = 0;
  const ready: Inspection = { kind: 'ready', port: host.port, access: host.access, managed: true };
  const older = await open(f, {
    own: { api: 'next', build: 5 },
    inspect: async () => ready,
    install: async (_remote, progress) => {
      installs++;
      progress('Sending Hive to the server.');
    },
  });
  await older.add();
  const asked = await older.phase('update');
  assert.equal(installs, 1);
  assert.match(asked.detail!, /older than this app/);
  await older.links.close();
  const newer = await open(f, { own: { api: 'old', build: -1 }, inspect: async () => ready });
  assert.match((await newer.phase('outdated')).detail!, /Update this app/);
});

test('after an app update, an older managed server follows once, when Hive may update it', async (t) => {
  const f = fixture(t);
  const host = await server(f.root);
  f.cleanup.push(() => host.stop());
  let installs = 0;
  let allowed = false;
  const { add, phase, links } = await open(f, {
    // The same API as the server, with a newer build: an update without a contract change.
    own: { api: 'dev', build: 1 },
    inspect: async () => ({ kind: 'ready', port: host.port, access: host.access, managed: true }),
    install: async () => void installs++,
    mayUpdate: () => allowed,
  });
  await add();
  assert.equal((await phase('connected')).updateReady, true);
  assert.equal(links.list().autoUpdate, true);
  // A chat is moving there, so it waits and stays usable.
  await wait(400);
  assert.equal(installs, 0);
  // The owner turned it off. The choice survives a restart.
  assert.deepEqual(await links.act({ kind: 'auto-update', on: false }), { ok: true });
  allowed = true;
  await wait(3500);
  assert.equal(installs, 0);
  assert.equal(
    JSON.parse(readFileSync(join(f.root, 'pc', 'computer-updates.json'), 'utf8')).autoUpdate,
    false,
  );
  assert.deepEqual(await links.act({ kind: 'auto-update', on: true }), { ok: true });
  await until(() => installs === 1);
  await phase('connected');
  // Once per run, even though the stand-in server is still the older build.
  await wait(400);
  assert.equal(installs, 1);
  assert.equal(links.list().computers.find((c) => c.address)?.updateReady, true);
});

test('installing is offered when Hive is missing, and a failure is explained', async (t) => {
  const f = fixture(t);
  let ready: Inspection | undefined;
  let broken = true;
  const host = await server(f.root);
  f.cleanup.push(() => host.stop());
  const { links, add, phase } = await open(f, {
    inspect: async () => ready ?? { kind: 'setup', detail: 'Hive isn’t installed there.', installable: true },
    install: async (remote, progress) => {
      progress('Sending Hive to the server.');
      assert.equal((await remote.run('echo ok')).stdout, 'ok\n');
      if (broken) throw Error('internal detail');
      ready = { kind: 'ready', port: host.port, access: host.access, managed: true };
    },
  });
  const id = await add();
  await phase('setup');
  const failed = await links.act({ kind: 'install', id });
  assert.ok(!failed.ok && !failed.reason.includes('internal'));
  broken = false;
  assert.deepEqual(await links.act({ kind: 'install', id }), { ok: true });
  await phase('connected');
});

test('nothing is sent to the port of a tunnel that ended, whoever listens there', async (t) => {
  const f = fixture(t);
  const host = await server(f.root);
  f.cleanup.push(() => host.stop());
  const { port, access } = host;
  let first: { upstream: Upstream; ended: AbortSignal } | undefined;
  const { add, phase } = await open(f, {
    inspect: async () => ({ kind: 'ready', port, access, managed: false }),
    connected: (_id, _host, upstream, ended) => void (first ??= { upstream, ended }),
  });
  await add();
  await phase('connected');
  const { upstream, ended } = first!;
  // What a move keeps for as long as it runs.
  const side = tunnelSide(upstream);
  assert.equal((await side.request('GET', '/api/library/manifest')).status, 200);
  f.set({ down: true });
  await until(() => ended.aborted);
  let seen = 0;
  const other = createServer((_req, res) => {
    seen++;
    res.writeHead(401).end('""');
  });
  await new Promise<void>((resolve, reject) => {
    other.once('error', reject);
    other.listen(upstream.port, '127.0.0.1', resolve);
  });
  t.after(() => other.close());
  await assert.rejects(side.request('POST', '/api/library/offer', '{}'));
  await assert.rejects(upstream.renew(upstream.session));
  assert.equal(seen, 0);
});

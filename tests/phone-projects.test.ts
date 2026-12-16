import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { openProjectCatalog } from '../apps/server/src/project-catalog.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { serve } from '../apps/server/src/server.ts';
import { phoneAddress, type PhoneOwnerState, type PhoneSnapshot } from '../packages/contracts/src/phone.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { until } from './library-fixture.ts';

type Phone = { id: string; audience: string; key: CryptoKey };
type Reply = { status: number; body: any };

// One host with two saved projects, reached by a phone that has only its key.
async function computer(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-phone-projects-'));
  const home = openHome(join(root, 'home'));
  const catalog = openProjectCatalog(home);
  const ids: Record<string, string> = {};
  for (const name of ['garden', 'studio']) {
    mkdirSync(join(root, name));
    ids[name] = (await catalog.resolve({ kind: 'folder', path: join(root, name) })).id;
  }
  let app: Awaited<ReturnType<typeof serve>>;
  let cookie = '';
  async function start(several = true, initial = several ? undefined : 'garden') {
    app = await serve({
      ...home.project(initial && join(root, initial)),
      accountRoot: home.root,
      ...(several && { catalog }),
      port: 0,
      available: ['demo'],
      limit: 4,
      discover: async () => {
        throw Error('Offline fixture');
      },
      sampleGpu: async () => [],
      sampleHost: () => syntheticSample(),
      simulation: async ({ prompt, approve, emit }) => {
        if (prompt.startsWith('Ask')) emit({ type: 'text', text: String(await approve('Run it?')) });
        else emit({ type: 'text', text: 'Done.' });
      },
    });
    cookie = 'hive=' + app.createSession();
  }
  await start();
  t.after(async () => {
    await app.close();
    catalog.close();
    home.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  // Sets Host itself, as a private HTTPS proxy on this computer passes it on.
  function send(path: string, body?: unknown, { owner = false, at = app.origin } = {}) {
    return new Promise<Reply>((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = request(
        app.origin + '/api/' + path,
        {
          method: data === undefined ? 'GET' : 'POST',
          headers: {
            host: new URL(at).host,
            origin: at,
            'content-type': 'application/json',
            ...(data !== undefined && { 'content-length': Buffer.byteLength(data) }),
            ...(owner && { cookie }),
          },
        },
        (res) => {
          let text = '';
          res.on('data', (part) => (text += part));
          res.on('end', () => {
            let body: unknown = text;
            try {
              body = JSON.parse(text);
            } catch {
              // Refusals are plain text.
            }
            resolve({ status: res.statusCode!, body });
          });
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  }
  const owner = async (action?: unknown, project?: string): Promise<PhoneOwnerState> => {
    const reply = await send((project ? `p/${project}/` : '') + 'phones', action, { owner: true });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body;
  };
  async function pair(role: 'watch' | 'control', project?: string) {
    const { invite } = await owner({ kind: 'invite', role }, project);
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url');
    const { status, body: link } = await send('phone/join', { code: invite!.code, name: 'Phone', publicKey });
    assert.equal(status, 200);
    const { pending, scope } = await owner();
    const approval = {
      kind: 'approve',
      id: link.id,
      role,
      createdAt: pending!.createdAt,
    };
    if (scope === 'computer' && project) {
      // A tab that never displayed the broader grant cannot approve it.
      assert.equal((await send('phones', approval, { owner: true })).status, 409);
      assert.equal((await send('phones', { ...approval, scope: 'project' }, { owner: true })).status, 409);
    }
    const { devices } = await owner({ ...approval, scope });
    assert.ok(devices.some((d) => d.id === link.id));
    return { link, phone: { id: link.id, audience: link.audience, key: keys.privateKey } as Phone };
  }
  async function ask(phone: Phone, action: unknown, at?: string): Promise<Reply> {
    const { id, audience, key } = phone;
    const challenge = await send('phone/challenge', { id, audience }, { at });
    if (challenge.status !== 200) return challenge;
    const { nonce } = challenge.body;
    const body = JSON.stringify(action);
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(JSON.stringify(['hive/phone/v1', audience, id, nonce, body])),
    );
    const packet = { id, audience, nonce, body, signature: Buffer.from(signature).toString('base64url') };
    return send('phone/request', packet, { at });
  }
  const state = async (phone: Phone, selected?: string) => {
    const reply = await ask(phone, { kind: 'state', selected });
    assert.equal(reply.status, 200);
    return reply.body as PhoneSnapshot;
  };
  return {
    ids,
    send,
    owner,
    pair,
    ask,
    state,
    catalog,
    db: (name: string) => home.project(join(root, name)).db,
    move: (id: string, name: string) => app.moveThread(id, home.project(join(root, name))),
    async restart(several?: boolean, initial?: string) {
      await app.close();
      await start(several, initial);
    },
    origin: () => app.origin,
    open: (id: string) => send('host-projects', { kind: 'open', id }, { owner: true }),
  };
}
const command = (command: object) => ({ kind: 'command', key: randomUUID(), command });

test('one pairing reaches every project, and each order reaches the project of its chat', async (t) => {
  const host = await computer(t);
  const { garden, studio } = host.ids;
  assert.equal((await host.open(garden)).status, 200);
  // The owner can pair from any project.
  const { link, phone } = await host.pair('control', garden);
  assert.equal(link.all, true);
  assert.equal((await host.owner()).scope, 'computer');

  const first = await host.state(phone);
  const row = (snapshot: PhoneSnapshot, id: string) => snapshot.projects!.find((p) => p.id === id);
  assert.equal(row(first, garden)?.open, true);
  assert.equal(row(first, studio)?.open, false);
  assert.ok(row(first, 'scratch')?.open);
  const { stamp } = first.accounts[0];
  const create = (prompt: string, project?: string) =>
    host.ask(phone, command({ kind: 'create', provider: 'demo', prompt, stamp, project }));
  assert.equal((await create('Nowhere')).status, 400);
  assert.equal((await create('Closed', studio)).status, 423);

  assert.equal((await host.ask(phone, { kind: 'open', project: 'f'.repeat(64) })).status, 404);
  assert.equal((await host.ask(phone, { kind: 'open', project: studio })).status, 200);
  const inGarden = (await create('Ask in the garden', garden)).body.id as string;
  const inStudio = (await create('Paint', studio)).body.id as string;
  const busy = await until(async () => {
    const snapshot = await host.state(phone, inGarden);
    return snapshot.detail?.approval && snapshot;
  });
  assert.equal(busy.threads[0].id, inGarden, 'questions come first');
  assert.deepEqual(Object.fromEntries(busy.threads.map((item) => [item.id, item.project])), {
    [inGarden]: garden,
    [inStudio]: studio,
  });
  assert.equal(row(busy, garden)?.waiting, 1);
  const decision = command({
    kind: 'decide',
    id: inGarden,
    approval: busy.detail!.approval!.id,
    accept: true,
  });
  assert.deepEqual((await host.ask(phone, decision)).body, { id: inGarden });
  assert.deepEqual((await host.ask(phone, { kind: 'receipt', key: decision.key })).body, { id: inGarden });
  await until(async () => (await host.state(phone, inGarden)).detail?.messages.at(-1)?.text === 'true');
  const queue = (await host.state(phone, inStudio)).detail!.queue!;
  const more = command({ kind: 'send', id: inStudio, prompt: 'More', mode: 'queue', stamp: queue });
  assert.equal((await host.ask(phone, more)).status, 200);

  // Nothing new: the answer stays small. A change in any project ends that.
  const { cursor } = await until(async () => {
    const snapshot = await host.state(phone);
    return snapshot.threads.every((item) => item.status === 'idle') && snapshot;
  });
  assert.deepEqual((await host.ask(phone, { kind: 'state', cursor })).body, { unchanged: true });
  await create('Again', studio);
  assert.ok((await host.ask(phone, { kind: 'state', cursor })).body.cursor !== cursor);
});

test('a moved thread cannot receive a draft or a file request intended for its old project', async (t) => {
  const host = await computer(t);
  const { phone } = await host.pair('control');
  const { stamp } = (await host.state(phone)).accounts[0];
  const create = command({ kind: 'create', provider: 'demo', project: 'scratch', stamp, prompt: 'Outline' });
  const { id } = (await host.ask(phone, create)).body;
  const first = await until(async () => {
    const { detail } = await host.state(phone, id);
    return detail?.status === 'idle' && detail;
  });
  assert.ok(first.queue && first.destination);
  const send = { kind: 'send', id, mode: 'queue', prompt: 'Follow up', stamp: first.queue };
  assert.equal(await host.move(id, 'garden'), null);
  assert.equal((await host.open(host.ids.garden)).status, 200);
  const { detail } = await host.state(phone, id);
  assert.equal(detail?.project, host.ids.garden);
  assert.ok(detail?.queue && detail.destination);
  assert.notEqual(detail.destination, first.destination);
  assert.equal((await host.ask(phone, command(send))).status, 409);
  assert.equal((await host.ask(phone, { kind: 'changes', id, project: first.project })).status, 409);
  assert.equal((await host.ask(phone, command({ ...send, stamp: detail.queue }))).status, 200);
});

test('a secondary storage fault stops only its project and leaves other receipts readable', async (t) => {
  const host = await computer(t);
  const { garden, studio } = host.ids;
  await host.open(garden);
  await host.open(studio);
  const { phone } = await host.pair('control');
  const { phone: watch } = await host.pair('watch');
  const { stamp } = (await host.state(phone)).accounts[0];
  const create = (project: string) =>
    command({ kind: 'create', provider: 'demo', prompt: 'Ask before changing files', stamp, project });
  const { id } = (await host.ask(phone, create(garden))).body;
  const before = await until(async () => {
    const snapshot = await host.state(phone, id);
    return snapshot.detail?.approval && snapshot;
  });
  const decision = command({ kind: 'decide', id, approval: before.detail!.approval!.id, accept: true });
  const db = new DatabaseSync(host.db('garden'));
  try {
    db.exec(`CREATE TRIGGER reject_decision AFTER INSERT ON receipts
      BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`);
    assert.equal((await host.ask(phone, decision)).status, 503);
    const failed = await host.state(phone, id);
    assert.notEqual(failed.cursor, before.cursor);
    assert.ok(failed.draining && failed.writeFailed);
    assert.equal(failed.detail?.status, 'interrupted');
    assert.equal(failed.detail?.approval, undefined);
    assert.equal(failed.detail?.queue, undefined);
    assert.equal(failed.detail?.stop, undefined);
    for (const stale of [decision, create(garden)]) {
      assert.equal((await host.ask(phone, stale)).status, 503);
      assert.equal((await host.ask(watch, stale)).status, 403);
    }
    const inbox = await host.state(phone);
    assert.equal(inbox.draining, false);
    assert.equal(inbox.writeFailed, undefined);
    assert.deepEqual(
      inbox.projects?.filter((p) => p.writeFailed).map((p) => p.id),
      [garden],
    );
    const healthy = create(studio);
    const response = await host.ask(phone, healthy);
    assert.equal(response.status, 200);
    assert.equal((await host.state(phone, response.body.id)).writeFailed, undefined);
    db.exec('ALTER TABLE receipts RENAME TO unavailable_receipts');
    try {
      const receipt = (key: string) => host.ask(phone, { kind: 'receipt', key });
      assert.deepEqual((await receipt(healthy.key)).body, response.body);
      assert.equal((await receipt(decision.key)).status, 503);
    } finally {
      db.exec('ALTER TABLE unavailable_receipts RENAME TO receipts');
    }
  } finally {
    db.close();
  }
});

test('revocation while resolving a saved project prevents its queue from starting', async (t) => {
  const host = await computer(t);
  const { phone } = await host.pair('control');
  const { phone: reader } = await host.pair('watch');
  const resolve = host.catalog.resolve.bind(host.catalog);
  host.catalog.resolve = async (request) => {
    const target = await resolve(request);
    await host.owner({ kind: 'revoke', id: phone.id });
    return target;
  };
  const project = host.ids.garden;
  assert.equal((await host.ask(phone, { kind: 'open', project })).status, 403);
  assert.ok(!(await host.state(reader)).projects?.some((p) => p.id === project));
});

test('a Watch phone sees open projects only and can’t open one', async (t) => {
  const host = await computer(t);
  const { garden, studio } = host.ids;
  await host.open(garden);
  const { phone } = await host.pair('watch');
  const { projects } = await host.state(phone);
  assert.ok(projects!.some((p) => p.id === garden) && !projects!.some((p) => p.id === studio));
  assert.equal((await host.ask(phone, { kind: 'open', project: studio })).status, 403);
  await host.owner({ kind: 'revoke', id: phone.id });
  assert.equal((await host.ask(phone, { kind: 'state' })).status, 403);
});

test('a phone paired with one project keeps only that project', async (t) => {
  const host = await computer(t);
  await host.restart(false);
  const { phone, link } = await host.pair('control');
  assert.equal(link.all, false);
  const snapshot = await host.state(phone);
  assert.equal(snapshot.projects, undefined);
  assert.equal((await host.ask(phone, { kind: 'open', project: host.ids.studio })).status, 404);

  // Old keys keep their scope even while the service offers new, broader pairings.
  await host.restart(true, 'garden');
  await host.open(host.ids.studio);
  const { phone: computerPhone } = await host.pair('control');
  const create = (stamp: string) =>
    command({
      kind: 'create',
      provider: 'demo',
      project: host.ids.studio,
      prompt: 'Other project',
      stamp,
    });
  const other = await host.ask(computerPhone, create((await host.state(computerPhone)).accounts[0].stamp));
  assert.equal(other.status, 200);
  const legacy = await host.state(phone, other.body.id);
  assert.equal(legacy.detail, undefined);
  assert.equal(legacy.projects, undefined);
  assert.equal((await host.ask(phone, create(legacy.accounts[0].stamp))).status, 400);
  assert.equal((await host.state(phone)).total, 0);

  // A service that starts with another folder doesn't widen it.
  await host.restart(true);
  const { phone: wide } = await host.pair('control');
  assert.equal((await host.ask(phone, { kind: 'state' })).status, 423);
  assert.equal((await host.state(wide)).projects!.length > 1, true);
});

test('a private HTTPS address reaches the companion and nothing else', async (t) => {
  const host = await computer(t);
  const { phone } = await host.pair('control');
  const at = 'https://studio.example.test:8443';
  const challenge = { id: phone.id, audience: phone.audience };
  assert.equal((await host.send('phone/challenge', challenge, { at })).status, 403);
  assert.equal(
    (await host.send('phones', { kind: 'address', address: 'http://studio' }, { owner: true })).status,
    400,
  );
  const set = await host.owner({ kind: 'address', address: 'studio.example.test:8443/phone' });
  assert.equal(set.address, at);
  assert.equal(set.path, at + '/phone');
  assert.equal((await host.ask(phone, { kind: 'state' }, at)).status, 200);
  for (const other of ['https://studio.example.test', 'https://evil.example.test:8443'])
    assert.equal((await host.ask(phone, { kind: 'state' }, other)).status, 403);
  assert.equal((await host.send('state', undefined, { at, owner: true })).status, 403);
  assert.equal((await host.send('phones', undefined, { at, owner: true })).status, 403);
  assert.equal((await host.send('unlock', 'x', { at })).status, 403);
  await host.restart();
  assert.equal((await host.owner()).address, at);
  await host.owner({ kind: 'address', address: null });
  assert.equal((await host.send('phone/challenge', challenge, { at })).status, 403);

  assert.equal(phoneAddress('https://a.example.test/'), 'https://a.example.test');
  for (const bad of ['', 'http://a.b', 'https://a.b/x', 'https://u:p@a.b', 'https://a.b/?q', 'localhost'])
    assert.equal(phoneAddress(bad), undefined, bad);
});

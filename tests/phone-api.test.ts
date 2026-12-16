import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { openHome } from '../apps/server/src/runtime.ts';
import { serve } from '../apps/server/src/server.ts';
import type { PhoneDevice, PhoneRole } from '../apps/server/src/phone-trust.ts';
import type { PhoneChanges, PhoneCommand, PhoneSnapshot } from '../packages/contracts/src/phone.ts';
import type { Account } from '../packages/contracts/src/index.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

type Phone = { id: string; audience: string; key: CryptoKey };
type Owner = {
  devices: PhoneDevice[];
  pending: PhoneDevice | null;
  invite: { code: string; role: PhoneRole; expiresAt: number } | null;
  project: string;
  machine: string;
  path: string;
};
type Receipt = { id: string };
const command = (command: PhoneCommand) => ({ kind: 'command', key: randomUUID(), command });

async function ok<T>(response: Promise<Response>): Promise<T> {
  const r = await response;
  assert.ok(r.ok, `Expected success for ${r.url}, got ${r.status}`);
  return r.json();
}

async function refused(response: Promise<Response>, status?: number) {
  const r = await response;
  await r.text();
  if (status) assert.equal(r.status, status, r.url);
  else assert.ok(r.status >= 400 && r.status < 500, `Expected refusal for ${r.url}, got ${r.status}`);
}

// The phone only has a signing key. No cookie jar, access key or direct Engine
// commands. Each retry signs the same action again under a fresh challenge.
async function fixture(t: TestContext, simulation?: Parameters<typeof serve>[0]['simulation']) {
  const root = mkdtempSync(join(tmpdir(), 'hive-phone-api-'));
  const home = openHome(join(root, 'state'));
  const cwd = join(root, 'demo');
  const other = join(root, 'other');
  let app: Awaited<ReturnType<typeof serve>> | undefined;
  let cookie = '';
  t.after(async () => {
    try {
      await app?.close();
    } finally {
      home.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  mkdirSync(cwd);
  mkdirSync(other);
  async function restart(project = cwd) {
    await app?.close();
    app = undefined;
    app = await serve({
      ...home.project(project),
      accountRoot: home.root,
      port: 0,
      limit: 1,
      available: ['demo'],
      simulation,
      discover: async () => {
        throw Error('Offline fixture');
      },
      sampleGpu: async () => [],
      sampleHost: () => syntheticSample(),
    });
    cookie = 'hive=' + app.createSession();
  }
  await restart();
  function http(path: string, data?: unknown, owner = false, origin = app!.origin) {
    return fetch(app!.origin + '/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json', ...(owner && { cookie }) },
      body: JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
  }
  const phones = (action?: unknown) => ok<Owner>(http('phones', action, true));
  const challenge = ({ id, audience }: Phone) => http('phone/challenge', { id, audience });
  async function enroll(role: PhoneRole) {
    const { invite, project, machine } = await phones({ kind: 'invite', role });
    assert.ok(invite);
    assert.equal(invite.role, role);
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    const raw = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey));
    const hash = createHash('sha256').update(raw).digest();
    const signup = { code: invite.code, name: 'Phone', publicKey: raw.toString('base64url') };
    const link = await ok<PhoneDevice & { audience: string; project: string; machine: string }>(
      http('phone/join', signup),
    );
    assert.equal(link.id, hash.toString('base64url'));
    assert.equal(link.fingerprint, hash.toString('hex').slice(0, 12));
    assert.equal(link.role, role);
    assert.equal(link.project, project);
    assert.equal(link.machine, machine);
    assert.equal(link.name, signup.name);
    assert.ok(link.audience);
    const { pending } = await phones();
    assert.equal(pending?.id, link.id);
    const decision = { kind: 'approve', id: link.id, role, createdAt: pending!.createdAt };
    return { phone: { id: link.id, audience: link.audience, key: keys.privateKey }, decision, signup };
  }
  async function pair(role: PhoneRole) {
    const { phone, decision } = await enroll(role);
    const result = await phones(decision);
    assert.ok(result.devices.some((d) => d.id === phone.id && d.role === role));
    assert.equal(result.pending, null);
    return phone;
  }
  async function packet(phone: Phone, action: unknown) {
    const { id, key } = phone;
    const { nonce, audience } = await ok<{ nonce: string; audience: string }>(challenge(phone));
    assert.equal(audience, phone.audience);
    const body = JSON.stringify(action);
    const payload = JSON.stringify(['hive/phone/v1', audience, id, nonce, body]);
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(payload),
    );
    return { id, audience, nonce, body, signature: Buffer.from(signature).toString('base64url') };
  }
  const invoke = async (phone: Phone, action: unknown) => http('phone/request', await packet(phone, action));
  const state = (phone: Phone, selected?: string) =>
    ok<PhoneSnapshot>(invoke(phone, { kind: 'state', selected }));
  async function approval(phone: Phone, selected: string, previous?: string) {
    // A demo /approval turn stays open until explicitly decided or stopped.
    // Check for the *next* approval so a delayed tick cannot satisfy this wait.
    const deadline = performance.now() + 10000;
    while (performance.now() < deadline) {
      const active = app!.threads().find((th) => th.id === selected)?.approval;
      if (active && active.id !== previous) {
        const { detail } = await state(phone, selected);
        assert.ok(detail?.approval && detail.approval.id === active.id);
        return { detail, approval: detail.approval };
      }
      await pause(25);
    }
    assert.fail('Demo did not reach the expected approval');
  }
  async function key(selected: string) {
    const deadline = performance.now() + 10000;
    while (performance.now() < deadline) {
      const secretRequest = app!.threads().find((th) => th.id === selected)?.secretRequest;
      if (secretRequest) return { secretRequest };
      await pause(25);
    }
    assert.fail('Demo did not ask for a key');
  }
  const drain = (value: boolean) => app!.setDraining(value);
  return {
    cwd,
    db: home.project(cwd).db,
    other,
    restart,
    http,
    phones,
    challenge,
    enroll,
    pair,
    packet,
    invoke,
    state,
    approval,
    key,
    drain,
  };
}

test('a phone cannot grant its own access, change the offered role or reuse an invitation', async (t) => {
  const f = await fixture(t);
  await refused(f.http('phones'), 401);
  await refused(f.http('phones', { kind: 'invite', role: 'control' }), 401);
  const { phone, decision, signup } = await f.enroll('watch');
  await refused(f.http('phone/join', signup), 410);
  await refused(f.challenge(phone), 425);
  await refused(f.http('phones', decision), 401);
  await refused(f.http('phones', { ...decision, role: 'control' }, true), 409);
  await refused(f.http('phones', { ...decision, createdAt: decision.createdAt + 1 }, true), 409);
  await refused(f.challenge(phone), 425);
  const rejected = await f.phones({ ...decision, kind: 'reject' });
  assert.equal(rejected.pending, null);
  assert.deepEqual(rejected.devices, []);
  await refused(f.challenge(phone), 403);
  const { invite } = await f.phones({ kind: 'invite', role: 'watch' });
  assert.ok(invite);
  assert.equal((await f.phones({ kind: 'cancel' })).invite, null);
  await refused(f.http('phone/join', { ...signup, code: invite.code }), 410);
});

test('each signed action needs a fresh challenge and cannot replace owner authentication', async (t) => {
  const f = await fixture(t);
  const phone = await f.pair('control');
  const state = { kind: 'state' };
  const packet = await f.packet(phone, state);
  await refused(f.http('state'), 401);
  await refused(f.http('command', packet), 401);
  await refused(f.http('phones', packet), 401);
  await refused(f.http('phone/request', state, true), 400);
  await refused(f.http('phone/request', packet, false, 'https://outside.invalid'), 403);
  const initial = await ok<PhoneSnapshot>(f.http('phone/request', packet));
  assert.deepEqual(initial.threads, []);
  await refused(f.http('phone/request', packet), 401);
  assert.deepEqual(await ok(f.invoke(phone, { ...state, cursor: initial.cursor })), { unchanged: true });
  const signed = await f.packet(phone, state);
  await refused(
    f.http('phone/request', { ...signed, body: JSON.stringify({ kind: 'state', cursor: initial.cursor }) }),
    401,
  );
  await refused(f.http('phone/request', signed), 401);
  const outstanding = await f.packet(phone, state);
  assert.deepEqual((await f.phones({ kind: 'revoke', id: phone.id })).devices, []);
  await refused(f.http('phone/request', outstanding), 403);
  await refused(f.challenge(phone), 403);
  await f.restart();
  await refused(f.challenge(phone), 403);
});

test('Watch sees project changes but cannot send commands, including a replay of a controller receipt', async (t) => {
  const f = await fixture(t);
  execFileSync('git', ['init', '-q'], { cwd: f.cwd, timeout: 5000, windowsHide: true });
  writeFileSync(join(f.cwd, 'review.md'), 'Visible change');
  writeFileSync(join(f.cwd, '.env.test'), 'excluded fixture');
  const controller = await f.pair('control');
  const watcher = await f.pair('watch');
  const start = await f.state(controller);
  const demo = start.accounts.find((account) => account.provider === 'demo');
  assert.ok(demo);
  const create = command({ kind: 'create', provider: 'demo', prompt: '/approval', stamp: demo.stamp });
  await refused(f.invoke(watcher, create), 403);
  for (const bad of [
    { kind: 'permission', mode: 'auto' },
    { ...create, command: { kind: 'configure', id: randomUUID(), provider: 'demo' } },
    { ...create, command: { ...create.command, isolated: false } },
    { ...create, command: { ...create.command, attachments: [] } },
    { ...create, command: { ...create.command, stamp: 'a'.repeat(43) } },
    { ...create, command: { ...create.command, provider: 'claude', accountId: randomUUID() } },
  ])
    await refused(f.invoke(controller, bad));
  assert.equal((await f.state(controller)).total, 0);
  const { id } = await ok<Receipt>(f.invoke(controller, create));
  await refused(f.invoke(watcher, create), 403);
  const { approval } = await f.approval(controller, id);
  await refused(f.invoke(watcher, command({ kind: 'decide', id, approval: approval.id, accept: true })), 403);
  const watch = await f.state(watcher, id);
  assert.equal(watch.detail?.status, 'approval');
  assert.deepEqual(watch.accounts, []);
  assert.equal(watch.detail?.queue, undefined);
  assert.equal(watch.detail?.stop, undefined);
  assert.equal(watch.detail?.steer, undefined);
  const list = { kind: 'changes', id };
  const changes = await ok<PhoneChanges>(f.invoke(watcher, list));
  assert.deepEqual(changes.paths, ['review.md']);
  const diff = await ok<PhoneChanges>(f.invoke(watcher, { ...list, file: 'review.md' }));
  assert.match(diff.patch!, /\+Visible change/);
  for (const file of ['.env.test', '../state/phone-trust.sqlite', '*'])
    await refused(f.invoke(watcher, { ...list, file }));
  assert.equal((await f.state(controller, id)).detail?.approval?.id, approval.id);
});

test('a cached account choice expires on a permission change and an updating host blocks new work', async (t) => {
  const f = await fixture(t);
  const phone = await f.pair('control');
  const select = async () => {
    const demo = (await f.state(phone)).accounts.find((a) => a.provider === 'demo');
    assert.ok(demo);
    return command({ kind: 'create', provider: 'demo', prompt: '/approval', stamp: demo.stamp });
  };
  const stale = await select();
  await ok(f.http('permission', 'ask', true));
  await refused(f.invoke(phone, stale), 409);
  const create = await select();
  f.drain(true);
  await refused(f.invoke(phone, create), 503);
  const updating = await f.state(phone);
  assert.equal(updating.draining, true);
  assert.equal(updating.total, 0);
  f.drain(false);
  const { id } = await ok<Receipt>(f.invoke(phone, create));
  const { detail } = await f.approval(phone, id);
  assert.equal(detail.permission, 'ask');
});

test('a failed owner approval invalidates the phone cursor without a new revision', async (t) => {
  let allowed: boolean | undefined;
  // No streaming or steering events that could change the revision during approval.
  const f = await fixture(t, async ({ approve }) => {
    allowed = await approve('Apply the simulated edit?');
  });
  await ok(f.http('permission', 'ask', true));
  const phone = await f.pair('control');
  const watch = await f.pair('watch');
  const demo = (await f.state(phone)).accounts.find((a) => a.provider === 'demo');
  assert.ok(demo);
  const create = command({ kind: 'create', provider: 'demo', prompt: '/approval', stamp: demo.stamp });
  const { id } = await ok<Receipt>(f.invoke(phone, create));
  const { approval } = await f.approval(phone, id);
  // Both snapshots have draining=true and no action stamps. The storage
  // failure alone must invalidate the phone's cached approval.
  f.drain(true);
  const before = await f.state(phone, id);
  assert.equal(before.draining, true);
  assert.equal(before.writeFailed, undefined);
  assert.equal(before.detail?.approval?.id, approval.id);
  const poll = { kind: 'state', selected: id, cursor: before.cursor };
  assert.deepEqual(await ok(f.invoke(phone, poll)), { unchanged: true });
  const revision = async () => (await ok<{ revision: number }>(f.http('state', undefined, true))).revision;
  const saved = await revision();
  const decide = command({ kind: 'decide', id, approval: approval.id, accept: true });
  const db = new DatabaseSync(f.db);
  try {
    db.exec(`CREATE TRIGGER reject_approval AFTER INSERT ON receipts
      BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`);
    await refused(f.http('command', { key: randomUUID(), command: decide.command }, true), 503);
  } finally {
    try {
      db.exec('DROP TRIGGER IF EXISTS reject_approval');
    } finally {
      db.close();
    }
  }
  f.drain(false);
  const failed = await ok<PhoneSnapshot>(f.invoke(phone, poll));
  assert.equal(await revision(), saved);
  assert.equal(failed.draining, true);
  assert.equal(failed.writeFailed, true);
  assert.notEqual(failed.cursor, before.cursor);
  assert.equal(failed.detail?.status, 'interrupted');
  assert.equal(failed.detail?.question, false);
  assert.equal(failed.detail?.approval, undefined);
  assert.equal(failed.detail?.queue, undefined);
  assert.equal(failed.detail?.stop, undefined);
  assert.equal(allowed, false);
  // The decision has expired, but the demo account stamp is still valid for a new request.
  for (const request of [decide, { ...create, key: randomUUID() }]) {
    await refused(f.invoke(watch, request), 403);
    await refused(f.invoke(phone, request), 503);
    assert.deepEqual(await ok(f.invoke(phone, { kind: 'receipt', key: request.key })), { id: null });
  }
  assert.deepEqual(await ok(f.invoke(phone, { kind: 'receipt', key: create.key })), { id });
  await f.restart();
  const restored = await f.state(phone, id);
  assert.equal(restored.total, 1);
  assert.equal(restored.writeFailed, undefined);
  assert.equal(restored.detail?.status, 'interrupted');
  assert.equal(restored.detail?.approval, undefined);
});

test('fresh signatures replay create, queue and decide once, while stale controls cannot affect the next turn', async (t) => {
  const f = await fixture(t);
  await ok(f.http('permission', 'ask', true));
  const phone = await f.pair('control');
  const initial = await f.state(phone);
  const demo = initial.accounts.find((a) => a.provider === 'demo');
  assert.ok(demo);
  const create = command({ kind: 'create', provider: 'demo', prompt: '/approval first', stamp: demo.stamp });
  const receipt = await ok<Receipt>(f.invoke(phone, create));
  const { id } = receipt;
  const first = await f.approval(phone, id);
  assert.equal(first.detail.permission, 'ask');
  assert.ok(first.detail.stop && first.detail.queue && first.detail.steer);
  assert.deepEqual(await ok(f.invoke(phone, create)), receipt);
  await refused(f.invoke(phone, { ...create, command: { ...create.command, prompt: 'changed' } }), 409);
  const steer = command({
    kind: 'send',
    id,
    mode: 'steer',
    prompt: 'Stay focused',
    stamp: first.detail.steer,
  });
  assert.deepEqual(await ok(f.invoke(phone, steer)), receipt);
  assert.deepEqual(await ok(f.invoke(phone, steer)), receipt);
  const queue = command({
    kind: 'send',
    id,
    mode: 'queue',
    prompt: '/approval second',
    stamp: first.detail.queue,
  });
  assert.deepEqual(await ok(f.invoke(phone, queue)), receipt);
  assert.deepEqual(await ok(f.invoke(phone, queue)), receipt);
  const queued = (await f.state(phone, id)).detail;
  assert.equal(queued?.queued, 1);
  assert.equal(queued?.messages.filter((m) => m.text === 'Steer: Stay focused').length, 1);
  // A fresh Stop includes the newly queued work. The earlier one must not cancel it.
  await refused(f.invoke(phone, command({ kind: 'stop', id, stamp: first.detail.stop })), 409);
  // Relaxing the desktop default cannot relax the phone's queued Ask turn.
  await ok(f.http('permission', 'auto', true));
  const decide = command({ kind: 'decide', id, approval: first.approval.id, accept: false });
  assert.deepEqual(await ok(f.invoke(phone, decide)), receipt);
  const next = await f.approval(phone, id, first.approval.id);
  assert.equal(next.detail.permission, 'ask');
  assert.deepEqual(await ok(f.invoke(phone, decide)), receipt);
  await refused(f.invoke(phone, { ...decide, key: randomUUID() }), 409);
  await refused(f.invoke(phone, { ...decide, command: { ...decide.command, accept: true } }), 409);
  await refused(f.invoke(phone, command({ kind: 'stop', id, stamp: first.detail.stop })), 409);
  await refused(f.invoke(phone, { ...steer, key: randomUUID() }), 409);
  const current = await f.state(phone, id);
  assert.equal(current.permission, 'auto');
  assert.equal(current.total, 1);
  assert.equal(current.detail?.queued, 0);
  assert.equal(current.detail?.approval?.id, next.approval.id);
  assert.equal(current.detail?.messages.filter((m) => m.text === 'Denied.').length, 1);
  assert.ok(current.detail?.stop);
  const stop = command({ kind: 'stop', id, stamp: current.detail.stop });
  assert.deepEqual(await ok(f.invoke(phone, stop)), receipt);
  assert.equal((await f.state(phone, id)).detail?.status, 'stopped');
  const outstanding = await f.packet(phone, { kind: 'state' });
  await f.restart();
  await refused(f.http('phone/request', outstanding), 401);
  assert.deepEqual(await ok(f.invoke(phone, create)), receipt);
  assert.deepEqual(await ok(f.invoke(phone, decide)), receipt);
  assert.equal((await f.state(phone, id)).detail?.status, 'stopped');
  await f.restart(f.other);
  await refused(f.challenge(phone), 423);
  assert.deepEqual((await f.phones()).devices, []);
  await f.restart();
  assert.equal((await f.state(phone, id)).detail?.status, 'stopped');
});

test('a phone sees that a key is wanted, and can only stop the chat', async (t) => {
  const f = await fixture(t);
  const phone = await f.pair('control');
  const demo = (await f.state(phone)).accounts.find((account) => account.provider === 'demo');
  assert.ok(demo);
  const { id } = await ok<Receipt>(
    f.invoke(phone, command({ kind: 'create', provider: 'demo', prompt: '/key', stamp: demo.stamp })),
  );
  const { secretRequest } = await f.key(id);
  const snapshot = await f.state(phone, id);
  assert.equal(snapshot.threads[0].question, true);
  assert.equal(snapshot.detail?.approval, undefined);
  assert.equal(snapshot.detail?.reason, 'Enter the key on your computer.');
  assert.equal(snapshot.detail?.queue, undefined);
  assert.equal(snapshot.detail?.steer, undefined);
  // Neither the request nor what it would run reaches the phone.
  for (const text of [secretRequest.id, secretRequest.keys[0].name, 'A simulated command'])
    assert.ok(!JSON.stringify(snapshot).includes(text));
  await refused(
    f.invoke(phone, command({ kind: 'decide', id, approval: secretRequest.id, accept: true })),
    409,
  );
  assert.ok((await f.key(id)).secretRequest);
  assert.ok(snapshot.detail?.stop);
  await ok(f.invoke(phone, command({ kind: 'stop', id, stamp: snapshot.detail.stop })));
  const after = await f.state(phone, id);
  assert.equal(after.detail?.status, 'stopped');
  assert.equal(after.threads[0].question, false);
});

test('a Control phone can start one bounded Swarm on this host and stop its waiting and active agents', async (t) => {
  const f = await fixture(t);
  const phone = await f.pair('control');
  const watch = await f.pair('watch');
  const select = async () => {
    const demo = (await f.state(phone)).accounts.find((a) => a.provider === 'demo');
    assert.ok(demo?.swarmStamp);
    assert.notEqual(demo.swarmStamp, demo.stamp);
    const solo = { kind: 'create', provider: 'demo', prompt: '/approval', stamp: demo.stamp } as const;
    const swarm = { ...solo, chatMode: 'swarm', stamp: demo.swarmStamp } as const;
    return { solo, swarm };
  };
  const old = await select();
  await ok(f.http('permission', 'ask', true));
  const { solo, swarm } = await select();
  const create = command(swarm);
  await refused(f.invoke(watch, create), 403);
  await refused(f.invoke(phone, command(old.swarm)), 409);
  await refused(f.invoke(phone, command({ ...swarm, stamp: solo.stamp })), 409);
  await refused(f.invoke(phone, command({ ...solo, stamp: swarm.stamp })), 409);
  for (const extra of [
    { reviewers: [{ provider: 'demo', focus: 'Injected assignment' }] },
    { delegate: true },
    { chatMode: 'zerg' },
    { separateWorkers: true },
  ])
    await refused(f.invoke(phone, { ...create, command: { ...swarm, ...extra } }), 400);
  assert.equal((await f.state(phone)).total, 0);

  const receipt = await ok<Receipt>(f.invoke(phone, create));
  const { id } = receipt;
  assert.deepEqual(await ok(f.invoke(phone, create)), receipt);
  await refused(f.invoke(phone, { ...create, command: solo }), 409);

  // This host has one execution slot. The second agent must wait for it even
  // when both agents can work independently.
  const deadline = performance.now() + 10000;
  let current = await f.state(phone, id);
  while (!current.threads.some((th) => th.parent === id && th.question) && performance.now() < deadline) {
    await pause(50);
    current = await f.state(phone, id);
  }
  assert.equal(current.total, 3);
  assert.equal(current.detail?.chatMode, 'swarm');
  assert.equal(current.detail?.agents, 2);
  assert.equal(current.detail?.status, 'waiting');
  const children = current.threads.filter((th) => th.parent === id);
  assert.deepEqual(children.map((th) => th.status).sort(), ['approval', 'queued']);
  assert.ok(children.every((th) => th.provider === 'demo'));
  const active = children.find((th) => th.question)!;
  const { approval, detail } = await f.approval(phone, active.id);
  assert.equal(detail.permission, 'ask');

  // Reconnect using only the signing key, with no prior cursor or session.
  const reconnected = { ...phone };
  assert.equal((await f.state(reconnected, active.id)).detail?.approval?.id, approval.id);
  assert.equal((await f.state(watch, id)).detail?.stop, undefined);
  assert.ok(current.detail?.stop);
  const stop = command({ kind: 'stop', id, stamp: current.detail.stop });
  await refused(f.invoke(watch, stop), 403);
  assert.deepEqual(await ok(f.invoke(reconnected, stop)), receipt);
  const after = await f.state(phone, id);
  assert.equal(after.total, 3);
  for (const thread of after.threads) {
    assert.equal(thread.status, 'stopped');
    assert.equal(thread.queued, 0);
    assert.equal(thread.question, false);
  }
  await refused(
    f.invoke(phone, command({ kind: 'decide', id: active.id, approval: approval.id, accept: true })),
    409,
  );
  await f.restart();
  assert.deepEqual(await ok(f.invoke(phone, create)), receipt);
  assert.equal((await f.state(phone, id)).detail?.status, 'stopped');
  assert.equal((await f.state(phone)).total, 3);
});

test('alerts need separate computer and phone consent, and revocation invalidates pending opt-ins', async (t) => {
  // A fresh project with no work or approvals exercises registration only.
  const f = await fixture(t);
  const phone = await f.pair('control');
  const enable = { kind: 'alerts', id: phone.id, enabled: true };
  const subscribe = { kind: 'alerts', token: 'ExpoPushToken[tokendummy]' };
  const off = { enabled: false, subscribed: false };
  const offered = { enabled: true, subscribed: false };
  const on = { enabled: true, subscribed: true };
  assert.deepEqual((await f.state(phone)).alerts, off);
  await refused(f.invoke(phone, subscribe), 403);
  await refused(f.http('phones', enable), 401);
  await f.phones(enable);
  assert.deepEqual((await f.state(phone)).alerts, offered);
  await refused(f.invoke(phone, { ...subscribe, token: 'invalid' }), 400);
  assert.deepEqual(await ok(f.invoke(phone, subscribe)), on);
  const state = await f.state(phone);
  assert.equal(state.total, 0);
  assert.deepEqual(state.alerts, on);
  assert.ok(!JSON.stringify([state, await f.phones()]).includes(subscribe.token));
  assert.deepEqual(await ok(f.invoke(phone, { kind: 'alerts', token: null })), offered);
  assert.deepEqual(await ok(f.invoke(phone, subscribe)), on);
  await f.phones({ ...enable, enabled: false });
  assert.deepEqual((await f.state(phone)).alerts, off);
  await refused(f.invoke(phone, subscribe), 403);
  await f.phones(enable);
  assert.deepEqual((await f.state(phone)).alerts, offered);
  const stale = await f.packet(phone, subscribe);
  await f.phones({ kind: 'revoke', id: phone.id });
  await refused(f.http('phone/request', stale), 403);
  await refused(f.http('phones', enable, true), 409);
  assert.deepEqual((await f.phones()).devices, []);
});

// Use scripted profiles directly so removing one never touches a provider CLI.
test('phone drafts stay bound to connected lead and team accounts, including the actual attempt and permission', async (t) => {
  const { Engine } = await import('../packages/core/src/engine.ts');
  const { openPhones, PhoneFault } = await import('../apps/server/src/phones.ts');
  const lead = {
    id: randomUUID(),
    provider: 'codex' as const,
    label: 'Main',
    connected: true,
    verified: true,
  };
  const reviewer = {
    id: randomUUID(),
    provider: 'claude' as const,
    label: 'Review',
    connected: true,
    verified: true,
    mismatch: false,
  };
  const profiles: Account[] = [lead, reviewer];
  const cwd = mkdtempSync(join(tmpdir(), 'hive-phone-accounts-'));
  const engine = new Engine({
    db: ':memory:',
    cwd,
    available: ['codex', 'claude'],
    blocked: () => null,
    connected: () => true,
    autoTitles: () => false,
    run: async ({ signal, approve, onSteer }) => {
      onSteer(async () => {});
      await approve('Scripted decision');
      signal.throwIfAborted();
    },
  });
  const api = openPhones({
    cwd,
    projects: () => [
      { id: 'scratch', name: 'Demo', engine, isolable: async () => false, view: () => undefined },
    ],
    available: ['codex', 'claude'],
    accounts: () => profiles,
    permission: () => 'auto',
    draining: () => false,
    isolationEnabled: () => false,
  });
  t.after(async () => {
    await api.close();
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const { invite } = api.owner('/phone', { kind: 'invite', role: 'control' });
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url');
  const { id, audience } = (await api.remote('/api/phone/join', {
    name: 'Phone',
    code: invite!.code,
    publicKey,
  })) as { id: string; audience: string };
  api.owner('/phone', {
    kind: 'approve',
    id,
    role: 'control',
    createdAt: api.owner('/phone').pending!.createdAt,
  });
  async function send<T>(action: unknown) {
    const { nonce } = (await api.remote('/api/phone/challenge', { id, audience })) as { nonce: string };
    const body = JSON.stringify(action);
    const payload = JSON.stringify(['hive/phone/v1', audience, id, nonce, body]);
    const bytes = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keys.privateKey,
      new TextEncoder().encode(payload),
    );
    return (await api.remote('/api/phone/request', {
      audience,
      id,
      nonce,
      body,
      signature: Buffer.from(bytes).toString('base64url'),
    })) as T;
  }
  const details = async (selected: string) =>
    (await send<PhoneSnapshot>({ kind: 'state', selected })).detail!;
  const offered = async () => (await send<PhoneSnapshot>({ kind: 'state' })).accounts.map((a) => a.label);
  assert.deepEqual(await offered(), ['Main', 'Review']);
  profiles[1] = { ...reviewer, billing: 'api' };
  assert.deepEqual(await offered(), ['Main', 'Review · API billing']);
  profiles[1] = reviewer;
  const make = (team = false) =>
    engine.command(randomUUID(), {
      kind: 'create',
      provider: 'codex',
      accountId: lead.id,
      prompt: 'Run the check',
      ...(team && {
        chatMode: 'swarm' as const,
        reviewers: [{ provider: 'claude' as const, accountId: reviewer.id, focus: 'Inspect' }],
      }),
    });
  const thread = make();
  const original = await details(thread);
  assert.ok(original.queue);
  const write = command({
    kind: 'send',
    id: thread,
    prompt: 'Follow up',
    mode: 'queue',
    stamp: original.queue,
  });
  const conflict = (e: unknown) => e instanceof PhoneFault && e.status === 409;
  profiles[0] = { ...lead, label: 'Another profile label' };
  assert.notEqual((await details(thread)).destination, original.destination);
  await assert.rejects(send(write), conflict);
  profiles[0] = lead;
  lead.connected = false;
  const offline = await details(thread);
  assert.equal(offline.queue, undefined);
  assert.ok(offline.stop);
  await assert.rejects(send(write), conflict);
  assert.deepEqual(await send({ kind: 'receipt', key: write.key }), { id: null });
  lead.connected = true;
  engine.tick();
  const current = await details(thread);
  assert.ok(current.approval && current.steer);
  assert.notEqual(current.destination, original.destination);
  await assert.rejects(send(write), conflict);
  const turn = engine.list.find((t) => t.id === thread)!.active!;
  await engine.setTurnPermission(thread, turn.id, 'ask');
  const changed = await details(thread);
  assert.notEqual(changed.destination, current.destination);
  lead.connected = false;
  const pending = await details(thread);
  assert.equal(pending.steer, undefined);
  assert.equal(pending.approval?.id, current.approval.id);
  assert.ok(pending.stop);
  await send(command({ kind: 'stop', id: thread, stamp: pending.stop }));
  lead.connected = true;
  const team = make(true);
  const previous = await details(team);
  assert.ok(previous.queue);
  const nextRound = command({
    kind: 'send',
    id: team,
    prompt: 'Another round',
    mode: 'queue',
    stamp: previous.queue,
  });
  profiles[1] = { ...reviewer, billing: 'api' };
  assert.notEqual((await details(team)).destination, previous.destination);
  await assert.rejects(send(nextRound), conflict);
  profiles[1] = reviewer;
  reviewer.mismatch = true;
  assert.equal((await details(team)).queue, undefined);
  await assert.rejects(send(nextRound), conflict);
  assert.equal((await details(team)).queued, 1);
});

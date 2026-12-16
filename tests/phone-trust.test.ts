import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openPhoneTrust, type PhoneRole } from '../apps/server/src/phone-trust.ts';

const body = JSON.stringify({ prompt: 'private-fixture-🐝', action: 'inspect' });
type Trust = ReturnType<typeof openPhoneTrust>;

async function keyring() {
  const { subtle } = globalThis.crypto;
  const keys = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const raw = Buffer.from(await subtle.exportKey('raw', keys.publicKey));
  const publicKey = raw.toString('base64url');
  const hash = createHash('sha256').update(raw).digest();
  const id = hash.toString('base64url');
  const fingerprint = hash.toString('hex').slice(0, 12);
  return {
    publicKey,
    id,
    fingerprint,
    pair(trust: Trust, role: PhoneRole = 'watch') {
      const invitation = trust.invite(role);
      const phone = trust.join(invitation.code, 'My phone', publicKey);
      trust.approve(phone.id);
      return phone;
    },
    async sign(
      { nonce, audience }: ReturnType<Trust['challenge']>,
      message = body,
      device = id,
      domain = 'hive/phone/v1',
    ) {
      const bytes = new TextEncoder().encode(JSON.stringify([domain, audience, device, nonce, message]));
      const signature = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, bytes);
      return Buffer.from(signature).toString('base64url');
    },
  };
}

function home(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-phone-'));
  const project = join(root, 'project');
  mkdirSync(project);
  const handles: Trust[] = [];
  let at = 10_000;
  function open(cwd = project, storage: string | undefined = root) {
    const trust = openPhoneTrust(storage, cwd, () => at);
    handles.push(trust);
    return trust;
  }
  t.after(() => {
    for (const trust of handles) trust.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return { open, root, project, advance: (ms: number) => (at += ms) };
}

test('a code permits one request, approval is explicit, and the host chooses the role', async (t) => {
  const trust = home(t).open();
  const phone = await keyring();
  const { code, expiresAt } = trust.invite('watch');
  assert.match(code, /^[0-9a-f]{32}$/);
  assert.equal(expiresAt, 310_000);
  assert.throws(() => trust.join('wrong', 'Phone', phone.publicKey));
  assert.equal(trust.pending(), null);
  const device = trust.join(code, ' Phone ', phone.publicKey);
  const expected = {
    id: phone.id,
    name: 'Phone',
    fingerprint: phone.fingerprint,
    role: 'watch',
    createdAt: 10_000,
  };
  assert.deepEqual(device, expected);
  assert.deepEqual(trust.pending(), expected);
  assert.deepEqual(trust.list(), []);
  assert.equal(trust.trusted(phone.id), undefined);
  assert.throws(() => trust.challenge(phone.id));
  assert.throws(() => trust.join(code, 'Replay', phone.publicKey));
  assert.throws(() => trust.approve('wrong'));
  assert.throws(() => trust.reject('wrong'));
  device.role = 'control';
  trust.pending()!.role = 'control';
  trust.approve(phone.id);
  assert.deepEqual(trust.trusted(phone.id), expected);
  assert.deepEqual(trust.list(), [expected]);
  assert.equal(trust.pending(), null);
  assert.throws(() => trust.approve(phone.id));
  assert.throws(() => trust.join(code, 'Phone', phone.publicKey));
  assert.throws(() => phone.pair(trust, 'control'));
  assert.deepEqual(trust.trusted(phone.id), expected);
});

test('rotation, cancel, rejection, deadline, restart and a backwards clock invalidate invitations', async (t) => {
  const { open, advance } = home(t);
  const trust = open();
  const phone = await keyring();
  const request = (code: string, host = trust) => host.join(code, 'Phone', phone.publicKey);
  const invite = () => trust.invite('control').code;
  const first = invite();
  const second = invite();
  assert.throws(() => request(first));
  request(second);
  const third = invite();
  assert.equal(trust.pending(), null);
  assert.throws(() => trust.approve(phone.id));
  trust.cancel();
  assert.throws(() => request(third));
  const rejected = invite();
  request(rejected);
  trust.reject(phone.id);
  assert.throws(() => request(rejected));
  assert.throws(() => trust.approve(phone.id));
  const cancelled = invite();
  request(cancelled);
  trust.cancel();
  assert.throws(() => trust.approve(phone.id));
  const expired = invite();
  advance(300_000);
  assert.throws(() => request(expired));
  const late = invite();
  advance(299_999);
  request(late);
  advance(1);
  assert.equal(trust.pending(), null);
  assert.throws(() => trust.approve(phone.id));
  const rolledBack = invite();
  advance(-1);
  assert.throws(() => request(rolledBack));
  const stale = invite();
  trust.close();
  const restarted = open();
  assert.throws(() => request(stale, restarted));
  request(restarted.invite('watch').code, restarted);
  restarted.close();
  assert.equal(open().pending(), null);
});

test('only the approved WebCrypto key can sign the exact challenge, audience, domain, id and body', async () => {
  const trust = openPhoneTrust(undefined, tmpdir());
  try {
    const phone = await keyring();
    const other = await keyring();
    const control = phone.pair(trust, 'control');
    other.pair(trust);
    const { id } = phone;
    const challenge = trust.challenge(id);
    assert.match(challenge.nonce, /^[\w-]{32}$/);
    assert.equal(challenge.audience, trust.audience);
    const signature = await phone.sign(challenge);
    assert.deepEqual(trust.authenticate(id, challenge.nonce, body, signature), control);
    assert.throws(() => trust.authenticate(id, challenge.nonce, body, signature));
    const signatures = [
      (c: typeof challenge) => other.sign(c, body, id),
      (c: typeof challenge) => phone.sign({ ...c, audience: randomUUID() }),
      (c: typeof challenge) => phone.sign({ ...c, nonce: challenge.nonce }),
      (c: typeof challenge) => phone.sign(c, body, other.id),
      (c: typeof challenge) => phone.sign(c, body + ' '),
      (c: typeof challenge) => phone.sign(c, body, id, 'hive/phone/v2'),
      async (c: typeof challenge) => (await phone.sign(c)) + '=',
      async () => 'X'.repeat(86),
    ];
    for (const make of signatures) {
      const c = trust.challenge(id);
      const bad = await make(c);
      assert.throws(() => trust.authenticate(id, c.nonce, body, bad));
      const valid = await phone.sign(c);
      assert.throws(() => trust.authenticate(id, c.nonce, body, valid), 'a refusal consumes the nonce');
    }
    const wrong = trust.challenge(other.id);
    const proof = await phone.sign(wrong);
    assert.throws(() => trust.authenticate(id, wrong.nonce, body, proof));
    const a = trust.challenge(id);
    const b = trust.challenge(id);
    for (const c of [b, a]) {
      assert.deepEqual(trust.authenticate(id, c.nonce, body, await phone.sign(c)), control);
    }
  } finally {
    trust.close();
  }
});

test('challenges are bounded per device, expire at 30 seconds and expire on clock rollback', async (t) => {
  const { open, advance } = home(t);
  const trust = open();
  const phone = await keyring();
  const { id } = phone.pair(trust);
  const other = (await keyring()).pair(trust);
  const challenges = Array.from({ length: 8 }, () => trust.challenge(id));
  assert.throws(() => trust.challenge(id));
  assert.ok(trust.challenge(other.id));
  advance(29_999);
  const fresh = challenges[0];
  assert.equal(trust.authenticate(id, fresh.nonce, body, await phone.sign(fresh)).id, id);
  advance(1);
  const late = challenges[1];
  const proof = await phone.sign(late);
  assert.throws(() => trust.authenticate(id, late.nonce, body, proof));
  const future = trust.challenge(id);
  const early = await phone.sign(future);
  advance(-1);
  assert.throws(() => trust.authenticate(id, future.nonce, body, early));
  advance(1);
  assert.throws(() => trust.authenticate(id, future.nonce, body, early));
});

test('permissions persist per canonical project and host, revocation wins over issued challenges', async (t) => {
  const { open, root, project } = home(t);
  const alias = join(root, 'workspace-alias');
  symlinkSync(project, alias, 'junction');
  const secondProject = join(root, 'other');
  const secondHome = join(root, 'home');
  mkdirSync(secondProject);
  mkdirSync(secondHome, { mode: 0o700 });
  const first = open();
  const phone = await keyring();
  const device = phone.pair(first, 'control');
  const { id } = device;
  const old = first.challenge(id);
  const oldSignature = await phone.sign(old);
  first.close();
  const current = open(alias);
  assert.equal(first.audience, current.audience);
  assert.deepEqual(current.trusted(id), device);
  assert.throws(() => current.authenticate(id, old.nonce, body, oldSignature));
  const different = open(secondProject);
  const otherHost = open(project, secondHome);
  for (const other of [different, otherHost]) {
    assert.notEqual(other.audience, first.audience);
    assert.equal(other.trusted(id), undefined);
    assert.throws(() => other.challenge(id));
    phone.pair(other, 'watch');
  }
  const challenge = current.challenge(id);
  const signature = await phone.sign(challenge);
  const second = open();
  second.revoke(id);
  assert.throws(() => current.authenticate(id, challenge.nonce, body, signature));
  assert.equal(current.trusted(id), undefined);
  assert.deepEqual(current.list(), []);
  assert.throws(() => current.challenge(id));
  assert.throws(() => phone.pair(current));
  assert.throws(() => phone.pair(open()));
  assert.equal(different.trusted(id)?.role, 'watch');
  assert.equal(otherHost.trusted(id)?.role, 'watch');
  const next = await keyring();
  assert.deepEqual(open().list(), []);
  next.pair(current);
  const file = join(root, 'phone-trust.sqlite');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  const bytes = readFileSync(file);
  for (const privateData of [body, old.nonce, signature, project, secondProject]) {
    assert.ok(!bytes.includes(privateData));
  }
});

test('malformed keys, names, roles and oversized signed bodies cannot grant access', async (t) => {
  const trust = home(t).open();
  const phone = await keyring();
  assert.throws(() => trust.invite('admin' as PhoneRole));
  const { code } = trust.invite('watch');
  const zero = Buffer.alloc(65);
  zero[0] = 4;
  for (const invalid of [zero.toString('base64url'), phone.publicKey + '=', '', 'x'.repeat(87)]) {
    assert.throws(() => trust.join(code, 'Phone', invalid));
  }
  for (const name of ['', '  ', 'a'.repeat(65), 'Bob\nLaptop', 'Bob\u202ePhone', '\ud800', code]) {
    assert.throws(() => trust.join(code, name, phone.publicKey));
  }
  assert.equal(trust.pending(), null);
  const { id } = trust.join(code, 'Phone', phone.publicKey);
  trust.approve(id);
  const exact = 'é'.repeat(80_000);
  const c = trust.challenge(id);
  assert.equal(trust.authenticate(id, c.nonce, exact, await phone.sign(c, exact)).id, id);
  for (const invalid of ['', exact + 'x', '\ud800']) {
    const challenge = trust.challenge(id);
    const signed = await phone.sign(challenge, invalid);
    assert.throws(() => trust.authenticate(id, challenge.nonce, invalid, signed));
  }
});

test('two owners approving at the cap cannot exceed twelve devices or resurrect a revoked key', async (t) => {
  const { open } = home(t);
  const a = open();
  const b = open();
  for (let i = 0; i < 11; i++) (await keyring()).pair(a);
  const last = await keyring();
  const extra = await keyring();
  a.join(a.invite('control').code, 'A', last.publicKey);
  b.join(b.invite('control').code, 'B', extra.publicKey);
  a.approve(last.id);
  assert.throws(() => b.approve(extra.id));
  assert.throws(() => b.invite('watch'));
  assert.equal(b.list().length, 12);
  a.revoke(last.id);
  a.join(a.invite('watch').code, 'Another', extra.publicKey);
  extra.pair(b, 'control');
  b.revoke(extra.id);
  assert.throws(() => a.approve(extra.id));
  assert.equal(b.list().length, 11);
});

test('refuse a substituted or shared phone database without changing it', (t) => {
  const { root, open } = home(t);
  const path = join(root, 'phone-trust.sqlite');
  const decoy = join(root, 'decoy');
  writeFileSync(decoy, 'untouched', { mode: 0o600 });
  linkSync(decoy, path);
  assert.throws(() => open());
  assert.equal(readFileSync(decoy, 'utf8'), 'untouched');
  if (process.platform !== 'win32') {
    rmSync(path);
    symlinkSync(decoy, path);
    assert.throws(() => open());
    rmSync(path);
    writeFileSync(path, '', { mode: 0o600 });
    chmodSync(path, 0o644);
    assert.throws(() => open());
  }
});

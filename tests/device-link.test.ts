import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { openMachinePool } from '../apps/server/src/pool.ts';

const capabilities = {
  os: 'Linux',
  arch: 'x64',
  logicalCores: 8,
  memoryBytes: 16 * 1024 ** 3,
  gpus: [],
  encoders: [],
};
const activity = {
  agents: 2,
  cpuPercent: 23,
  memoryAvailable: 4 * 1024 ** 3,
  diskTotal: 120 * 1024 ** 3,
  diskAvailable: 24 * 1024 ** 3,
};

function machine(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-device-'));
  let handle = openDeviceLink(root);
  t.after(() => {
    handle.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    get link() {
      return handle;
    },
    restart() {
      handle.close();
      handle = openDeviceLink(root);
    },
    state: () => handle.request({ kind: 'state' }),
  };
}

test('copy codes require separate approval and a verified report before activity appears', (t) => {
  const a = machine(t),
    b = machine(t);
  const pool = openMachinePool(a.root);
  try {
    const invite = a.link.request({ kind: 'invite' });
    assert.ok(invite.code && invite.expiresAt && invite.expiresAt > Date.now());
    assert.equal(a.state().code, undefined);
    assert.throws(() => a.link.request({ kind: 'join', code: invite.code, name: 'Self' }));
    const joined = b.link.request({ kind: 'join', code: invite.code, name: 'Laptop' });
    assert.ok(joined.code);
    assert.equal(joined.expiresAt, invite.expiresAt);
    assert.equal(b.state().code, undefined);
    assert.equal(joined.targets.length, 1);
    const [target] = joined.targets;
    const submitted = a.link.request({ kind: 'submit', code: joined.code });
    assert.deepEqual(submitted.devices, [
      { id: b.link.deviceId, name: 'Laptop', status: 'pending', fingerprint: joined.fingerprint },
    ]);
    assert.throws(() => a.link.request({ kind: 'submit', code: joined.code }));
    assert.deepEqual(pool.machines(), []);
    assert.equal(a.link.accept(b.link.report(target, capabilities, activity)), false);
    assert.throws(() => a.link.request({ kind: 'approve', id: a.link.deviceId }));
    const approved = a.link.request({ kind: 'approve', id: b.link.deviceId });
    assert.equal(approved.devices[0].status, 'trusted');
    assert.equal(pool.machines()[0].activity, null);
    const report = b.link.report(target, capabilities, activity);
    assert.ok(b.link.owns(report, target));
    assert.ok(!b.link.owns(report, 'another'));
    assert.ok(!a.link.owns(report, target));
    const edited = { ...report, payload: report.payload.replace('"agents":2', '"agents":3') };
    assert.equal(b.link.owns(edited, target), false);
    assert.equal(a.link.accept(edited), false);
    assert.ok(a.link.accept(report));
    assert.equal(a.link.accept(report), false);
    assert.deepEqual(pool.machines()[0].activity, activity);
    const publicState = JSON.stringify([a.state(), b.state(), report, invite, joined]);
    assert.doesNotMatch(publicState, /PRIVATE KEY|"publicKey"|"privateKey"|"pem"/);
    if (process.platform !== 'win32')
      assert.equal(statSync(join(b.root, 'device-link.sqlite')).mode & 0o077, 0);
  } finally {
    pool.close();
  }
});

test('identity, counter, target, pending approval, revocation and leave survive restart', (t) => {
  const a = machine(t),
    b = machine(t);
  const join = b.link.request({
    kind: 'join',
    name: 'Worker',
    code: a.link.request({ kind: 'invite' }).code,
  });
  const [target] = join.targets;
  a.link.request({ kind: 'submit', code: join.code });
  a.restart();
  assert.equal(a.state().devices[0].status, 'pending');
  a.link.request({ kind: 'approve', id: b.link.deviceId });
  const first = b.link.report(target, capabilities, activity);
  assert.ok(a.link.accept(first));
  b.restart();
  a.restart();
  assert.equal(b.state().fingerprint, join.fingerprint);
  assert.deepEqual(b.state().targets, [target]);
  assert.ok(b.link.owns(first, target));
  assert.ok(!a.link.accept(first));
  assert.ok(a.link.accept(b.link.report(target, capabilities, activity)));
  assert.deepEqual(a.link.request({ kind: 'revoke', id: b.link.deviceId }).devices, []);
  a.restart();
  assert.equal(a.link.accept(b.link.report(target, capabilities, activity)), false);
  const retry = b.link.request({
    kind: 'join',
    code: a.link.request({ kind: 'invite' }).code,
    name: 'Worker',
  });
  assert.equal(retry.targets.length, 1);
  assert.throws(() => a.link.request({ kind: 'submit', code: retry.code }));
  b.link.request({ kind: 'leave', id: target });
  b.restart();
  assert.deepEqual(b.state().targets, []);
  assert.throws(() => b.link.report(target, capabilities, activity));
});

test('malformed or misdirected clipboard data never changes trust and invitations die on restart', (t) => {
  const a = machine(t),
    b = machine(t),
    c = machine(t);
  const invite = a.link.request({ kind: 'invite' });
  assert.ok(invite.code);
  for (const code of ['x'.repeat(4097), invite.code + '!', null, {}]) {
    assert.throws(() => b.link.request({ kind: 'join', name: 'Worker', code }));
  }
  for (const name of ['', 'x'.repeat(65), 'Office\nComputer', 'Bearer value']) {
    assert.throws(() => b.link.request({ kind: 'join', name, code: invite.code }));
  }
  assert.deepEqual(b.state().targets, []);
  assert.throws(() => a.link.request({ kind: 'submit', code: invite.code }));
  assert.throws(() => a.link.request({ kind: 'state', extra: true }));
  assert.equal(a.link.accept({}), false);
  const reply = b.link.request({ kind: 'join', name: 'Worker', code: invite.code });
  assert.throws(() => c.link.request({ kind: 'submit', code: reply.code }));
  a.restart();
  assert.throws(() => a.link.request({ kind: 'submit', code: reply.code }));
  assert.deepEqual(a.state().devices, []);
  const next = b.link.request({
    kind: 'join',
    name: 'Worker',
    code: a.link.request({ kind: 'invite' }).code,
  });
  a.link.request({ kind: 'submit', code: next.code });
  a.link.request({ kind: 'reject', id: b.link.deviceId });
  assert.deepEqual(a.state().devices, []);
  assert.throws(() => a.link.request({ kind: 'approve', id: b.link.deviceId }));
});

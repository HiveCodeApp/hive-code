import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openMachinePool } from '../apps/server/src/pool.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';
import {
  HostTrust,
  createPairingRequest,
  generateDeviceIdentity,
  signCapabilityReport,
  type Capabilities,
  type DeviceIdentity,
  type MachineActivity,
  type TaskGrant,
} from '../packages/worker/src/pairing.ts';

// Keys are generated per run; nothing secret is stored in this file.
const now = 1_800_000_000_000;
const TEN_MINUTES = 10 * 60_000;
const coordinatorId = 'hive-test';
const capabilities: Capabilities = {
  os: 'Linux',
  arch: 'x64',
  logicalCores: 12,
  memoryBytes: 16 * 1024 ** 3,
  gpus: [],
  encoders: [],
};
const activity: MachineActivity = {
  cpuPercent: 12,
  agents: 1,
  memoryAvailable: 8 * 1024 ** 3,
  diskTotal: 256 * 1024 ** 3,
  diskAvailable: 100 * 1024 ** 3,
};
const sender = generateDeviceIdentity().deviceId;
const grant = (change: Partial<TaskGrant> = {}): TaskGrant => ({
  forDevice: sender,
  code: '0123456789ab',
  expiresAt: now + 60_000,
  ...change,
});

function paired(trust = new HostTrust({ coordinatorId })) {
  const device = generateDeviceIdentity();
  const invitation = trust.createInvitation({ now });
  const request = createPairingRequest(device, invitation, { name: 'render-box', now });
  assert.ok(trust.submitPairingRequest(request, now).ok);
  assert.ok(trust.approve(device.deviceId, { operator: 'owner', now }).ok);
  return { trust, device };
}
const report = (device: DeviceIdentity, counter: number, taskGrant?: TaskGrant, issuedAt = now) =>
  signCapabilityReport(device, {
    coordinatorId,
    counter,
    capabilities,
    activity: taskGrant === undefined ? activity : { ...activity, taskGrant },
    now: issuedAt,
  });
/** A report signed by the real key without the signer's own checks, as a modified device would send it. */
function forged(device: DeviceIdentity, counter: number, taskGrant: unknown, issuedAt = now) {
  const payload = JSON.stringify({
    v: 1,
    coordinatorId,
    deviceId: device.deviceId,
    counter,
    issuedAt,
    capabilities,
    activity: { ...activity, taskGrant },
  });
  const signature = sign(
    null,
    Buffer.from(`hive/capability-report/v1\n${payload}`),
    device.privateKey,
  ).toString('base64url');
  return { payload, signature };
}
const reason = (result: { ok: boolean; reason?: string }) => (result.ok ? 'ok' : result.reason);

/** A pool over a real store, with one approved device. Open the pool first: it creates the coordinator id. */
function pooled(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'hive-grant-'));
  const pool = openMachinePool(home);
  const id = readFileSync(join(home, 'coordinator-id'), 'utf8');
  const trust = openTrustStore(join(home, 'trust.sqlite'), { coordinatorId: id });
  t.after(() => {
    trust.close();
    pool.close();
    rmSync(home, { recursive: true, force: true });
  });
  const device = generateDeviceIdentity();
  const invitation = trust.createInvitation({ now });
  assert.ok(
    trust.submitPairingRequest(createPairingRequest(device, invitation, { name: 'Desk', now }), now).ok,
  );
  assert.ok(trust.approve(device.deviceId, { operator: 'owner', now }).ok);
  const send = (counter: number, taskGrant?: TaskGrant, issuedAt = now) =>
    signCapabilityReport(device, {
      coordinatorId: id,
      counter,
      capabilities,
      activity: taskGrant === undefined ? activity : { ...activity, taskGrant },
      now: issuedAt,
    });
  return { home, pool, trust, device, send };
}

test('a task grant travels inside the signed report and is stored with the activity', () => {
  const { trust, device } = paired();
  const signed = report(device, 1, grant());
  assert.deepEqual(JSON.parse(signed.payload).activity.taskGrant, grant());
  const accepted = trust.acceptReport(signed, now);
  assert.ok(accepted.ok);
  assert.deepEqual(accepted.host.activity, { ...activity, taskGrant: grant() });
  // The next report replaces the whole reading, so a grant that is not repeated is withdrawn.
  assert.ok(trust.acceptReport(report(device, 2), now).ok);
  assert.equal(trust.get(device.deviceId)?.activity?.taskGrant, undefined);
});

test('reports without a grant are signed and accepted exactly as before', () => {
  const { trust, device } = paired();
  const signed = report(device, 1);
  assert.ok(!signed.payload.includes('taskGrant'));
  assert.deepEqual(Object.keys(JSON.parse(signed.payload)), [
    'v',
    'coordinatorId',
    'deviceId',
    'counter',
    'issuedAt',
    'capabilities',
    'activity',
  ]);
  const accepted = trust.acceptReport(signed, now);
  assert.ok(accepted.ok);
  assert.deepEqual(accepted.host.activity, activity);
  const bare = signCapabilityReport(device, { coordinatorId, counter: 2, capabilities, now });
  assert.ok(trust.acceptReport(bare, now).ok);
  assert.equal(trust.get(device.deviceId)?.activity, undefined);
  // A snapshot written before grants existed still restores.
  assert.doesNotThrow(() => new HostTrust({ coordinatorId, snapshot: trust.snapshot() }));
});

test('signing and accepting both refuse a malformed, self-addressed or out-of-bounds grant', () => {
  const { trust, device } = paired();
  const bad: unknown[] = [
    grant({ forDevice: device.deviceId }),
    grant({ expiresAt: now }),
    grant({ expiresAt: now - 1 }),
    grant({ expiresAt: now + TEN_MINUTES + 1 }),
    grant({ expiresAt: 0 }),
    grant({ expiresAt: now + 0.5 }),
    grant({ expiresAt: Number.MAX_SAFE_INTEGER + 1 }),
    grant({ forDevice: sender.slice(1) }),
    grant({ forDevice: `${sender}A` }),
    grant({ forDevice: `${sender.slice(0, 42)}+` }),
    // 43 characters that are not the canonical encoding of 32 bytes.
    grant({ forDevice: `${'A'.repeat(42)}B` }),
    grant({ code: '0123456789a' }),
    grant({ code: '0123456789abc' }),
    grant({ code: '0123456789AB' }),
    grant({ code: '0123456789ag' }),
    { ...grant(), extra: true },
    { ...grant(), provider: 'unknown' },
    { ...grant(), separatePython: false },
    { ...grant(), separatePython: 'private' },
    { forDevice: sender, code: '0123456789ab' },
    { forDevice: sender, expiresAt: now + 1 },
    { code: '0123456789ab', expiresAt: now + 1 },
    null,
    'grant',
  ];
  for (const taskGrant of bad) {
    assert.throws(() => report(device, 1, taskGrant as TaskGrant), JSON.stringify(taskGrant));
    assert.equal(
      reason(trust.acceptReport(forged(device, 1, taskGrant), now)),
      'malformed',
      JSON.stringify(taskGrant),
    );
  }
  assert.equal(trust.get(device.deviceId)?.lastCounter, 0);
  // The bounds are measured from the report's own time, not the coordinator's clock.
  assert.throws(() => report(device, 1, grant({ expiresAt: now + 1000 }), now + 1000));
  assert.ok(trust.acceptReport(forged(device, 1, grant({ expiresAt: now + 1 })), now).ok);
  assert.ok(trust.acceptReport(report(device, 2, grant({ expiresAt: now + TEN_MINUTES })), now).ok);
  assert.equal(trust.get(device.deviceId)?.activity?.taskGrant?.expiresAt, now + TEN_MINUTES);
});

test('a grant cannot be altered, added or moved to another reporter after signing', () => {
  const { trust, device } = paired();
  const other = paired(trust).device;
  const signed = report(device, 1, grant());
  const changes: [string, string][] = [
    ['0123456789ab', '0123456789ac'],
    [sender, generateDeviceIdentity().deviceId],
    [String(now + 60_000), String(now + 120_000)],
    [`"deviceId":"${device.deviceId}"`, `"deviceId":"${other.deviceId}"`],
  ];
  for (const [from, to] of changes) {
    assert.ok(signed.payload.includes(from));
    assert.equal(
      reason(trust.acceptReport({ ...signed, payload: signed.payload.replace(from, to) }, now)),
      'bad-signature',
    );
  }
  const plain = report(device, 1);
  const added = plain.payload.replace(
    '"diskAvailable"',
    `"taskGrant":${JSON.stringify(grant())},"diskAvailable"`,
  );
  assert.notEqual(added, plain.payload);
  assert.equal(reason(trust.acceptReport({ ...plain, payload: added }, now)), 'bad-signature');
  assert.equal(trust.get(device.deviceId)?.activity, undefined);
  assert.ok(trust.acceptReport(signed, now).ok);
  assert.equal(reason(trust.acceptReport(signed, now)), 'replay');
});

test('a stored grant that has since expired still restores, and a grant that was never valid does not', () => {
  const { trust, device } = paired();
  assert.ok(trust.acceptReport(report(device, 1, grant()), now).ok);
  const snapshot = JSON.parse(JSON.stringify(trust.snapshot()));
  const restored = new HostTrust({ coordinatorId, snapshot });
  assert.deepEqual(restored.get(device.deviceId)?.activity?.taskGrant, grant());
  assert.equal(restored.get(device.deviceId)?.lastCounter, 1);
  // Still trusted and still counting: the expired grant cost nothing.
  assert.ok(restored.acceptReport(report(device, 2, undefined, now + 86_400_000), now + 86_400_000).ok);

  const stored = (taskGrant: unknown) => {
    const copy = structuredClone(snapshot);
    copy.hosts[0].activity.taskGrant = taskGrant;
    return copy;
  };
  for (const taskGrant of [
    grant({ forDevice: device.deviceId }),
    grant({ expiresAt: now }),
    grant({ expiresAt: now + TEN_MINUTES + 1 }),
    grant({ code: 'nothex' }),
    { ...grant(), extra: true },
    { ...grant(), provider: 'unknown' },
    { ...grant(), separatePython: false },
    { ...grant(), separatePython: 'private' },
  ])
    assert.throws(
      () => new HostTrust({ coordinatorId, snapshot: stored(taskGrant) }),
      JSON.stringify(taskGrant),
    );
});

test('the pool shows a grant only until it expires, and keeps the activity after that', (t) => {
  const { home, pool, trust, device, send } = pooled(t);
  const taskGrant = grant({ expiresAt: now + 20_000 });
  assert.ok(trust.acceptReport(send(1, taskGrant), now).ok);
  assert.deepEqual(pool.machines(now)[0].activity, { ...activity, taskGrant });
  assert.deepEqual(pool.machines(now + 19_999)[0].activity?.taskGrant, taskGrant);
  assert.deepEqual(pool.machines(now + 20_000)[0].activity, activity);
  assert.deepEqual(pool.machines(now + 30_000)[0].activity, activity);

  // A restart long after expiry reads the stored grant without losing the host.
  const restarted = openMachinePool(home);
  try {
    const [machine] = restarted.machines(now + 86_400_000);
    assert.equal(machine.id, device.deviceId);
    assert.deepEqual(machine.capabilities, capabilities);
    assert.equal(machine.activity, null);
    assert.deepEqual(restarted.machines(now + 1)[0].activity?.taskGrant, taskGrant);
  } finally {
    restarted.close();
  }
  assert.deepEqual(trust.get(device.deviceId)?.activity?.taskGrant, taskGrant);
});

test('the pool hides a live grant once its sample is stale, future-dated or replaced by a report without one', (t) => {
  const { pool, trust, send } = pooled(t);
  const taskGrant = grant({ expiresAt: now + 5 * 60_000 });
  assert.ok(trust.acceptReport(send(1, taskGrant), now).ok);
  assert.deepEqual(pool.machines(now + 30_000)[0].activity?.taskGrant, taskGrant);
  assert.equal(pool.machines(now + 30_001)[0].activity, null);
  // A report dated ahead of the reader is not shown yet.
  assert.ok(trust.acceptReport(send(2, grant({ expiresAt: now + 120_000 }), now + 50_000), now).ok);
  assert.equal(pool.machines(now + 49_000)[0].activity, null);
  assert.ok(pool.machines(now + 50_000)[0].activity?.taskGrant);
  // A report without a grant withdraws it at once.
  assert.ok(trust.acceptReport(send(3, undefined, now + 51_000), now + 51_000).ok);
  assert.deepEqual(pool.machines(now + 51_000)[0].activity, activity);
});

test('revoking the reporting device removes its grant from the store and the pool', (t) => {
  const { pool, trust, device, send } = pooled(t);
  assert.ok(trust.acceptReport(send(1, grant()), now).ok);
  assert.ok(pool.machines(now)[0].activity?.taskGrant);
  assert.ok(trust.revoke(device.deviceId, { operator: 'owner', now }).ok);
  assert.deepEqual(pool.machines(now), []);
  assert.equal(trust.get(device.deviceId)?.activity, undefined);
  assert.equal(reason(trust.acceptReport(send(2, grant()), now)), 'revoked');
  assert.equal(trust.get(device.deviceId)?.activity, undefined);
});

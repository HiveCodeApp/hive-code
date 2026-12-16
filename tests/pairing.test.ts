import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HostTrust,
  createPairingRequest,
  exportDevicePrivateKey,
  fingerprint,
  generateDeviceIdentity,
  loadDeviceIdentity,
  signCapabilityReport,
  type Capabilities,
  type DeviceIdentity,
} from '../packages/worker/src/pairing.ts';

// Keys and tokens are generated per run; nothing secret is stored in this file.
const T0 = 1_800_000_000_000;
const coordinatorId = 'hive-test';
const capabilities: Capabilities = {
  os: 'Linux',
  arch: 'x64',
  logicalCores: 12,
  memoryBytes: 32 * 1024 ** 3,
  gpus: [{ name: 'Sample GPU', vramBytes: 8 * 1024 ** 3 }],
  encoders: ['h264_nvenc'],
};

function paired(trust = new HostTrust({ coordinatorId })) {
  const device = generateDeviceIdentity();
  const invitation = trust.createInvitation({ now: T0 });
  const request = createPairingRequest(device, invitation, { name: 'render-box', now: T0 });
  assert.equal(trust.submitPairingRequest(request, T0 + 1).ok, true);
  assert.equal(trust.approve(device.deviceId, { operator: 'owner', now: T0 + 2 }).ok, true);
  return { trust, device, invitation, request };
}
const report = (device: DeviceIdentity, counter: number, now = T0 + 10, audience = coordinatorId) =>
  signCapabilityReport(device, { coordinatorId: audience, counter, capabilities, now });
const reason = (result: { ok: boolean; reason?: string }) => (result.ok ? 'ok' : result.reason);

test('a device pairs only after an invitation and operator approval', () => {
  const trust = new HostTrust({ coordinatorId });
  const device = generateDeviceIdentity();
  const invitation = trust.createInvitation({ now: T0 });
  const request = createPairingRequest(device, invitation, { name: 'render-box', now: T0 });
  const submitted = trust.submitPairingRequest(request, T0 + 1);
  assert.ok(submitted.ok);
  assert.equal(submitted.host.status, 'pending');
  assert.equal(trust.isTrusted(device.deviceId), false);
  assert.equal(reason(trust.acceptReport(report(device, 1), T0 + 10)), 'not-trusted');

  assert.match(fingerprint(submitted.host.publicKey), /^([0-9a-f]{4}-){4}[0-9a-f]{4}$/);
  const approved = trust.approve(device.deviceId, { operator: 'owner', now: T0 + 2 });
  assert.ok(approved.ok);
  assert.equal(approved.host.decidedBy, 'owner');
  assert.equal(reason(trust.approve(device.deviceId, { operator: 'owner' })), 'not-pending');

  const accepted = trust.acceptReport(report(device, 1), T0 + 10);
  assert.ok(accepted.ok);
  assert.deepEqual(accepted.host.capabilities, capabilities);
  accepted.host.status = 'revoked';
  assert.equal(trust.isTrusted(device.deviceId), true, 'returned records are copies');
});

test('invitations are single-use, expire and need the token', () => {
  const trust = new HostTrust({ coordinatorId });
  const first = generateDeviceIdentity();
  const second = generateDeviceIdentity();

  const used = trust.createInvitation({ now: T0 });
  assert.equal(
    trust.submitPairingRequest(createPairingRequest(first, used, { name: 'a', now: T0 }), T0).ok,
    true,
  );
  const again = createPairingRequest(second, used, { name: 'b', now: T0 });
  assert.equal(reason(trust.submitPairingRequest(again, T0)), 'unknown-invitation');

  const short = trust.createInvitation({ ttlMs: 1000, now: T0 });
  const late = createPairingRequest(second, short, { name: 'b', now: T0 });
  assert.equal(reason(trust.submitPairingRequest(late, T0 + 1000)), 'expired');

  const open = trust.createInvitation({ now: T0 });
  const guess = createPairingRequest(second, { ...open, token: 'not-the-token' }, { name: 'b', now: T0 });
  assert.equal(reason(trust.submitPairingRequest(guess, T0)), 'bad-proof');
  const other = createPairingRequest(second, { ...open, coordinatorId: 'elsewhere' }, { name: 'b', now: T0 });
  assert.equal(reason(trust.submitPairingRequest(other, T0)), 'wrong-coordinator');

  // A valid request whose payload is altered in transit fails without consuming the invitation.
  const good = createPairingRequest(second, open, { name: 'b', now: T0 });
  const renamed = { ...good, payload: good.payload.replace('"name":"b"', '"name":"c"') };
  assert.equal(reason(trust.submitPairingRequest(renamed, T0)), 'bad-signature');
  assert.equal(reason(trust.submitPairingRequest({ payload: '{', signature: 'x' }, T0)), 'malformed');
  assert.equal(reason(trust.submitPairingRequest(null, T0)), 'malformed');
  assert.equal(trust.submitPairingRequest(good, T0).ok, true);

  assert.equal(trust.reject(second.deviceId), true);
  assert.equal(trust.get(second.deviceId), null);
  assert.throws(() => trust.createInvitation({ ttlMs: 0 }));
});

test('reports are bound to the signer, the coordinator, a time window and a counter', () => {
  const { trust, device } = paired();
  const stranger = generateDeviceIdentity();
  const first = report(device, 5);
  assert.equal(trust.acceptReport(first, T0 + 10).ok, true);
  assert.equal(reason(trust.acceptReport(first, T0 + 11)), 'replay');
  assert.equal(reason(trust.acceptReport(report(device, 4), T0 + 11)), 'replay');
  assert.equal(trust.acceptReport(report(device, 6), T0 + 11).ok, true);

  assert.equal(reason(trust.acceptReport(report(device, 7, T0), T0 + 6 * 60_000)), 'stale');
  assert.equal(reason(trust.acceptReport(report(device, 7, T0 + 5 * 60_000), T0)), 'from-the-future');
  assert.equal(
    reason(trust.acceptReport(report(device, 7, T0 + 10, 'elsewhere'), T0 + 10)),
    'wrong-coordinator',
  );
  assert.equal(reason(trust.acceptReport(report(stranger, 7), T0 + 10)), 'unknown-device');

  const next = report(device, 7);
  const inflated = { ...next, payload: next.payload.replace('"logicalCores":12', '"logicalCores":64') };
  assert.equal(reason(trust.acceptReport(inflated, T0 + 10)), 'bad-signature');
  // Another key claiming this device id is rejected against the stored key.
  const forged = report({ ...stranger, deviceId: device.deviceId }, 7);
  assert.equal(reason(trust.acceptReport(forged, T0 + 10)), 'bad-signature');
  assert.throws(() =>
    signCapabilityReport(device, {
      coordinatorId,
      counter: 8,
      capabilities: { ...capabilities, extra: 1 } as Capabilities,
    }),
  );
  assert.equal(trust.get(device.deviceId)?.lastCounter, 6);
});

test('revocation is permanent and survives a restore', () => {
  const { trust, device } = paired();
  assert.equal(trust.acceptReport(report(device, 3), T0 + 10).ok, true);
  const revoked = trust.revoke(device.deviceId, { operator: 'owner', reason: 'lost laptop', now: T0 + 20 });
  assert.ok(revoked.ok);
  assert.equal(revoked.host.capabilities, null);
  assert.equal(reason(trust.acceptReport(report(device, 4, T0 + 21), T0 + 21)), 'revoked');
  assert.equal(reason(trust.approve(device.deviceId, { operator: 'owner' })), 'revoked');

  const restored = new HostTrust({ coordinatorId, snapshot: JSON.parse(JSON.stringify(trust.snapshot())) });
  const invitation = restored.createInvitation({ now: T0 + 30 });
  const retry = createPairingRequest(device, invitation, { name: 'render-box', now: T0 + 30 });
  assert.equal(reason(restored.submitPairingRequest(retry, T0 + 30)), 'revoked');
  assert.equal(restored.isTrusted(device.deviceId), false);
});

test('snapshots keep the replay counter and hold no secret material', () => {
  const { trust, device, invitation } = paired();
  const sent = report(device, 9);
  assert.equal(trust.acceptReport(sent, T0 + 10).ok, true);
  const pending = trust.createInvitation({ now: T0 });
  const text = JSON.stringify(trust.snapshot());
  assert.ok(!text.includes(invitation.token) && !text.includes(pending.token));
  assert.ok(!text.includes('PRIVATE KEY'));
  assert.equal(JSON.stringify(device).includes('PRIVATE'), false);

  const restored = new HostTrust({ coordinatorId, snapshot: JSON.parse(text) });
  assert.equal(reason(restored.acceptReport(sent, T0 + 11)), 'replay');
  assert.equal(restored.acceptReport(report(device, 10), T0 + 11).ok, true);
  // Open invitations are not persisted, so they die with the process.
  const orphan = createPairingRequest(generateDeviceIdentity(), pending, { name: 'x', now: T0 });
  assert.equal(reason(restored.submitPairingRequest(orphan, T0)), 'unknown-invitation');

  assert.throws(() => new HostTrust({ coordinatorId: 'elsewhere', snapshot: JSON.parse(text) }));
  const swapped = JSON.parse(text);
  swapped.hosts[0].publicKey = generateDeviceIdentity().publicKey;
  assert.throws(() => new HostTrust({ coordinatorId, snapshot: swapped }));
});

test('an identity round-trips through its private key export', () => {
  const device = generateDeviceIdentity();
  const loaded = loadDeviceIdentity(exportDevicePrivateKey(device));
  assert.equal(loaded.deviceId, device.deviceId);
  assert.equal(loaded.publicKey, device.publicKey);
});

test('persist decisions and report counters across a restart and honor revocation from a second handle', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-trust-'));
  const file = join(dir, 'trust.sqlite');
  const open = () => openTrustStore(file, { coordinatorId });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const device = generateDeviceIdentity();
  const a = open();
  const invitation = a.createInvitation({ now: T0 });
  const unused = a.createInvitation({ now: T0 });
  try {
    assert.ok(
      a.submitPairingRequest(createPairingRequest(device, invitation, { name: 'Office', now: T0 }), T0).ok,
    );
    assert.ok(a.approve(device.deviceId, { operator: 'Owner', now: T0 }).ok);
    assert.ok(a.acceptReport(report(device, 5), T0 + 10).ok);
  } finally {
    a.close();
  }
  assert.throws(() => openTrustStore(file, { coordinatorId: 'another' }), /another coordinator/);
  const b = open();
  const c = open();
  try {
    assert.ok(b.isTrusted(device.deviceId));
    assert.equal(reason(b.acceptReport(report(device, 5), T0 + 10)), 'replay');
    assert.equal(
      reason(b.submitPairingRequest(createPairingRequest(device, unused, { name: 'Office', now: T0 }), T0)),
      'unknown-invitation',
    );
    assert.ok(c.revoke(device.deviceId, { operator: 'Owner', now: T0 + 20 }).ok);
    assert.equal(b.isTrusted(device.deviceId), false);
    assert.equal(reason(b.acceptReport(report(device, 6), T0 + 30)), 'revoked');
  } finally {
    b.close();
    c.close();
  }

  const restarted = open();
  try {
    assert.equal(restarted.get(device.deviceId)?.status, 'revoked');
    assert.equal(restarted.isTrusted(device.deviceId), false);
  } finally {
    restarted.close();
  }
});

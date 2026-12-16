import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { coordinator, openMachinePool } from '../apps/server/src/pool.ts';
import {
  HostTrust,
  createPairingRequest,
  generateDeviceIdentity,
  signCapabilityReport,
  type Capabilities,
  type MachineActivity,
  type TaskGrant,
} from '../packages/worker/src/pairing.ts';
import { runtimeMaxAge } from '../packages/worker/src/runtime-evidence.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';

const now = 1_800_000_000_000;
const coordinatorId = 'hive-test';
const capabilities: Capabilities = {
  os: 'Linux',
  arch: 'x64',
  logicalCores: 12,
  memoryBytes: 16 * 1024 ** 3,
  gpus: [
    { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24 * 1024 ** 3 },
    { name: 'AMD Radeon RX 7900 XTX', vramBytes: null },
  ],
  encoders: [],
};
const activity: MachineActivity = {
  cpuPercent: 12,
  agents: 1,
  memoryAvailable: 8 * 1024 ** 3,
  diskTotal: 256 * 1024 ** 3,
  diskAvailable: 100 * 1024 ** 3,
  runtime: { checkedAt: now, cards: [{ backend: 'cuda', driver: true, torch: false }, null] },
};
const grant: TaskGrant = {
  forDevice: generateDeviceIdentity().deviceId,
  code: '0123456789ab',
  expiresAt: now + 20_000,
};
const projectRuntime: NonNullable<TaskGrant['projectRuntime']> = {
  checkedAt: now,
  cards: [
    { backend: 'cuda', torch: true },
    { backend: 'rocm', torch: false },
  ],
};
const gpuLimits = { maxGpuPercent: 25, minGpuFreeMiB: 131_072 };
const offer: TaskGrant = { ...grant, separatePython: true, projectRuntime, gpuLimits };

function pair(
  trust: Pick<HostTrust, 'createInvitation' | 'submitPairingRequest' | 'approve'>,
  id = coordinatorId,
) {
  const device = generateDeviceIdentity();
  const invitation = trust.createInvitation({ now });
  const request = createPairingRequest(device, invitation, { name: 'Desk', now });
  assert.ok(trust.submitPairingRequest(request, now).ok);
  assert.ok(trust.approve(device.deviceId, { operator: 'owner', now }).ok);
  const report = (counter: number, taskGrant: TaskGrant, issuedAt = now) =>
    signCapabilityReport(device, {
      coordinatorId: id,
      counter,
      capabilities,
      activity: { ...activity, taskGrant },
      now: issuedAt,
    });
  return { device, report };
}

test('the signature covers project checks and GPU limits independently of the host runtime', () => {
  const trust = new HostTrust({ coordinatorId });
  const { device, report } = pair(trust);
  const signed = report(1, offer);
  assert.deepEqual(JSON.parse(signed.payload).activity, { ...activity, taskGrant: offer });
  for (const change of [
    { projectRuntime: { ...projectRuntime, cards: [{ backend: 'cuda', torch: false }, null] } },
    { gpuLimits: { ...gpuLimits, maxGpuPercent: 26 } },
  ]) {
    const body = JSON.parse(signed.payload);
    Object.assign(body.activity.taskGrant, change);
    const altered = { ...signed, payload: JSON.stringify(body) };
    assert.deepEqual(trust.acceptReport(altered, now), { ok: false, reason: 'bad-signature' });
  }
  const accepted = trust.acceptReport(signed, now);
  assert.ok(accepted.ok);
  assert.deepEqual(accepted.host.activity, { ...activity, taskGrant: offer });
  const snapshot = JSON.parse(JSON.stringify(trust.snapshot()));
  const restored = new HostTrust({ coordinatorId, snapshot });
  assert.deepEqual(restored.get(device.deviceId)?.activity, accepted.host.activity);

  // Both ends of each range are inclusive. Limits also apply without a project interpreter.
  const limitsOnly = { ...grant, gpuLimits: { maxGpuPercent: 90, minGpuFreeMiB: 256 } };
  assert.ok(restored.acceptReport(report(2, limitsOnly), now).ok);
  assert.deepEqual(restored.get(device.deviceId)?.activity?.taskGrant, limitsOnly);
  const oldest = { checkedAt: now - runtimeMaxAge + 1, cards: [null, projectRuntime.cards[1]] };
  const proofOnly: TaskGrant = { ...grant, separatePython: true, projectRuntime: oldest };
  assert.ok(restored.acceptReport(report(3, proofOnly), now).ok);
  assert.deepEqual(restored.get(device.deviceId)?.activity?.taskGrant, proofOnly);
});

test('signing, accepting and restoring enforce the same project and GPU limits', () => {
  const trust = new HostTrust({ coordinatorId });
  const { device, report } = pair(trust);
  assert.ok(trust.acceptReport(report(1, offer), now).ok);
  const before = trust.snapshot();
  const valid = report(2, offer);
  const cuda = { backend: 'cuda', torch: true };
  const cards = (...cards: unknown[]) => ({ ...offer, projectRuntime: { checkedAt: now, cards } });
  const checkedAt = (time: number) => ({ ...offer, projectRuntime: { ...projectRuntime, checkedAt: time } });
  const limits = (maxGpuPercent: unknown, minGpuFreeMiB: unknown) => ({
    ...offer,
    gpuLimits: { maxGpuPercent, minGpuFreeMiB },
  });
  const malformed: [string, unknown][] = [
    ['no separate Python', { ...grant, projectRuntime }],
    ['wrong vendor', cards(null, cuda)],
    ['too few cards', cards(cuda)],
    ['too many cards', cards(cuda, null, null)],
    ['no cards checked', cards(null, null)],
    ['driver only', cards({ backend: 'cuda', driver: true }, null)],
    ['driver success', cards({ ...cuda, driver: true }, null)],
    ['driver failure', cards({ ...cuda, driver: false }, null)],
    ['nonboolean torch', cards({ ...cuda, torch: 1 }, null)],
    ['extra card field', cards({ ...cuda, version: '2' }, null)],
    ['extra project field', { ...offer, projectRuntime: { ...projectRuntime, path: '.venv' } }],
    ['future check', checkedAt(now + 1)],
    ['expired check', checkedAt(now - runtimeMaxAge)],
    ['low percent', limits(24, 256)],
    ['high percent', limits(91, 256)],
    ['fractional percent', limits(25.5, 256)],
    ['string percent', limits('25', 256)],
    ['low free memory', limits(90, 255)],
    ['high free memory', limits(90, 131_073)],
    ['fractional free memory', limits(90, 256.5)],
    ['string free memory', limits(90, '256')],
    ['missing percent', { ...offer, gpuLimits: { minGpuFreeMiB: 256 } }],
    ['missing memory', { ...offer, gpuLimits: { maxGpuPercent: 90 } }],
    ['extra limit', { ...offer, gpuLimits: { ...gpuLimits, batteryFloor: 10 } }],
    ['null limits', { ...offer, gpuLimits: null }],
  ];
  for (const [label, taskGrant] of malformed) {
    assert.throws(() => report(2, taskGrant as TaskGrant), label);
    // A modified worker can bypass its own signer and still use the paired device key.
    const body = JSON.parse(valid.payload);
    body.activity.taskGrant = taskGrant;
    const payload = JSON.stringify(body);
    const signature = sign(
      null,
      Buffer.from(`hive/capability-report/v1\n${payload}`),
      device.privateKey,
    ).toString('base64url');
    const result = trust.acceptReport({ payload, signature }, now);
    assert.deepEqual(result, { ok: false, reason: 'malformed' }, label);
    const snapshot = structuredClone(before);
    snapshot.hosts[0].activity!.taskGrant = taskGrant as TaskGrant;
    assert.throws(() => new HostTrust({ coordinatorId, snapshot }), label);
  }
  assert.deepEqual(trust.snapshot(), before);
  assert.ok(trust.acceptReport(valid, now).ok);
});

test('the pool expires project evidence, its grant and the host reading independently', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'hive-project-report-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const id = coordinator(home);
  const pool = openMachinePool(home);
  const trust = openTrustStore(join(home, 'trust.sqlite'), { coordinatorId: id });
  try {
    const { device, report } = pair(trust, id);
    const aging = { ...projectRuntime, checkedAt: now - runtimeMaxAge + 10_000 };
    const taskGrant = { ...offer, projectRuntime: aging };
    assert.ok(trust.acceptReport(report(1, taskGrant), now).ok);
    const reading = (elapsed: number) => pool.machines(now + elapsed)[0].activity;
    assert.deepEqual(reading(9_999), { ...activity, taskGrant });
    const remaining = { ...grant, separatePython: true, gpuLimits };
    assert.deepEqual(reading(10_000), { ...activity, taskGrant: remaining });
    assert.deepEqual(reading(19_999), { ...activity, taskGrant: remaining });
    assert.deepEqual(reading(20_000), activity);
    assert.equal(reading(30_001), null);
    assert.deepEqual(trust.get(device.deviceId)?.activity?.taskGrant, taskGrant);

    const fresh = { ...offer, expiresAt: now + 60_000 };
    assert.ok(trust.acceptReport(report(2, fresh, now + 31_000), now + 31_000).ok);
    assert.deepEqual(reading(31_000), { ...activity, taskGrant: fresh });
    const next = { ...grant, code: 'fedcba987654', expiresAt: now + 60_000 };
    assert.ok(trust.acceptReport(report(3, next, now + 32_000), now + 32_000).ok);
    assert.deepEqual(reading(32_000), { ...activity, taskGrant: next });
    assert.deepEqual(trust.get(device.deviceId)?.activity, { ...activity, taskGrant: next });
  } finally {
    trust.close();
    pool.close();
  }
});

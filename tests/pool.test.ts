import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openMachinePool } from '../apps/server/src/pool.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';
import {
  createPairingRequest,
  fingerprint,
  generateDeviceIdentity,
  signCapabilityReport,
  type Capabilities,
  type MachineActivity,
} from '../packages/worker/src/pairing.ts';

const now = 1_800_000_000_000;
const capabilities: Capabilities = {
  os: 'Windows 11',
  arch: 'x64',
  logicalCores: 12,
  memoryBytes: 16 * 1024 ** 3,
  gpus: [{ name: 'Test GPU', vramBytes: null }],
  encoders: ['h264_nvenc'],
};
const activity: MachineActivity = {
  cpuPercent: 18.7,
  agents: 2,
  memoryAvailable: 8 * 1024 ** 3,
  diskTotal: 256 * 1024 ** 3,
  diskAvailable: 114 * 1024 ** 3,
};

function folder(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'hive-pool-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}
function pair(home: string) {
  const coordinatorId = readFileSync(join(home, 'coordinator-id'), 'utf8');
  const trust = openTrustStore(join(home, 'trust.sqlite'), { coordinatorId });
  const invite = trust.createInvitation({ now });
  const device = generateDeviceIdentity();
  const signed = createPairingRequest(device, invite, { name: 'Desk', now });
  assert.ok(trust.submitPairingRequest(signed, now).ok);
  const approve = () => assert.ok(trust.approve(device.deviceId, { operator: 'Private operator', now }).ok);
  const report = (counter: number, reading?: MachineActivity, issuedAt = now) =>
    signCapabilityReport(device, {
      coordinatorId,
      capabilities,
      counter,
      activity: reading,
      now: issuedAt,
    });
  return { trust, approve, report, device, invite, coordinatorId };
}

test('the machine pool is empty without a profile or trusted devices and tolerates a damaged registry', (t) => {
  const home = folder(t);
  assert.deepEqual(openMachinePool().machines(), []);
  writeFileSync(join(home, 'trust.sqlite'), 'broken');
  const pool = openMachinePool(home);
  assert.deepEqual(pool.machines(), []);
  pool.close();
  assert.equal(readFileSync(join(home, 'trust.sqlite'), 'utf8'), 'broken');
});

test('only approved devices are visible, and revocation removes the device even after a restart', (t) => {
  const home = folder(t);
  const pool = openMachinePool(home);
  const { trust, approve, report, device, invite, coordinatorId } = pair(home);
  try {
    assert.deepEqual(pool.machines(now), []);
    approve();
    assert.deepEqual(pool.machines(now), [
      { id: device.deviceId, name: 'Desk', capabilities: null, activity: null, lastReportAt: null },
    ]);
    assert.ok(trust.acceptReport(report(1, activity), now).ok);
    const expected = [{ id: device.deviceId, name: 'Desk', capabilities, activity, lastReportAt: now }];
    assert.deepEqual(pool.machines(now), expected);
    const payload = JSON.stringify(pool.machines(now));
    for (const secret of [
      device.publicKey,
      invite.token,
      invite.invitationId,
      coordinatorId,
      'Private operator',
    ]) {
      assert.ok(!payload.includes(secret));
    }
    pool.close();
    const restarted = openMachinePool(home);
    try {
      assert.deepEqual(restarted.machines(now), expected);
      assert.ok(trust.revoke(device.deviceId, { operator: 'owner', now }).ok);
      assert.deepEqual(restarted.machines(now), []);
      assert.equal(trust.get(device.deviceId)?.activity, undefined);
    } finally {
      restarted.close();
    }
  } finally {
    trust.close();
    pool.close();
  }
});

test('same-name machines show their pairing fingerprints without changing the destination IDs', (t) => {
  const home = folder(t);
  const pool = openMachinePool(home);
  const first = pair(home);
  first.approve();
  const second = pair(home);
  try {
    second.approve();
    const machines = pool.machines(now);
    assert.equal(machines.length, 2);
    for (const { device } of [first, second]) {
      const label = machines.find((m) => m.id === device.deviceId)?.name;
      assert.equal(label, fingerprint(device.publicKey).slice(0, 9) + ' · Desk');
    }
    assert.ok(first.trust.revoke(second.device.deviceId, { operator: 'owner', now }).ok);
    assert.equal(pool.machines(now)[0].name, 'Desk');
  } finally {
    first.trust.close();
    second.trust.close();
    pool.close();
  }
});

test('activity ages out from the signed measurement and a static report clears the old reading', (t) => {
  const home = folder(t);
  const pool = openMachinePool(home);
  const { trust, approve, report } = pair(home);
  try {
    approve();
    assert.ok(trust.acceptReport(report(1, activity), now + 25000).ok);
    assert.deepEqual(pool.machines(now + 30000)[0].activity, activity);
    assert.equal(pool.machines(now + 30001)[0].activity, null);
    assert.deepEqual(pool.machines(now + 30001)[0].capabilities, capabilities);
    assert.ok(
      trust.acceptReport(report(2, { ...activity, sampledAt: now - 1000 }, now + 40000), now + 40000).ok,
    );
    assert.equal(pool.machines(now + 40000)[0].activity, null);
    assert.ok(trust.acceptReport(report(3, activity, now + 50000), now + 49000).ok);
    assert.equal(pool.machines(now + 49000)[0].activity, null);
    assert.ok(trust.acceptReport(report(4, undefined, now + 50000), now + 50000).ok);
    assert.equal(pool.machines(now + 50001)[0].activity, null);
  } finally {
    trust.close();
    pool.close();
  }
});

test('signed activity rejects tampering and impossible resource values, and hides sensitive labels', (t) => {
  const home = folder(t);
  const pool = openMachinePool(home);
  const { trust, approve, report, device, coordinatorId } = pair(home);
  try {
    approve();
    for (const change of [
      { agents: -1 },
      { agents: 1.5 },
      { cpuPercent: 100.01 },
      { cpuPercent: NaN },
      { sampledAt: now + 1 },
      { memoryAvailable: capabilities.memoryBytes + 1 },
      { diskAvailable: activity.diskTotal + 1 },
      { diskTotal: 0 },
      { extra: 'unknown' },
    ])
      assert.throws(() => report(1, { ...activity, ...change }));
    const valid = report(1, activity);
    assert.equal(
      trust.acceptReport({ ...valid, payload: valid.payload.replace('"agents":2', '"agents":3') }, now).ok,
      false,
    );
    const signed = signCapabilityReport(device, {
      coordinatorId,
      now,
      counter: 1,
      capabilities: {
        ...capabilities,
        os: 'Linux\nSystem',
        encoders: [device.publicKey],
        gpus: [{ name: 'Bearer test', vramBytes: null }],
      },
    });
    assert.ok(trust.acceptReport(signed, now).ok);
    const shared = pool.machines(now)[0].capabilities!;
    assert.equal(shared.os, 'Linux System');
    assert.equal(shared.gpus[0].name, 'GPU');
    assert.deepEqual(shared.encoders, []);
  } finally {
    trust.close();
    pool.close();
  }
});

test('signed task capacity matches the exact card list, expires with activity and rejects tampering', (t) => {
  const home = folder(t),
    pool = openMachinePool(home);
  const { trust, approve, report } = pair(home);
  try {
    approve();
    const reading = {
      ...activity,
      onBattery: true,
      gpuBusy: true,
      gpuLoad: [{ freeBytes: 43210, utilization: 0.45 }],
    };
    const signed = report(1, reading);
    assert.equal(
      trust.acceptReport({ ...signed, payload: signed.payload.replace('43210', '43211') }, now).ok,
      false,
    );
    assert.ok(trust.acceptReport(signed, now).ok);
    assert.deepEqual(pool.machines(now)[0].activity, reading);
    assert.equal(pool.machines(now + 30001)[0].activity, null);
    for (const gpuLoad of [
      [],
      [null, null],
      [{ freeBytes: 1, utilization: 101 }],
      [{ freeBytes: -1, utilization: 0 }],
    ])
      assert.throws(() => report(2, { ...reading, gpuLoad }));
  } finally {
    trust.close();
    pool.close();
  }
});

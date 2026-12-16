import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openMachinePool } from '../apps/server/src/pool.ts';
import {
  HostTrust,
  createPairingRequest,
  generateDeviceIdentity,
  signCapabilityReport,
  type Capabilities,
  type DeviceIdentity,
  type MachineActivity,
} from '../packages/worker/src/pairing.ts';
import { runtimeMaxAge } from '../packages/worker/src/runtime-evidence.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';

// Keys and tokens are generated per run; nothing secret is stored in this file.
const T0 = 1_800_000_000_000;
const coordinatorId = 'hive-test';
const capabilities: Capabilities = {
  os: 'Linux',
  arch: 'x64',
  logicalCores: 12,
  memoryBytes: 32 * 1024 ** 3,
  gpus: [
    { name: 'NVIDIA GeForce RTX 4090', vramBytes: 24 * 1024 ** 3 },
    { name: 'AMD Radeon RX 7900 XTX', vramBytes: null },
  ],
  encoders: [],
};
const mac: Capabilities = { ...capabilities, gpus: [{ name: 'Apple M2 Max', vramBytes: null }] };
const base: MachineActivity = {
  cpuPercent: 10,
  agents: 0,
  memoryAvailable: 8 * 1024 ** 3,
  diskTotal: 256 * 1024 ** 3,
  diskAvailable: 100 * 1024 ** 3,
};
type Runtime = NonNullable<MachineActivity['runtime']>;
const runtime: Runtime = {
  checkedAt: T0,
  cards: [{ backend: 'cuda', driver: true, torch: false }, null],
};

function paired(trust = new HostTrust({ coordinatorId })) {
  const device = generateDeviceIdentity();
  const invitation = trust.createInvitation({ now: T0 });
  const request = createPairingRequest(device, invitation, { name: 'render-box', now: T0 });
  assert.equal(trust.submitPairingRequest(request, T0 + 1).ok, true);
  assert.equal(trust.approve(device.deviceId, { operator: 'owner', now: T0 + 2 }).ok, true);
  return { trust, device };
}
const signed = (
  device: DeviceIdentity,
  counter: number,
  report: unknown,
  now = T0 + 10,
  cap: Capabilities = capabilities,
) =>
  signCapabilityReport(device, {
    coordinatorId,
    counter,
    capabilities: cap,
    activity: report === undefined ? base : { ...base, runtime: report as Runtime },
    now,
  });
/** Signs a body the device's own signer would refuse, as a modified client could. */
function forced(device: DeviceIdentity, counter: number, report: unknown, cap = capabilities, now = T0 + 10) {
  const payload = JSON.stringify({
    v: 1,
    coordinatorId,
    deviceId: device.deviceId,
    counter,
    issuedAt: now,
    capabilities: cap,
    activity: { ...base, runtime: report },
  });
  const signature = sign(
    null,
    Buffer.from(`hive/capability-report/v1\n${payload}`),
    device.privateKey,
  ).toString('base64url');
  return { payload, signature };
}
const reason = (result: { ok: boolean; reason?: string }) => (result.ok ? 'ok' : result.reason);

const malformed: [string, unknown, Capabilities?][] = [
  ['no cards', { checkedAt: T0, cards: [] }],
  ['every card unchecked', { checkedAt: T0, cards: [null, null] }],
  ['fewer cards than GPUs', { checkedAt: T0, cards: [{ backend: 'cuda', driver: true }] }],
  ['more cards than GPUs', { checkedAt: T0, cards: [{ backend: 'cuda', driver: true }, null, null] }],
  ['a card with no finding', { checkedAt: T0, cards: [{ backend: 'cuda' }, null] }],
  ['a flag that is not a boolean', { checkedAt: T0, cards: [{ backend: 'cuda', driver: 1 }, null] }],
  ['a null flag', { checkedAt: T0, cards: [{ backend: 'cuda', torch: null }, null] }],
  ['an unknown backend', { checkedAt: T0, cards: [{ backend: 'vulkan', torch: true }, null] }],
  ['an unknown card field', { checkedAt: T0, cards: [{ backend: 'cuda', torch: true, version: '2' }, null] }],
  ['an unknown field', { checkedAt: T0, cards: [{ backend: 'cuda', torch: true }, null], host: 'x' }],
  ['the wrong vendor', { checkedAt: T0, cards: [{ backend: 'rocm', torch: true }, null] }],
  ['vendors swapped', { checkedAt: T0, cards: [null, { backend: 'cuda', torch: true }] }],
  ['a driver on metal', { checkedAt: T0, cards: [{ backend: 'metal', driver: true, torch: true }] }, mac],
  ['a false driver on metal', { checkedAt: T0, cards: [{ backend: 'metal', driver: false }] }, mac],
  ['no check time', { cards: [{ backend: 'cuda', torch: true }, null] }],
  ['a zero check time', { checkedAt: 0, cards: [{ backend: 'cuda', torch: true }, null] }],
  ['a fractional check time', { checkedAt: T0 + 0.5, cards: [{ backend: 'cuda', torch: true }, null] }],
  ['an unsafe check time', { checkedAt: 2 ** 53, cards: [{ backend: 'cuda', torch: true }, null] }],
  ['a check after signing', { checkedAt: T0 + 11, cards: [{ backend: 'cuda', torch: true }, null] }],
  [
    'a check that is too old',
    { checkedAt: T0 + 10 - runtimeMaxAge, cards: [{ backend: 'cuda', torch: true }, null] },
  ],
  ['seventeen cards', { checkedAt: T0, cards: Array.from({ length: 17 }, () => null) }],
];

test('a runtime report is signed, accepted and returned unchanged', () => {
  const { trust, device } = paired();
  const accepted = trust.acceptReport(signed(device, 1, runtime), T0 + 10);
  assert.ok(accepted.ok);
  assert.deepEqual(accepted.host.activity, { ...base, runtime });

  const both: Runtime = {
    checkedAt: T0 + 10,
    cards: [
      { backend: 'cuda', torch: true },
      { backend: 'rocm', driver: false },
    ],
  };
  assert.deepEqual(trust.acceptReport(signed(device, 2, both), T0 + 10), {
    ok: true,
    host: { ...trust.get(device.deviceId)!, activity: { ...base, runtime: both } },
  });
  const metal: Runtime = { checkedAt: T0, cards: [{ backend: 'metal', torch: false }] };
  assert.ok(trust.acceptReport(signed(device, 3, metal, T0 + 10, mac), T0 + 10).ok);
  // The oldest check that still signs is one millisecond inside the limit.
  const oldest = { ...runtime, checkedAt: T0 + 11 - runtimeMaxAge };
  assert.ok(trust.acceptReport(signed(device, 4, oldest), T0 + 10).ok);
});

test('the signer refuses a malformed runtime report', () => {
  const device = generateDeviceIdentity();
  for (const [label, report, cap] of malformed) {
    assert.throws(() => signed(device, 1, report, T0 + 10, cap), label);
  }
});

test('a validly signed but malformed runtime report is rejected and changes nothing', () => {
  const { trust, device } = paired();
  assert.ok(trust.acceptReport(signed(device, 1, runtime), T0 + 10).ok);
  const before = trust.snapshot();
  for (const [label, report, cap] of malformed) {
    assert.equal(reason(trust.acceptReport(forced(device, 2, report, cap), T0 + 10)), 'malformed', label);
  }
  assert.deepEqual(trust.snapshot(), before);
  // The same signing path is accepted once the body is valid.
  assert.ok(trust.acceptReport(forced(device, 2, runtime), T0 + 10).ok);
});

test('a later report without a runtime clears the old one, and legacy reports still work', () => {
  const { trust, device } = paired();
  assert.ok(trust.acceptReport(signed(device, 1, runtime), T0 + 10).ok);
  const legacy = trust.acceptReport(signed(device, 2, undefined, T0 + 20), T0 + 20);
  assert.ok(legacy.ok);
  assert.deepEqual(legacy.host.activity, base);
  assert.ok(trust.acceptReport(signed(device, 3, runtime, T0 + 30), T0 + 30).ok);
  const bare = signCapabilityReport(device, { coordinatorId, counter: 4, capabilities, now: T0 + 40 });
  const cleared = trust.acceptReport(bare, T0 + 40);
  assert.ok(cleared.ok);
  assert.equal(cleared.host.activity, undefined);
});

test('a snapshot keeps the runtime report and refuses an edited one', () => {
  const { trust, device } = paired();
  assert.ok(trust.acceptReport(signed(device, 1, runtime), T0 + 10).ok);
  const text = JSON.stringify(trust.snapshot());
  const restored = new HostTrust({ coordinatorId, snapshot: JSON.parse(text) });
  assert.deepEqual(restored.get(device.deviceId)?.activity, { ...base, runtime });

  const edited = (change: (report: Runtime & Record<string, unknown>) => void) => {
    const snapshot = JSON.parse(text);
    change(snapshot.hosts[0].activity.runtime);
    return snapshot;
  };
  for (const change of [
    (report: Runtime) => void (report.checkedAt = T0 + 11),
    (report: Runtime) => void (report.checkedAt = T0 + 10 - runtimeMaxAge),
    (report: Runtime) => void (report.checkedAt = 0),
    (report: Runtime) => void report.cards.pop(),
    (report: Runtime) => void (report.cards = [null, null]),
    (report: Runtime) => void (report.cards[0] = { backend: 'rocm', torch: true }),
    (report: Runtime) => void (report.cards[0] = { backend: 'cuda' }),
    (report: Runtime & Record<string, unknown>) => void (report.note = 'x'),
  ]) {
    assert.throws(() => new HostTrust({ coordinatorId, snapshot: edited(change) }));
  }
});

test('the pool drops an expired runtime report and keeps the rest of a fresh reading', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'hive-runtime-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pool = openMachinePool(home);
  const id = readFileSync(join(home, 'coordinator-id'), 'utf8');
  const trust = openTrustStore(join(home, 'trust.sqlite'), { coordinatorId: id });
  try {
    const device = generateDeviceIdentity();
    const invitation = trust.createInvitation({ now: T0 });
    const request = createPairingRequest(device, invitation, { name: 'Desk', now: T0 });
    assert.ok(trust.submitPairingRequest(request, T0).ok);
    assert.ok(trust.approve(device.deviceId, { operator: 'owner', now: T0 }).ok);
    const send = (counter: number, activity: MachineActivity, now: number) =>
      assert.ok(
        trust.acceptReport(
          signCapabilityReport(device, { coordinatorId: id, counter, capabilities, activity, now }),
          now,
        ).ok,
      );

    // Ten seconds of life left when signed: the reading outlives the check.
    const aging = { ...runtime, checkedAt: T0 + 10_000 - runtimeMaxAge };
    send(1, { ...base, runtime: aging }, T0);
    assert.deepEqual(pool.machines(T0 + 9_999)[0].activity, { ...base, runtime: aging });
    assert.deepEqual(pool.machines(T0 + 10_000)[0].activity, base);
    assert.equal(pool.machines(T0 + 30_001)[0].activity, null);

    send(2, { ...base, runtime: { ...runtime, checkedAt: T0 + 40_000 } }, T0 + 40_000);
    assert.deepEqual(pool.machines(T0 + 40_000)[0].activity?.runtime?.checkedAt, T0 + 40_000);
    // A clock that has gone backwards shows nothing from the future.
    assert.equal(pool.machines(T0 + 39_999)[0].activity, null);

    send(3, base, T0 + 50_000);
    assert.deepEqual(pool.machines(T0 + 50_000)[0].activity, base);
  } finally {
    trust.close();
    pool.close();
  }
});

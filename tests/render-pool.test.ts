import assert from 'node:assert/strict';
import { sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { openMachinePool } from '../apps/server/src/pool.ts';
import {
  createPairingRequest,
  generateDeviceIdentity,
  signCapabilityReport,
  type Capabilities,
} from '../packages/worker/src/pairing.ts';
import type { RenderEvidence } from '../packages/worker/src/render-history.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';

const base = {
  os: 'Linux',
  arch: 'x64',
  logicalCores: 8,
  memoryBytes: 16 * 1024 ** 3,
  gpus: [],
  encoders: ['libx264'],
};
const activity = {
  agents: 1,
  cpuPercent: 12,
  memoryAvailable: 4 * 1024 ** 3,
  diskTotal: 120 * 1024 ** 3,
  diskAvailable: 24 * 1024 ** 3,
};
const evidence = (measuredAt: number): RenderEvidence => ({
  v: 1,
  measuredAt,
  samples: [
    { codec: 'libx264', ms: [812.5, 790, 801.25], bytes: 412_345 },
    { codec: 'h264_nvenc', ms: [140, 131.5, 133], bytes: 398_112 },
  ],
});

// Windows keeps SQLite files locked until all readers and writers close.
function removeHome(root: string) {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

test('signed render evidence reaches the pool through a paired machine, survives restart, is cleared by a legacy report and disappears on revocation', (t) => {
  const rootA = mkdtempSync(join(tmpdir(), 'hive-render-a-')),
    rootB = mkdtempSync(join(tmpdir(), 'hive-render-b-'));
  let a = openDeviceLink(rootA);
  const b = openDeviceLink(rootB);
  let pool = openMachinePool(rootA);
  t.after(() => {
    pool.close();
    a.close();
    b.close();
    removeHome(rootA);
    removeHome(rootB);
  });
  const joined = b.request({ kind: 'join', name: 'Render box', code: a.request({ kind: 'invite' }).code });
  const [target] = joined.targets;
  a.request({ kind: 'submit', code: joined.code });
  const render = evidence(Date.now() - 60_000);

  // Evidence from a machine that is not yet approved is never accepted or shown.
  assert.equal(a.accept(b.report(target, { ...base, render }, activity)), false);
  assert.deepEqual(pool.machines(), []);
  a.request({ kind: 'approve', id: b.deviceId });
  assert.equal(pool.machines()[0].capabilities, null);

  const report = b.report(target, { ...base, render }, activity);
  const edited = { ...report, payload: report.payload.replace('"bytes":412345', '"bytes":412346') };
  assert.notEqual(edited.payload, report.payload);
  assert.equal(a.accept(edited), false);
  assert.equal(pool.machines()[0].capabilities, null);
  assert.ok(a.accept(report));
  assert.deepEqual(pool.machines()[0].capabilities?.render, render);
  assert.deepEqual(pool.machines()[0].activity, activity);

  pool.close();
  a.close();
  a = openDeviceLink(rootA);
  pool = openMachinePool(rootA);
  assert.deepEqual(pool.machines()[0].capabilities?.render, render);
  assert.equal(a.accept(report), false);

  // A report without evidence (an older worker, or cleared history) removes the old timings.
  assert.ok(a.accept(b.report(target, base, activity)));
  const legacy = pool.machines()[0].capabilities;
  assert.equal(legacy?.render, undefined);
  assert.deepEqual(legacy?.encoders, base.encoders);

  assert.ok(a.accept(b.report(target, { ...base, render }, activity)));
  assert.deepEqual(pool.machines()[0].capabilities?.render, render);
  a.request({ kind: 'revoke', id: b.deviceId });
  assert.deepEqual(pool.machines(), []);
  assert.equal(a.accept(b.report(target, { ...base, render }, activity)), false);
  pool.close();
  pool = openMachinePool(rootA);
  assert.deepEqual(pool.machines(), []);
});

test('invalid, future-dated or tampered render evidence is refused by the signer and by the coordinator', (t) => {
  const now = 1_800_000_000_000;
  const root = mkdtempSync(join(tmpdir(), 'hive-render-pool-'));
  const pool = openMachinePool(root);
  const coordinatorId = readFileSync(join(root, 'coordinator-id'), 'utf8');
  const trust = openTrustStore(join(root, 'trust.sqlite'), { coordinatorId });
  t.after(() => {
    trust.close();
    pool.close();
    removeHome(root);
  });
  const device = generateDeviceIdentity();
  const request = createPairingRequest(device, trust.createInvitation({ now }), { name: 'Desk', now });
  assert.ok(trust.submitPairingRequest(request, now).ok);
  assert.ok(trust.approve(device.deviceId, { operator: 'owner', now }).ok);

  // A correctly signed report built without the signer's own validation: what a
  // modified worker holding a trusted key could send.
  const forge = (counter: number, render: unknown, issuedAt = now) => {
    const payload = JSON.stringify({
      v: 1,
      coordinatorId,
      deviceId: device.deviceId,
      counter,
      issuedAt,
      capabilities: { ...base, render },
    });
    const signature = sign(
      null,
      Buffer.from(`hive/capability-report/v1\n${payload}`),
      device.privateKey,
    ).toString('base64url');
    return { payload, signature };
  };
  const shown = () => pool.machines(now)[0].capabilities;

  const good = evidence(now - 5000);
  const [first, second] = good.samples;
  const invalid: unknown[] = [
    { ...good, measuredAt: now + 1 },
    { ...good, measuredAt: now - 0.5 },
    { ...good, measuredAt: 0 },
    { ...good, measuredAt: String(now) },
    { ...good, v: 2 },
    { ...good, host: 'desk.local' },
    { ...good, samples: [] },
    { ...good, samples: [first, first] },
    { ...good, samples: [{ ...first, codec: 'hevc_nvenc' }] },
    { ...good, samples: [{ ...first, ms: [800, 790] }] },
    { ...good, samples: [{ ...first, ms: [800, 790, 0] }] },
    { ...good, samples: [{ ...first, ms: [800, 790, 120_001] }] },
    { ...good, samples: [{ ...first, ms: [800, 790, '801'] }] },
    { ...good, samples: [{ ...first, bytes: 0 }] },
    { ...good, samples: [{ ...first, bytes: 1.5 }] },
    { ...good, samples: [{ ...first, command: 'ffmpeg -i input.mp4' }, second] },
    { v: 1, measuredAt: now - 5000 },
    null,
    'fast',
    [],
  ];
  for (const render of invalid) {
    assert.throws(
      () =>
        signCapabilityReport(device, {
          coordinatorId,
          counter: 1,
          now,
          capabilities: { ...base, render } as Capabilities,
        }),
      JSON.stringify(render),
    );
    assert.equal(trust.acceptReport(forge(1, render), now).ok, false, JSON.stringify(render));
  }
  assert.equal(shown(), null);

  // The same forged envelope is accepted once its evidence is valid, so the
  // refusals above are about the evidence and not the signature.
  assert.ok(trust.acceptReport(forge(1, good), now).ok);
  assert.deepEqual(shown()?.render, good);

  // A measurement taken at the moment of signing is allowed; one after it is not,
  // even when the coordinator's own clock is already past that time.
  assert.ok(trust.acceptReport(forge(2, evidence(now)), now).ok);
  assert.deepEqual(shown()?.render, evidence(now));
  assert.equal(trust.acceptReport(forge(3, evidence(now + 1000)), now + 5000).ok, false);

  const signed = signCapabilityReport(device, {
    coordinatorId,
    counter: 3,
    now,
    capabilities: { ...base, render: good },
  });
  for (const [from, to] of [
    ['"ms":[140,', '"ms":[14,'],
    [`"measuredAt":${now - 5000}`, `"measuredAt":${now - 4000}`],
    ['"codec":"h264_nvenc"', '"codec":"h264_amf"'],
  ]) {
    const payload = signed.payload.replace(from, to);
    assert.notEqual(payload, signed.payload);
    assert.equal(trust.acceptReport({ ...signed, payload }, now).ok, false);
  }
  // Evidence signed by a different key is not this machine's evidence.
  const stranger = generateDeviceIdentity();
  const foreign = signCapabilityReport(stranger, {
    coordinatorId,
    counter: 3,
    now,
    capabilities: { ...base, render: good },
  });
  assert.equal(trust.acceptReport(foreign, now).ok, false);
  assert.equal(trust.acceptReport({ ...signed, signature: foreign.signature }, now).ok, false);

  // Nothing refused above replaced or removed the last accepted evidence.
  assert.deepEqual(shown()?.render, evidence(now));
  assert.ok(trust.acceptReport(signed, now).ok);
  assert.deepEqual(shown()?.render, good);
  assert.deepEqual(pool.machines(now).length, 1);
  const payload = JSON.stringify(pool.machines(now));
  for (const secret of [device.publicKey, coordinatorId]) assert.ok(!payload.includes(secret));

  assert.ok(trust.acceptReport(forge(4, undefined), now).ok);
  assert.equal(shown()?.render, undefined);
  assert.ok(trust.revoke(device.deviceId, { operator: 'owner', now }).ok);
  assert.equal(trust.acceptReport(forge(5, good), now).ok, false);
  assert.deepEqual(pool.machines(now), []);
});

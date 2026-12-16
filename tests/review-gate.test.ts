import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { syntheticSample, type HostSample } from '../packages/worker/src/host.ts';
import { LeaseBook } from '../packages/worker/src/leases.ts';
import { createPairingRequest, generateDeviceIdentity } from '../packages/worker/src/pairing.ts';
import { createReviewGate, type ReviewDecision } from '../packages/worker/src/review-gate.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';

const project = 'alpha';
const other = 'alpha:more';
const denied = { ok: false, code: 'access-denied' };
const pressure = { ok: false, code: 'host-pressure' };
const gib = 1024 ** 3;
const reserve = (id: string) => ({
  kind: 'reserve' as const,
  jobId: id,
  requestId: id,
  generation: 1,
  memoryBytes: gib,
  diskBytes: gib,
});
const claim = (leaseId: string) => ({ kind: 'claim' as const, leaseId, claimId: 'first' });
function accepted(decision: ReviewDecision) {
  assert.ok(decision.ok);
  return decision;
}

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-review-'));
  const time = { now: 1_800_000_000_000 };
  const clock = () => time.now;
  const trust = openTrustStore(join(dir, 'trust.sqlite'), { coordinatorId: 'home' });
  const file = join(dir, 'leases.sqlite');
  const leases = new LeaseBook({ file, clock });
  t.after(() => {
    leases.close();
    trust.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const samples = new Map<string, HostSample>();
  const enroll = (name: string, approved = true) => {
    const key = generateDeviceIdentity();
    const id = key.deviceId;
    const invitation = trust.createInvitation({ now: clock() });
    const request = createPairingRequest(key, invitation, { name, now: clock() });
    assert.ok(trust.submitPairingRequest(request, clock()).ok);
    if (approved) assert.ok(trust.approve(id, { operator: 'Owner', now: clock() }).ok);
    leases.setWorker(id, { classes: { review: 3 } });
    samples.set(id, syntheticSample({ sampledAt: clock() }));
    assert.equal(trust.setReviewAccess(id, project, true), approved);
    return id;
  };
  const a = enroll('A'),
    b = enroll('B');
  const gate = (ledger: LeaseBook) =>
    createReviewGate({
      clock,
      trust,
      leases: ledger,
      mayReview: trust.mayReview,
      sample: (id) => samples.get(id),
    });
  return { review: gate(leases), gate, file, clock, time, trust, leases, samples, enroll, a, b };
}

test('trust, project access and fresh measurements are each necessary to start a review', (t) => {
  const { review, a, enroll, trust, samples, leases, time } = setup(t);
  const pending = enroll('Pending', false);
  const action = reserve('check');
  assert.deepEqual(review(pending, project, action), denied);
  assert.deepEqual(review(a, other, action), denied);
  samples.delete(a);
  assert.deepEqual(review(a, project, action), pressure);
  for (const sampledAt of [time.now - 30_001, time.now + 1]) {
    samples.set(a, syntheticSample({ sampledAt }));
    assert.deepEqual(review(a, project, action), pressure);
  }
  samples.set(a, syntheticSample({ sampledAt: time.now, cpuPercent: 98 }));
  const forged = {
    ...action,
    sample: syntheticSample({ sampledAt: time.now }),
    policy: { maxCpuPercent: 100 },
  };
  assert.deepEqual(review(a, project, forged), pressure);
  assert.equal(leases.list().length, 0);
  samples.set(a, syntheticSample({ sampledAt: time.now }));
  const offered = accepted(review(a, project, action));
  assert.ok(accepted(review(a, project, action)).replayed);
  assert.ok(trust.setReviewAccess(a, project, false));
  assert.deepEqual(review(a, project, action), denied);
  assert.deepEqual(review(a, project, claim(offered.leaseId)), denied);
  assert.ok(trust.setReviewAccess(a, project, true));
  samples.set(a, syntheticSample({ sampledAt: time.now, memoryAvailable: 2 * gib }));
  assert.deepEqual(review(a, project, claim(offered.leaseId)), pressure);
  assert.equal(leases.get(offered.leaseId)?.state, 'reserved');
});

test('a restart preserves project and worker bindings and conflicts reveal no other lease', (t) => {
  const { a, b, review, trust, file, clock, gate, leases } = setup(t);
  assert.ok(trust.setReviewAccess(a, other, true));
  const { leaseId } = accepted(review(a, project, reserve('j')));
  const second = new LeaseBook({ file, clock });
  try {
    const resume = gate(second);
    assert.deepEqual(resume(b, project, claim(leaseId)), denied);
    assert.deepEqual(resume(a, other, claim(leaseId)), denied);
    const { fence } = accepted(resume(a, project, claim(leaseId)));
    assert.ok(fence);
    assert.deepEqual(resume(b, project, reserve('j')), { ok: false, code: 'request-conflict' });
    assert.equal(accepted(resume(a, project, reserve('j'))).fence, undefined);
    const beat = { kind: 'heartbeat' as const, leaseId, fence };
    const done = {
      kind: 'complete' as const,
      leaseId,
      fence,
      outcome: 'succeeded' as const,
      result: 'reviewed',
    };
    for (const action of [beat, done]) {
      assert.deepEqual(resume(b, project, action), denied);
      assert.deepEqual(resume(a, other, action), denied);
    }
    assert.equal(accepted(resume(a, project, beat)).state, 'running');
    assert.equal(accepted(resume(a, project, done)).state, 'succeeded');
    assert.equal(leases.get(leaseId)?.result, 'reviewed');
  } finally {
    second.close();
  }
});

test('revocation blocks an existing offer and a late report without freeing uncertain capacity', (t) => {
  const { review, a, trust, leases, time } = setup(t);
  const { leaseId } = accepted(review(a, project, reserve('running')));
  const { fence } = accepted(review(a, project, claim(leaseId)));
  assert.ok(fence);
  const pending = accepted(review(a, project, reserve('pending')));
  assert.ok(trust.revoke(a, { operator: 'Owner', now: time.now }).ok);
  assert.deepEqual(review(a, project, reserve('new')), denied);
  assert.deepEqual(review(a, project, claim(pending.leaseId)), denied);
  assert.deepEqual(review(a, project, { kind: 'heartbeat', leaseId, fence }), denied);
  const report = {
    kind: 'complete' as const,
    leaseId,
    fence,
    outcome: 'succeeded' as const,
    result: 'ignored',
  };
  assert.deepEqual(review(a, project, report), denied);
  time.now += 30_001;
  assert.deepEqual(review(a, project, report), denied);
  assert.equal(leases.get(pending.leaseId)?.state, 'expired');
  assert.equal(leases.get(leaseId)?.state, 'uncertain');
  assert.equal(leases.get(leaseId)?.result, null);
  assert.equal(leases.get(leaseId)?.lateReport, null);
  assert.equal(leases.usage(a).classes.review, 1);
});

test('project review access is opt-in, exact and durable independently of machine trust', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-project-'));
  const open = () => openTrustStore(join(dir, 'trust.sqlite'), { coordinatorId: 'home' });
  const key = generateDeviceIdentity();
  const id = key.deviceId;
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const start = open();
  try {
    const invite = start.createInvitation();
    assert.ok(start.submitPairingRequest(createPairingRequest(key, invite, { name: 'Reviewer' })).ok);
    assert.equal(start.setReviewAccess(id, project, true), false);
    assert.ok(start.approve(id, { operator: 'Owner' }).ok);
    assert.equal(start.mayReview(id, project), false);
    for (const invalid of ['', ' alpha', 'x\0y', '\ud800', 'z'.repeat(257)]) {
      assert.equal(start.setReviewAccess(id, invalid, true), false);
    }
    assert.ok(start.setReviewAccess(id, project, true));
    assert.ok(start.setReviewAccess(id, project, true));
    assert.deepEqual(start.reviewProjects(id), [project]);
  } finally {
    start.close();
  }
  const restored = open(),
    operator = open();
  try {
    assert.equal(restored.mayReview(id, project), true);
    assert.equal(restored.mayReview(id, other), false);
    assert.ok(operator.setReviewAccess(id, project, false));
    assert.equal(restored.mayReview(id, project), false);
    assert.ok(operator.setReviewAccess(id, other, true));
    assert.ok(operator.revoke(id, { operator: 'Owner' }).ok);
    assert.equal(restored.mayReview(id, other), false);
    assert.deepEqual(restored.reviewProjects(id), []);
    assert.equal(restored.setReviewAccess(id, other, true), false);
  } finally {
    restored.close();
    operator.close();
  }
});

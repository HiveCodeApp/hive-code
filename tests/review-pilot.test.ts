import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LeaseBook } from '../packages/worker/src/leases.ts';
import {
  createPairingRequest,
  generateDeviceIdentity,
  signCapabilityReport,
  type DeviceIdentity,
  type SignedEnvelope,
} from '../packages/worker/src/pairing.ts';
import {
  createPilotWorker,
  inputDigest,
  openReviewPilot,
  PILOT_LIMITS,
  signPilotMessage,
  type PilotDecision,
  type ReviewFile,
  type ReviewResult,
} from '../packages/worker/src/review-pilot.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';

const gib = 1024 ** 3;
const home = 'home';
const project = 'alpha';
const files: ReviewFile[] = [
  { path: 'src/a.ts', text: 'const a = 1;\n// TODO later\nconsole.log(a);\n' },
  { path: 'src/b.ts', text: 'export const b = 2;\n' },
];
const one = files.slice(0, 1);

interface Host {
  identity: DeviceIdentity;
  id: string;
  counter: number;
  worker: ReturnType<typeof createPilotWorker>;
}

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-pilot-'));
  const time = { now: 1_800_000_000_000 };
  const clock = () => time.now;
  const coordinator = generateDeviceIdentity();
  const open = () => {
    const trust = openTrustStore(join(dir, 'trust.sqlite'), { coordinatorId: home });
    const leases = new LeaseBook({ file: join(dir, 'leases.sqlite'), clock });
    const pilot = openReviewPilot({
      file: join(dir, 'pilot.sqlite'),
      identity: coordinator,
      coordinatorId: home,
      trust,
      leases,
      clock,
    });
    return { trust, leases, pilot };
  };
  const close = (): void => {
    c.live.pilot.close();
    c.live.leases.close();
    c.live.trust.close();
  };
  const c = {
    live: open(),
    time,
    coordinator,
    restart(): void {
      close();
      c.live = open();
    },
    report(host: Host): void {
      host.counter += 1;
      const envelope = signCapabilityReport(host.identity, {
        coordinatorId: home,
        counter: host.counter,
        now: clock(),
        capabilities: {
          os: 'linux',
          arch: 'x64',
          logicalCores: 8,
          memoryBytes: 16 * gib,
          gpus: [],
          encoders: [],
        },
        activity: {
          agents: 0,
          cpuPercent: 10,
          memoryAvailable: 12 * gib,
          diskTotal: 500 * gib,
          diskAvailable: 200 * gib,
        },
      });
      assert.ok(c.live.trust.acceptReport(envelope, clock()).ok);
    },
    enroll(name: string): Host {
      const identity = generateDeviceIdentity();
      const { trust, leases } = c.live;
      const invitation = trust.createInvitation({ now: clock() });
      const request = createPairingRequest(identity, invitation, { name, now: clock() });
      assert.ok(trust.submitPairingRequest(request, clock()).ok);
      assert.ok(trust.approve(identity.deviceId, { operator: 'Owner', now: clock() }).ok);
      assert.ok(trust.setReviewAccess(identity.deviceId, project, true));
      leases.setWorker(identity.deviceId, { classes: { review: 1 } });
      const host: Host = {
        identity,
        id: identity.deviceId,
        counter: 0,
        worker: createPilotWorker({
          identity,
          coordinatorId: home,
          coordinatorKey: coordinator.publicKey,
        }),
      };
      c.report(host);
      return host;
    },
    /** Carries one envelope to the coordinator and its receipt back. */
    deliver(host: Host, envelope: SignedEnvelope | null): PilotDecision {
      assert.ok(envelope);
      const { decision, reply } = c.live.pilot.receive(envelope);
      if (reply) host.worker.receive(reply);
      return decision;
    },
    /** Offers, accepts and claims. Returns the running lease. */
    begin(host: Host, jobId: string, input = files, attempt = 1): string {
      const offered = c.live.pilot.offer({
        projectId: project,
        jobId,
        workerId: host.id,
        files: input,
        attempt,
      });
      assert.ok(offered.ok);
      const accepted = host.worker.accept(offered.offer);
      assert.ok(accepted.ok);
      assert.equal(state(c.deliver(host, accepted.claim)), 'running');
      return offered.leaseId;
    },
  };
  t.after(() => {
    close();
    rmSync(dir, { force: true, recursive: true });
  });
  return c;
}

const state = (decision: PilotDecision) => (decision.ok ? decision.state : decision.code);

function result(
  signer: Host,
  as: Host,
  leaseId: string,
  fence: number,
  seq: number,
  body: Partial<ReviewResult> & { jobId: string },
  input = files,
) {
  return signPilotMessage(signer.identity, {
    v: 1,
    coordinatorId: home,
    workerId: as.id,
    leaseId,
    seq,
    type: 'result',
    fence,
    outcome: 'succeeded',
    result: { inputDigest: inputDigest(input), filesReviewed: input.length, findings: [], ...body },
  });
}

test('a paired host delivers one bounded review exactly once across a coordinator restart', (t) => {
  const c = setup(t);
  const a = c.enroll('A');
  const b = c.enroll('B');
  const request = { projectId: project, jobId: 'job', workerId: a.id, files };
  const offered = c.live.pilot.offer(request);
  assert.ok(offered.ok);
  const { leaseId } = offered;
  const again = c.live.pilot.offer(request);
  assert.ok(again.ok && again.replayed && again.leaseId === leaseId);
  assert.deepEqual(again.offer, offered.offer);
  assert.deepEqual(c.live.pilot.offer({ ...request, workerId: b.id }), {
    ok: false,
    code: 'request-conflict',
  });
  assert.deepEqual(c.live.pilot.offer({ ...request, files: one }), { ok: false, code: 'request-conflict' });

  assert.deepEqual(c.live.pilot.offer({ ...request, maxFindings: 0 }), {
    ok: false,
    code: 'request-conflict',
  });

  // Only the addressed host, with an untouched envelope, accepts the offer.
  assert.deepEqual(b.worker.accept(offered.offer), { ok: false, reason: 'not-for-me' });
  const tampered = { ...offered.offer, payload: offered.offer.payload.replace('"job"', '"jab"') };
  assert.deepEqual(a.worker.accept(tampered), { ok: false, reason: 'bad-signature' });
  const accepted = a.worker.accept(offered.offer);
  assert.ok(accepted.ok);
  assert.deepEqual(a.worker.accept(offered.offer), { ok: false, reason: 'duplicate' });

  const claimed = c.live.pilot.receive(accepted.claim);
  assert.ok(claimed.decision.ok && claimed.decision.fence && claimed.reply);
  const fence = claimed.decision.fence;
  assert.deepEqual(a.worker.receive(claimed.reply), { ok: true, state: 'running' });
  assert.equal(state(c.live.pilot.receive(accepted.claim).decision), 'replay');
  assert.equal(state(c.deliver(a, a.worker.step(leaseId))), 'running');
  // A receipt for an earlier message cannot be played back to the host.
  assert.deepEqual(a.worker.receive(claimed.reply), { ok: false, reason: 'unexpected' });

  c.restart();
  assert.deepEqual(c.live.pilot.offerFor(leaseId), offered.offer);
  assert.equal(c.live.leases.get(leaseId)?.fence, fence);
  assert.equal(state(c.deliver(a, a.worker.step(leaseId))), 'running');
  const report = a.worker.step(leaseId);
  assert.ok(report);
  const first = c.live.pilot.receive(report);
  assert.ok(first.decision.ok && !first.decision.replayed && first.decision.state === 'succeeded');
  assert.equal(first.decision.fence, undefined);
  const stored = c.live.leases.get(leaseId)?.result;
  assert.deepEqual(stored, {
    jobId: 'job',
    inputDigest: inputDigest(files),
    filesReviewed: 2,
    findings: [
      { path: 'src/a.ts', line: 2, rule: 'unfinished', message: 'Unfinished work marker' },
      { path: 'src/a.ts', line: 3, rule: 'debug-output', message: 'Debug output left in place' },
    ],
  });

  // The receipt was lost: a fresh copy is acknowledged, the old envelope and a new story are not.
  const retried = c.deliver(a, a.worker.resend(leaseId));
  assert.ok(retried.ok && retried.replayed && retried.state === 'succeeded');
  assert.equal(a.worker.status(leaseId)?.state, 'done');
  assert.equal(state(c.live.pilot.receive(report).decision), 'replay');
  const seq = a.worker.status(leaseId)!.seq;
  const different = result(a, a, leaseId, fence, seq + 1, { jobId: 'job' });
  assert.equal(state(c.live.pilot.receive(different).decision), 'result-conflict');
  c.restart();
  assert.equal(state(c.live.pilot.receive(different).decision), 'replay');
  assert.deepEqual(c.live.leases.get(leaseId)?.result, stored);
  assert.equal(c.live.leases.usage(a.id).classes.review, undefined);
});

test('another host, a forged identity, a wrong fence and malformed input change nothing', (t) => {
  const c = setup(t);
  const a = c.enroll('A');
  const b = c.enroll('B');
  const stranger: Host = { ...b, identity: generateDeviceIdentity(), id: '' };
  stranger.id = stranger.identity.deviceId;
  const leaseId = c.begin(a, 'job');
  const { fence, seq } = a.worker.status(leaseId)!;
  assert.ok(fence);
  const { pilot, leases } = c.live;
  const body = { jobId: 'job' };

  const attempts: Array<[SignedEnvelope | unknown, string]> = [
    [result(b, b, leaseId, fence, 1, body), 'access-denied'],
    [result(b, b, leaseId, fence, seq + 50, body), 'access-denied'],
    [result(b, a, leaseId, fence, seq + 1, body), 'bad-signature'],
    [result(stranger, stranger, leaseId, fence, 1, body), 'unknown-device'],
    [result(a, a, 'lease-999', fence, 1, body), 'access-denied'],
    [{ payload: '{}', signature: 'x' }, 'malformed'],
    [{ ...result(a, a, leaseId, fence, seq + 1, body), extra: true }, 'malformed'],
    ['not an envelope', 'malformed'],
    [result(a, a, leaseId, fence + 1, seq + 1, body), 'stale-fence'],
  ];
  for (const [envelope, code] of attempts) assert.equal(state(pilot.receive(envelope).decision), code);
  const elsewhere = JSON.parse(result(a, a, leaseId, fence, seq + 2, body).payload);
  const moved = signPilotMessage(a.identity, { ...elsewhere, coordinatorId: 'other' });
  assert.equal(state(pilot.receive(moved).decision), 'wrong-coordinator');
  assert.equal(pilot.receive(moved).reply, null);

  // host-b's high number did not burn host-a's sequence, and nothing was recorded.
  const lease = leases.get(leaseId)!;
  assert.deepEqual([lease.state, lease.result, lease.lateReport], ['running', null, null]);
  assert.equal(state(pilot.receive(result(a, a, leaseId, fence, seq + 2, body)).decision), 'succeeded');
});

test('offers and results stay inside their bounds and bound to their input', (t) => {
  const c = setup(t);
  const a = c.enroll('A');
  const { pilot, leases } = c.live;
  const base = { projectId: project, jobId: 'bounds', workerId: a.id };
  const many = Array.from({ length: PILOT_LIMITS.maxFiles + 1 }, (_, i) => ({ path: `f${i}.ts`, text: 'x' }));
  const big = 'x'.repeat(PILOT_LIMITS.maxFileBytes);
  const invalid: ReviewFile[][] = [
    [],
    many,
    [{ path: '../secret', text: 'x' }],
    [{ path: '/etc/passwd', text: 'x' }],
    [{ path: 'a.ts', text: 'x\0y' }],
    [{ path: 'a.ts', text: big + 'x' }],
    [
      { path: 'a.ts', text: 'x' },
      { path: 'a.ts', text: 'y' },
    ],
    Array.from({ length: 5 }, (_, i) => ({ path: `f${i}.ts`, text: big })),
  ];
  for (const input of invalid)
    assert.deepEqual(pilot.offer({ ...base, files: input }), { ok: false, code: 'invalid-input' });
  assert.deepEqual(pilot.offer({ ...base, files, attempt: 0 }), { ok: false, code: 'invalid-input' });
  assert.equal(leases.list().length, 0);
  assert.deepEqual(pilot.offer({ ...base, files, projectId: 'beta' }), { ok: false, code: 'access-denied' });

  const leaseId = c.begin(a, 'bounds');
  const { fence, seq } = a.worker.status(leaseId)!;
  assert.ok(fence);
  const finding = { path: 'src/a.ts', line: 1, rule: 'r', message: 'm' };
  const bad: Array<Partial<ReviewResult> & { jobId: string }> = [
    { jobId: 'other' },
    { jobId: 'bounds', inputDigest: inputDigest(one) },
    { jobId: 'bounds', filesReviewed: 1 },
    { jobId: 'bounds', filesReviewed: 3 },
    { jobId: 'bounds', findings: [{ ...finding, path: 'src/elsewhere.ts' }] },
    { jobId: 'bounds', findings: [{ ...finding, line: 99 }] },
  ];
  bad.forEach((body, i) =>
    assert.equal(
      state(pilot.receive(result(a, a, leaseId, fence, seq + 1 + i, body)).decision),
      'invalid-result',
    ),
  );
  assert.throws(() =>
    result(a, a, leaseId, fence, 99, {
      jobId: 'bounds',
      findings: Array.from({ length: PILOT_LIMITS.maxFindings + 1 }, () => finding),
    }),
  );
  assert.deepEqual([leases.get(leaseId)?.state, leases.get(leaseId)?.result], ['running', null]);

  // One review slot per host: a second job waits for the first to finish.
  const next = { ...base, jobId: 'capped', files, maxFindings: 1 };
  assert.deepEqual(pilot.offer(next), { ok: false, code: 'capacity' });
  const done = result(a, a, leaseId, fence, seq + 1 + bad.length, { jobId: 'bounds' });
  assert.equal(state(pilot.receive(done).decision), 'succeeded');

  // The host caps its own findings at the limit the offer set.
  const capped = pilot.offer(next);
  assert.ok(capped.ok);
  const accepted = a.worker.accept(capped.offer);
  assert.ok(accepted.ok);
  assert.equal(state(c.deliver(a, accepted.claim)), 'running');
  for (let i = 0; i < 3; i++) c.deliver(a, a.worker.step(capped.leaseId));
  const kept = leases.get(capped.leaseId)!;
  assert.equal(kept.state, 'succeeded');
  assert.deepEqual(
    (kept.result as ReviewResult).findings.map((found) => found.rule),
    ['unfinished'],
  );
});

test('cancellation reaches the host on a heartbeat and is confirmed without findings', (t) => {
  const c = setup(t);
  const a = c.enroll('A');
  const { pilot, leases } = c.live;

  const unstarted = pilot.offer({ projectId: project, jobId: 'early', workerId: a.id, files });
  assert.ok(unstarted.ok);
  assert.equal(pilot.cancel(unstarted.leaseId)?.state, 'cancelled');
  assert.equal(pilot.offerFor(unstarted.leaseId), null);
  const accepted = a.worker.accept(unstarted.offer);
  assert.ok(accepted.ok);
  assert.equal(state(c.deliver(a, accepted.claim)), 'not-claimable');
  assert.equal(a.worker.status(unstarted.leaseId)?.state, 'stopped');
  assert.equal(a.worker.step(unstarted.leaseId), null);
  assert.equal(pilot.cancel('lease-999'), null);

  const leaseId = c.begin(a, 'late');
  const flagged = pilot.cancel(leaseId, 'changed my mind');
  assert.deepEqual([flagged?.state, flagged?.cancelRequested], ['running', true]);
  assert.equal(leases.usage(a.id).classes.review, 1);
  const beat = c.deliver(a, a.worker.step(leaseId));
  assert.ok(beat.ok && beat.cancelRequested);
  assert.equal(state(c.deliver(a, a.worker.step(leaseId))), 'cancelled');
  assert.equal(a.worker.status(leaseId)?.state, 'done');
  assert.deepEqual(leases.get(leaseId)?.result, {
    jobId: 'late',
    inputDigest: inputDigest(files),
    filesReviewed: 1,
    findings: [],
  });
  assert.equal(leases.usage(a.id).classes.review, undefined);
});

test('a lapsed lease refuses its result and the retry on another host is fenced from the first', (t) => {
  const c = setup(t);
  const a = c.enroll('A');
  const b = c.enroll('B');
  const leaseId = c.begin(a, 'job', one);
  assert.equal(state(c.deliver(a, a.worker.step(leaseId))), 'running');
  c.time.now += 30_001;
  assert.equal(state(c.deliver(a, a.worker.step(leaseId))), 'not-running');
  assert.deepEqual(
    [a.worker.status(leaseId)?.state, a.worker.status(leaseId)?.code],
    ['stopped', 'not-running'],
  );
  const { pilot, leases } = c.live;
  const lapsed = leases.get(leaseId)!;
  assert.deepEqual([lapsed.state, lapsed.result], ['uncertain', null]);
  assert.ok(lapsed.lateReport);

  const retry = { projectId: project, jobId: 'job', workerId: b.id, files: one, attempt: 2 };
  // The stale report from host-b's last sample blocks admission until it reports again.
  assert.deepEqual(pilot.offer(retry), { ok: false, code: 'host-pressure' });
  c.report(b);
  assert.deepEqual(pilot.offer(retry), { ok: false, code: 'job-active' });
  assert.ok(leases.abandon(leaseId, 'inspected').ok);
  const second = c.begin(b, 'job', one, 2);
  assert.ok(leases.get(second)!.fence! > lapsed.fence!);

  // The first host cannot publish into either lease, with either fence.
  const seq = a.worker.status(leaseId)!.seq;
  assert.equal(state(pilot.receive(a.worker.resend(leaseId)!).decision), 'not-running');
  const body = { jobId: 'job' };
  const attempts: Array<[SignedEnvelope, string]> = [
    [result(a, a, leaseId, leases.get(second)!.fence!, seq + 2, body, one), 'stale-fence'],
    [result(a, a, second, leases.get(second)!.fence!, 1, body, one), 'access-denied'],
    [result(a, a, second, lapsed.fence!, 1, body, one), 'access-denied'],
  ];
  for (const [envelope, code] of attempts) assert.equal(state(pilot.receive(envelope).decision), code);
  assert.equal(leases.get(leaseId)?.result, null);

  assert.equal(state(c.deliver(b, b.worker.step(second))), 'running');
  assert.equal(state(c.deliver(b, b.worker.step(second))), 'succeeded');
  assert.deepEqual(
    leases.list().map((lease) => lease.state),
    ['abandoned', 'succeeded'],
  );

  // A newer coordinator generation fences running work the same way.
  c.report(a);
  const third = c.begin(a, 'next', one);
  assert.ok(leases.advanceGeneration(leases.generation() + 1));
  assert.equal(state(c.deliver(a, a.worker.step(third))), 'not-running');
});

test('a revoked host cannot publish, renew or receive new work', (t) => {
  const c = setup(t);
  const a = c.enroll('A');
  const { pilot, leases, trust } = c.live;
  const leaseId = c.begin(a, 'running', one);
  assert.equal(state(c.deliver(a, a.worker.step(leaseId))), 'running');
  assert.deepEqual(pilot.revoke(a.id, { operator: 'Owner', reason: 'lost laptop' }), {
    ok: true,
    cancelled: [leaseId],
  });
  assert.equal(trust.get(a.id)?.status, 'revoked');
  assert.equal(pilot.offerFor(leaseId), null);
  assert.deepEqual(pilot.revoke(a.id, { operator: 'Owner' }), { ok: false, cancelled: [] });

  const late = pilot.receive(a.worker.step(leaseId));
  assert.deepEqual(late, { decision: { ok: false, code: 'revoked' }, reply: null });
  assert.equal(state(pilot.receive(a.worker.resend(leaseId)).decision), 'revoked');
  const beat = signPilotMessage(a.identity, {
    v: 1,
    coordinatorId: home,
    workerId: a.id,
    leaseId,
    seq: 99,
    type: 'heartbeat',
    fence: leases.get(leaseId)!.fence!,
  });
  assert.equal(state(pilot.receive(beat).decision), 'revoked');
  assert.deepEqual(pilot.offer({ projectId: project, jobId: 'new', workerId: a.id, files: one }), {
    ok: false,
    code: 'access-denied',
  });

  c.restart();
  assert.equal(state(c.live.pilot.receive(a.worker.resend(leaseId)).decision), 'revoked');
  c.time.now += 30_001;
  const lease = c.live.leases.get(leaseId)!;
  assert.deepEqual([lease.state, lease.result, lease.lateReport], ['uncertain', null, null]);
  assert.equal(c.live.leases.usage(a.id).classes.review, 1);
});

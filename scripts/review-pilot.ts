// Offline two-host review pilot. Run with: pnpm exec tsx scripts/review-pilot.ts [--keep]
// Everything happens in this process and a throwaway directory: no socket, no child
// process, no provider. Time is a simulated clock so lease deadlines need no waiting.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeaseBook } from '../packages/worker/src/leases.ts';
import {
  createPairingRequest,
  exportDevicePrivateKey,
  fingerprint,
  generateDeviceIdentity,
  loadDeviceIdentity,
  signCapabilityReport,
  type DeviceIdentity,
  type SignedEnvelope,
} from '../packages/worker/src/pairing.ts';
import {
  createPilotWorker,
  inputDigest,
  openReviewPilot,
  signPilotMessage,
  type PilotDecision,
  type ReviewFile,
} from '../packages/worker/src/review-pilot.ts';
import { openTrustStore } from '../packages/worker/src/trust-store.ts';

const GIB = 1024 ** 3;
const coordinatorId = 'pilot-coordinator';
const project = 'pilot-project';
const keep = process.argv.includes('--keep');
const dir = mkdtempSync(join(tmpdir(), 'hive-review-pilot-'));
const paths = {
  key: join(dir, 'coordinator.pem'),
  trust: join(dir, 'trust.sqlite'),
  leases: join(dir, 'leases.sqlite'),
  pilot: join(dir, 'pilot.sqlite'),
};
const time = { now: Date.now() };
const clock = () => time.now;

const files: ReviewFile[] = [
  {
    path: 'src/cart.ts',
    text: 'export function total(items: number[]) {\n  // TODO: handle discounts\n  console.log(items);\n  return items.reduce((a, b) => a + b, 0);\n}\n',
  },
  { path: 'src/format.ts', text: 'export const money = (cents: number) => (cents / 100).toFixed(2);\n' },
  { path: 'src/rules.ts', text: 'export const run = (source: string) => eval(source);\n' },
];
const oneFile = files.slice(0, 1);

let failures = 0;
function expect(label: string, actual: unknown, wanted: unknown) {
  const pass = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!pass) failures += 1;
  console.log(
    `  ${pass ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(actual)}${pass ? '' : ` (wanted ${JSON.stringify(wanted)})`}`,
  );
}
const show = (decision: PilotDecision) =>
  decision.ok ? `${decision.state}${decision.replayed ? ' (replayed)' : ''}` : decision.code;

// The coordinator: three durable files and one signing key, reopened on every restart.
writeFileSync(paths.key, exportDevicePrivateKey(generateDeviceIdentity()), { mode: 0o600 });
function open() {
  const identity = loadDeviceIdentity(readFileSync(paths.key, 'utf8'));
  const trust = openTrustStore(paths.trust, { coordinatorId });
  const leases = new LeaseBook({ file: paths.leases, clock });
  const pilot = openReviewPilot({ file: paths.pilot, identity, coordinatorId, trust, leases, clock });
  return { trust, leases, pilot };
}
let { trust, leases, pilot } = open();
function restart() {
  pilot.close();
  leases.close();
  trust.close();
  ({ trust, leases, pilot } = open());
}

interface Host {
  name: string;
  identity: DeviceIdentity;
  id: string;
  counter: number;
  worker: ReturnType<typeof createPilotWorker>;
}

function report(host: Host) {
  host.counter += 1;
  const envelope = signCapabilityReport(host.identity, {
    coordinatorId,
    counter: host.counter,
    now: clock(),
    capabilities: {
      os: 'linux',
      arch: 'x64',
      logicalCores: 8,
      memoryBytes: 16 * GIB,
      gpus: [],
      encoders: [],
    },
    activity: {
      agents: 0,
      cpuPercent: 10,
      memoryAvailable: 12 * GIB,
      diskTotal: 500 * GIB,
      diskAvailable: 200 * GIB,
    },
  });
  if (!trust.acceptReport(envelope, clock()).ok) throw new Error(`report from ${host.name} was refused`);
}

function pair(name: string): Host {
  const identity = generateDeviceIdentity();
  const invitation = trust.createInvitation({ now: clock() });
  const request = createPairingRequest(identity, invitation, { name, now: clock() });
  if (!trust.submitPairingRequest(request, clock()).ok) throw new Error('pairing refused');
  if (!trust.approve(identity.deviceId, { operator: 'Owner', now: clock() }).ok)
    throw new Error('approval refused');
  if (!trust.setReviewAccess(identity.deviceId, project, true)) throw new Error('grant refused');
  leases.setWorker(identity.deviceId, { classes: { review: 1 } });
  const host: Host = {
    name,
    identity,
    id: identity.deviceId,
    counter: 0,
    // The host pins the coordinator's public key when it pairs.
    worker: createPilotWorker({ identity, coordinatorId, coordinatorKey: pilot.publicKey }),
  };
  report(host);
  console.log(`  paired ${name}: ${fingerprint(identity.publicKey)}`);
  return host;
}

/** Carries one envelope to the coordinator and its signed receipt back. */
function deliver(host: Host, envelope: SignedEnvelope): PilotDecision {
  const { decision, reply } = pilot.receive(envelope);
  if (reply) host.worker.receive(reply);
  return decision;
}

function begin(host: Host, jobId: string, input: ReviewFile[], attempt = 1): string {
  const offered = pilot.offer({ projectId: project, jobId, workerId: host.id, files: input, attempt });
  if (!offered.ok) throw new Error(`offer of ${jobId} to ${host.name} refused: ${offered.code}`);
  const accepted = host.worker.accept(offered.offer);
  if (!accepted.ok) throw new Error(`${host.name} refused the offer: ${accepted.reason}`);
  expect(`${host.name} claims ${jobId}`, show(deliver(host, accepted.claim)), 'running');
  return offered.leaseId;
}

function forged(host: Host, as: Host, leaseId: string, fence: number, seq: number, jobId = 'job-2') {
  return signPilotMessage(host.identity, {
    v: 1,
    coordinatorId,
    workerId: as.id,
    leaseId,
    seq,
    type: 'result',
    fence,
    outcome: 'succeeded',
    result: { jobId, inputDigest: inputDigest(files), filesReviewed: files.length, findings: [] },
  });
}

try {
  console.log('Pairing two hosts');
  const a = pair('host-a');
  const b = pair('host-b');

  console.log('\n1. One review, delivered exactly once across a coordinator restart');
  {
    const first = pilot.offer({ projectId: project, jobId: 'job-1', workerId: a.id, files });
    const again = pilot.offer({ projectId: project, jobId: 'job-1', workerId: a.id, files });
    if (!first.ok || !again.ok) throw new Error('offer refused');
    expect(
      'repeated offer returns the same lease',
      [again.leaseId === first.leaseId, again.replayed],
      [true, true],
    );
    const other = pilot.offer({ projectId: project, jobId: 'job-1', workerId: b.id, files });
    expect('same job offered to host-b', other.ok ? 'reserved' : other.code, 'request-conflict');
    const accepted = a.worker.accept(first.offer);
    if (!accepted.ok) throw new Error(accepted.reason);
    const { leaseId } = first;
    expect('host-a claims job-1', show(deliver(a, accepted.claim)), 'running');
    expect('the same claim envelope again', show(pilot.receive(accepted.claim).decision), 'replay');
    const repeat = a.worker.accept(first.offer);
    expect('host-a sees the offer again', repeat.ok ? 'accepted' : repeat.reason, 'duplicate');
    expect('heartbeat after the first file', show(deliver(a, a.worker.step(leaseId)!)), 'running');

    const fence = leases.get(leaseId)?.fence;
    restart();
    expect(
      'after restart the ledger still holds the lease',
      [leases.get(leaseId)?.state, leases.get(leaseId)?.fence],
      ['running', fence],
    );
    expect('heartbeat after the second file', show(deliver(a, a.worker.step(leaseId)!)), 'running');
    expect('heartbeat after the third file', show(deliver(a, a.worker.step(leaseId)!)), 'running');

    const result = a.worker.step(leaseId)!;
    // The receipt for the result is lost on the way back.
    expect('result accepted', show(pilot.receive(result).decision), 'succeeded');
    expect(
      'host-a sends it again under a new number',
      show(deliver(a, a.worker.resend(leaseId)!)),
      'succeeded (replayed)',
    );
    expect('the first result envelope again', show(pilot.receive(result).decision), 'replay');
    const status = a.worker.status(leaseId)!;
    const altered = forged(a, a, leaseId, status.fence!, status.seq + 1, 'job-1');
    expect(
      'a different result for the finished lease',
      show(pilot.receive(altered).decision),
      'result-conflict',
    );
    const stored = leases.get(leaseId)?.result as {
      findings: Array<{ path: string; line: number; rule: string }>;
    };
    expect(
      'recorded findings',
      stored.findings.map((f) => `${f.path}:${f.line} ${f.rule}`),
      ['src/cart.ts:2 unfinished', 'src/cart.ts:3 debug-output', 'src/rules.ts:1 dynamic-eval'],
    );
    expect('host-a is finished', a.worker.status(leaseId)?.state, 'done');
  }

  console.log('\n2. Wrong host, forged identity, wrong fence, then cancellation');
  {
    const leaseId = begin(a, 'job-2', files);
    expect('heartbeat', show(deliver(a, a.worker.step(leaseId)!)), 'running');
    const { fence, seq } = a.worker.status(leaseId)!;
    expect(
      "host-b reports for host-a's lease",
      show(pilot.receive(forged(b, b, leaseId, fence!, 1)).decision),
      'access-denied',
    );
    expect(
      'host-b signs as host-a',
      show(pilot.receive(forged(b, a, leaseId, fence!, seq + 1)).decision),
      'bad-signature',
    );
    expect(
      'host-a reports with another fence',
      show(pilot.receive(forged(a, a, leaseId, fence! + 1000, seq + 1)).decision),
      'stale-fence',
    );
    a.worker.resend(leaseId); // The forged message spent a number. Skip it on the honest side.
    expect('lease untouched', [leases.get(leaseId)?.state, leases.get(leaseId)?.result], ['running', null]);

    expect('operator cancels', pilot.cancel(leaseId, 'operator changed their mind')?.cancelRequested, true);
    expect('next heartbeat', show(deliver(a, a.worker.step(leaseId)!)), 'running');
    expect('host-a learned of the cancellation', a.worker.status(leaseId)?.cancelRequested, true);
    expect('host-a confirms it stopped', show(deliver(a, a.worker.step(leaseId)!)), 'cancelled');
    const lease = leases.get(leaseId)!;
    expect('cancelled review published no findings', (lease.result as { findings: unknown[] }).findings, []);
    expect('capacity released', leases.usage(a.id).classes.review ?? 0, 0);
  }

  console.log('\n3. A lapsed lease, then a retry on the other host');
  {
    const leaseId = begin(a, 'job-3', oneFile);
    expect('heartbeat', show(deliver(a, a.worker.step(leaseId)!)), 'running');
    time.now += 30_001;
    console.log('  (30 s pass without a heartbeat)');
    expect("host-a's late result", show(deliver(a, a.worker.step(leaseId)!)), 'not-running');
    const lapsed = leases.get(leaseId)!;
    expect(
      'lease is uncertain, result empty, late report kept as evidence',
      [lapsed.state, lapsed.result, lapsed.lateReport !== null],
      ['uncertain', null, true],
    );
    expect('host-a stopped', a.worker.status(leaseId)?.state, 'stopped');
    report(a);
    report(b);
    const blocked = pilot.offer({
      projectId: project,
      jobId: 'job-3',
      workerId: b.id,
      files: oneFile,
      attempt: 2,
    });
    expect('retry while uncertain', blocked.ok ? 'reserved' : blocked.code, 'job-active');
    leases.abandon(leaseId, 'inspected during the pilot');
    const retry = begin(b, 'job-3', oneFile, 2);
    expect('heartbeat', show(deliver(b, b.worker.step(retry)!)), 'running');
    expect("host-b's result", show(deliver(b, b.worker.step(retry)!)), 'succeeded');
    expect('the retry holds a higher fence', leases.get(retry)!.fence! > lapsed.fence!, true);
    expect(
      'host-a tries its old result again',
      show(pilot.receive(a.worker.resend(leaseId)!).decision),
      'not-running',
    );
    expect('abandoned lease still has no result', leases.get(leaseId)?.result, null);
  }

  console.log('\n4. Revocation while a review is running');
  {
    const leaseId = begin(a, 'job-4', oneFile);
    expect('heartbeat', show(deliver(a, a.worker.step(leaseId)!)), 'running');
    expect('operator revokes host-a', pilot.revoke(a.id, { operator: 'Owner', reason: 'pilot' }), {
      ok: true,
      cancelled: [leaseId],
    });
    const late = pilot.receive(a.worker.step(leaseId)!);
    expect("host-a's result after revocation", [show(late.decision), late.reply], ['revoked', null]);
    const lease = leases.get(leaseId)!;
    expect('nothing recorded', [lease.state, lease.result, lease.lateReport], ['running', null, null]);
    const next = pilot.offer({ projectId: project, jobId: 'job-5', workerId: a.id, files: oneFile });
    expect('new work for host-a', next.ok ? 'reserved' : next.code, 'access-denied');
    time.now += 30_001;
    expect(
      'the silent lease becomes uncertain and keeps its capacity',
      [leases.get(leaseId)?.state, leases.usage(a.id).classes.review],
      ['uncertain', 1],
    );
  }

  console.log('\nLedger on disk after a final restart');
  restart();
  const names = new Map([
    [a.id, a.name],
    [b.id, b.name],
  ]);
  const prefix = JSON.stringify(['hive-review-v1', project]) + ':';
  const ledger = leases.list().map((lease) => ({
    lease: lease.leaseId,
    job: lease.jobId.slice(prefix.length),
    host: names.get(lease.workerId),
    state: lease.state,
    fence: lease.fence,
    reason: lease.reason,
  }));
  console.table(ledger);
  expect(
    'states',
    ledger.map((row) => `${row.job}@${row.host} ${row.state}`),
    [
      'job-1@host-a succeeded',
      'job-2@host-a cancelled',
      'job-3@host-a abandoned',
      'job-3@host-b succeeded',
      'job-4@host-a uncertain',
    ],
  );
} finally {
  pilot.close();
  leases.close();
  trust.close();
  if (keep) console.log(`\nKept ${dir}`);
  else rmSync(dir, { force: true, recursive: true });
}

console.log(failures ? `\n${failures} expectation(s) failed` : '\nAll expectations held');
process.exitCode = failures ? 1 : 0;

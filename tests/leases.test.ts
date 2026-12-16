import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { LeaseBook, type Lease, type LeaseRequest, type LeaseResult } from '../packages/worker/src/leases.ts';

const GIB = 1024 ** 3;

/** A ledger on a fake clock with one synthetic worker. Nothing here runs or connects. */
function setup(classes: Record<string, number> = { review: 2 }, file?: string) {
  const time = { now: 1_000_000 };
  const book = new LeaseBook({ file, clock: () => time.now, claimTtlMs: 10_000, heartbeatTtlMs: 5_000 });
  book.setWorker('w1', { classes });
  return { book, time };
}

function req(n: number | string, extra: Partial<LeaseRequest> = {}): LeaseRequest {
  return { requestId: `r${n}`, jobId: `j${n}`, workerId: 'w1', jobClass: 'review', generation: 1, ...extra };
}

function ok(result: LeaseResult): Lease {
  assert.ok(result.ok, result.ok ? '' : `${result.code}: ${result.detail}`);
  return result.lease;
}

function code(result: LeaseResult): string {
  assert.equal(result.ok, false);
  return result.ok ? '' : result.code;
}

function withFile(run: (file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'hive-leases-'));
  try {
    run(join(dir, 'leases.sqlite'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('request', () => {
  test('a repeated request returns the first receipt and charges capacity once', () => {
    const { book } = setup();
    const first = book.request(req(1, { memoryBytes: GIB }));
    const again = book.request(req(1, { memoryBytes: GIB }));
    assert.equal(ok(first).state, 'reserved');
    assert.ok(again.ok && again.replayed);
    assert.equal(ok(again).leaseId, ok(first).leaseId);
    assert.deepEqual(book.usage('w1'), { classes: { review: 1 }, memoryBytes: GIB, diskBytes: 0 });
    assert.equal(code(book.request(req(1, { memoryBytes: 2 * GIB }))), 'request-conflict');
  });

  test('a second request for a live job is refused, whatever its request id', () => {
    const { book } = setup();
    const lease = ok(book.request(req(1)));
    const second = book.request(req(2, { jobId: 'j1' }));
    assert.equal(code(second), 'job-active');
    assert.equal(!second.ok && second.lease?.leaseId, lease.leaseId);
    assert.equal(book.usage('w1').classes.review, 1);
  });

  test('class limits and byte budgets bound reservations', () => {
    const { book } = setup({ review: 2 });
    book.setWorker('w1', { classes: { review: 2 }, memoryBytes: 3 * GIB });
    ok(book.request(req(1, { memoryBytes: 2 * GIB })));
    assert.equal(code(book.request(req(2, { memoryBytes: 2 * GIB }))), 'capacity');
    ok(book.request(req(2, { memoryBytes: GIB })));
    assert.equal(code(book.request(req(3))), 'capacity');
    assert.equal(code(book.request(req(4, { jobClass: 'render' }))), 'capacity');
  });

  test('unknown and revoked workers get no new work, existing leases are kept', () => {
    const { book } = setup();
    assert.equal(code(book.request(req(1, { workerId: 'nobody' }))), 'unknown-worker');
    const lease = ok(book.request(req(1)));
    book.setWorker('w1', { classes: { review: 2 }, accepting: false });
    assert.equal(code(book.request(req(2))), 'worker-not-accepting');
    assert.equal(ok(book.claim(lease.leaseId, 'w1', 'c1')).state, 'running');
  });

  test('a host sample adds unstarted reservations to the demand, not running ones', () => {
    const { book, time } = setup({ review: 3 });
    // 12 GiB available of 16: 1.6 GiB protected headroom leaves room for one 6 GiB job.
    const sample = () => syntheticSample({ sampledAt: time.now });
    const first = ok(book.request(req(1, { memoryBytes: 6 * GIB, sample: sample() })));
    const blocked = book.request(req(2, { memoryBytes: 6 * GIB, sample: sample() }));
    assert.equal(code(blocked), 'host-pressure');
    assert.match(!blocked.ok ? blocked.detail : '', /memory pressure/);
    // Once the first job runs, its use is whatever the sample measures.
    ok(book.claim(first.leaseId, 'w1', 'c1'));
    ok(book.request(req(2, { memoryBytes: 6 * GIB, sample: sample() })));
    const stale = syntheticSample({ sampledAt: time.now - 60_000 });
    assert.equal(code(book.request(req(3, { sample: stale }))), 'host-pressure');
  });
});

describe('simultaneous work', () => {
  test('two ledgers on one file admit exactly one job into a single slot', () => {
    withFile((file) => {
      const a = setup({ review: 1 }, file);
      const b = new LeaseBook({ file, clock: () => a.time.now });
      const books = [a.book, b];
      const results = Array.from({ length: 8 }, (_, i) => books[i % 2].request(req(i)));
      assert.equal(results.filter((r) => r.ok).length, 1);
      assert.ok(results.filter((r) => !r.ok).every((r) => !r.ok && r.code === 'capacity'));
      assert.equal(b.usage('w1').classes.review, 1);
      // The same request through the other handle replays the same lease.
      const winner = results.findIndex((r) => r.ok);
      const replay = books[(winner + 1) % 2].request(req(winner));
      assert.ok(replay.ok && replay.replayed);
      assert.equal(b.list().length, 1);
      a.book.close();
      b.close();
    });
  });

  test('only one claimant gets a fence, and its retry gets the same one', () => {
    withFile((file) => {
      const a = setup({ review: 1 }, file);
      const b = new LeaseBook({ file, clock: () => a.time.now });
      const lease = ok(a.book.request(req(1)));
      const won = ok(a.book.claim(lease.leaseId, 'w1', 'claim-a'));
      assert.equal(code(b.claim(lease.leaseId, 'w1', 'claim-b')), 'already-claimed');
      assert.equal(code(b.claim(lease.leaseId, 'w2', 'claim-a')), 'wrong-worker');
      const retry = b.claim(lease.leaseId, 'w1', 'claim-a');
      assert.ok(retry.ok && retry.replayed);
      assert.equal(ok(retry).fence, won.fence);
      a.book.close();
      b.close();
    });
  });
});

describe('heartbeat and expiry', () => {
  test('an unclaimed reservation expires and frees its capacity', () => {
    const { book, time } = setup({ review: 1 });
    const lease = ok(book.request(req(1)));
    time.now += 9_999;
    assert.equal(book.get(lease.leaseId)?.state, 'reserved');
    time.now += 1;
    assert.deepEqual(
      book.sweep().map((l) => [l.leaseId, l.state]),
      [[lease.leaseId, 'expired']],
    );
    assert.equal(code(book.claim(lease.leaseId, 'w1', 'c1')), 'not-claimable');
    // Nothing ran, so the job may be requested again without ceremony.
    ok(book.request(req('1b', { jobId: 'j1', retryOf: lease.leaseId })));
  });

  test('heartbeats keep a lease alive past its original deadline', () => {
    const { book, time } = setup();
    const lease = ok(book.claim(ok(book.request(req(1))).leaseId, 'w1', 'c1'));
    for (let i = 0; i < 5; i += 1) {
      time.now += 4_000;
      assert.equal(ok(book.heartbeat(lease.leaseId, lease.fence!)).expiresAt, time.now + 5_000);
    }
    assert.equal(
      ok(book.complete(lease.leaseId, lease.fence!, 'succeeded', { files: 3 })).state,
      'succeeded',
    );
    assert.deepEqual(book.usage('w1').classes, {});
  });

  test('a silent running lease becomes uncertain: fenced, still charged, never rerun unasked', () => {
    const { book, time } = setup({ review: 1 });
    const lease = ok(book.claim(ok(book.request(req(1))).leaseId, 'w1', 'c1'));
    time.now += 5_000;
    assert.equal(book.get(lease.leaseId)?.state, 'uncertain');

    // The stale worker can neither revive the lease nor publish its result.
    assert.equal(code(book.heartbeat(lease.leaseId, lease.fence!)), 'not-running');
    const late = book.complete(lease.leaseId, lease.fence!, 'succeeded', { files: 3 });
    assert.equal(code(late), 'not-running');
    const kept = book.get(lease.leaseId)!;
    assert.equal(kept.state, 'uncertain');
    assert.equal(kept.result, null);
    assert.deepEqual(kept.lateReport, { outcome: 'succeeded', result: { files: 3 }, at: time.now });

    // The work may still be running there: capacity stays charged and the job stays blocked.
    assert.equal(book.usage('w1').classes.review, 1);
    assert.equal(code(book.request(req(2))), 'capacity');
    assert.equal(code(book.request(req('1b', { jobId: 'j1', retryOf: lease.leaseId }))), 'job-active');
    time.now += 3_600_000;
    assert.equal(book.sweep().length, 0);
    assert.equal(book.get(lease.leaseId)?.state, 'uncertain');

    // Only an explicit decision releases it; the new attempt is linked and separately fenced.
    assert.equal(ok(book.abandon(lease.leaseId, 'worker confirmed gone')).state, 'abandoned');
    const next = ok(book.request(req('1b', { jobId: 'j1', retryOf: lease.leaseId })));
    assert.equal(next.retryOf, lease.leaseId);
    const claimed = ok(book.claim(next.leaseId, 'w1', 'c2'));
    assert.ok(claimed.fence! > lease.fence!);
    assert.equal(code(book.complete(next.leaseId, lease.fence!, 'succeeded')), 'stale-fence');
    assert.equal(code(book.abandon(next.leaseId, 'no')), 'not-uncertain');
  });
});

describe('completion and cancellation', () => {
  test('a result needs the current fence, and a repeated result is a replay', () => {
    const { book } = setup();
    const lease = ok(book.claim(ok(book.request(req(1))).leaseId, 'w1', 'c1'));
    assert.equal(code(book.complete(lease.leaseId, lease.fence! + 1, 'succeeded')), 'stale-fence');
    assert.equal(code(book.complete('lease-404', 1, 'succeeded')), 'unknown-lease');
    const done = book.complete(lease.leaseId, lease.fence!, 'failed', 'exit 2');
    assert.ok(done.ok && !done.replayed);
    const again = book.complete(lease.leaseId, lease.fence!, 'failed', 'exit 2');
    assert.ok(again.ok && again.replayed);
    assert.equal(ok(again).result, 'exit 2');
    assert.equal(code(book.complete(lease.leaseId, lease.fence!, 'succeeded')), 'not-running');
    assert.equal(code(book.heartbeat(lease.leaseId, lease.fence!)), 'not-running');
  });

  test('cancelling unstarted work is immediate and idempotent', () => {
    const { book } = setup({ review: 1 });
    const lease = ok(book.request(req(1)));
    assert.equal(ok(book.cancel(lease.leaseId)).state, 'cancelled');
    const again = book.cancel(lease.leaseId);
    assert.ok(again.ok && again.replayed);
    assert.equal(code(book.claim(lease.leaseId, 'w1', 'c1')), 'not-claimable');
    ok(book.request(req(2)));
  });

  test('cancelling running work waits for the worker to confirm', () => {
    const { book, time } = setup({ review: 1 });
    const lease = ok(book.claim(ok(book.request(req(1))).leaseId, 'w1', 'c1'));
    assert.equal(ok(book.cancel(lease.leaseId)).state, 'running');
    assert.equal(code(book.request(req(2))), 'capacity');
    time.now += 1_000;
    assert.equal(ok(book.heartbeat(lease.leaseId, lease.fence!)).cancelRequested, true);
    assert.equal(ok(book.complete(lease.leaseId, lease.fence!, 'cancelled')).state, 'cancelled');
    ok(book.request(req(2)));
  });

  test('a cancelled worker that goes silent is uncertain, not assumed stopped', () => {
    const { book, time } = setup();
    const lease = ok(book.claim(ok(book.request(req(1))).leaseId, 'w1', 'c1'));
    ok(book.cancel(lease.leaseId));
    time.now += 5_000;
    const after = book.get(lease.leaseId)!;
    assert.equal(after.state, 'uncertain');
    assert.equal(after.cancelRequested, true);
  });
});

describe('coordinator generation', () => {
  test('a newer generation fences older leases and refuses older requests', () => {
    const { book } = setup({ review: 3 });
    const waiting = ok(book.request(req(1)));
    const running = ok(book.claim(ok(book.request(req(2))).leaseId, 'w1', 'c1'));
    assert.equal(code(book.request(req(3, { generation: 2 }))), 'stale-generation');

    assert.equal(book.advanceGeneration(2), true);
    assert.equal(book.advanceGeneration(1), false);
    assert.equal(book.generation(), 2);
    assert.equal(book.get(waiting.leaseId)?.state, 'cancelled');
    assert.equal(book.get(running.leaseId)?.state, 'uncertain');
    assert.equal(code(book.complete(running.leaseId, running.fence!, 'succeeded')), 'not-running');
    assert.equal(code(book.request(req(3))), 'stale-generation');
    assert.equal(ok(book.request(req(3, { generation: 2 }))).generation, 2);
  });
});

describe('durability', () => {
  test('leases, fences and receipts survive a restart', () => {
    withFile((file) => {
      const first = setup({ review: 1 }, file);
      const lease = ok(first.book.claim(ok(first.book.request(req(1))).leaseId, 'w1', 'c1'));
      first.book.close();

      const time = { now: first.time.now + 1_000 };
      const book = new LeaseBook({ file, clock: () => time.now, heartbeatTtlMs: 5_000 });
      const replay = book.request(req(1));
      assert.ok(replay.ok && replay.replayed);
      assert.equal(ok(replay).fence, lease.fence);
      assert.equal(code(book.request(req(2))), 'capacity');
      ok(book.heartbeat(lease.leaseId, lease.fence!));
      // A restart that outlasts the deadline leaves the outcome unknown, not rerun.
      time.now += 5_000;
      assert.equal(book.get(lease.leaseId)?.state, 'uncertain');
      book.close();
    });
  });
});

test('only configured classes reserve capacity and a lapsed claim cannot be revived', () => {
  const { book, time } = setup();
  try {
    for (const jobClass of ['constructor', '__proto__', 'toString', 'unlisted']) {
      assert.equal(code(book.request(req(jobClass, { jobClass }))), 'capacity');
    }
    const lease = ok(book.claim(ok(book.request(req(1))).leaseId, 'w1', 'c1'));
    assert.throws(
      () => book.complete(lease.leaseId, lease.fence!, 'reserved' as 'failed'),
      /Invalid lease outcome/,
    );
    time.now += 5000;
    assert.equal(code(book.claim(lease.leaseId, 'w1', 'c1')), 'not-claimable');
    assert.equal(book.get(lease.leaseId)?.state, 'uncertain');
  } finally {
    book.close();
  }
});

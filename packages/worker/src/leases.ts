// Worker leases and capacity reservations for read-only remote jobs (M4).
// A durable ledger only: it launches nothing, opens no socket and signals no process.
// Every decision is one SQLite transaction, so two callers (or two processes sharing
// the file) can never both reserve the same capacity or claim the same lease.

import { DatabaseSync } from 'node:sqlite';
import { admission, type AdmissionPolicy } from './admission.ts';
import type { HostSample } from './host.ts';

export type LeaseState =
  /** Capacity reserved, work not started. Safe to drop: nothing has run. */
  | 'reserved'
  /** Claimed by the worker under a fence token and kept alive by heartbeats. */
  | 'running'
  /** Lease lapsed or was superseded while running. Outcome unknown; needs inspection. */
  | 'uncertain'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  /** Never claimed before the claim deadline. */
  | 'expired'
  /** An uncertain lease a person or policy explicitly gave up on. */
  | 'abandoned';

/** States that hold capacity and block another lease for the same job. */
const CHARGED = `('reserved','running','uncertain')`;

export interface WorkerCapacity {
  /** Concurrent leases allowed per job class. A class not listed admits nothing. */
  classes: Record<string, number>;
  /** Budget for the summed declared demand of charged leases. null means unbounded. */
  memoryBytes?: number | null;
  diskBytes?: number | null;
  /** false stops new reservations (revoked or draining). Existing leases are untouched. */
  accepting?: boolean;
}

export interface Lease {
  leaseId: string;
  requestId: string;
  jobId: string;
  workerId: string;
  jobClass: string;
  memoryBytes: number;
  diskBytes: number;
  /** Coordinator generation the lease was issued under. */
  generation: number;
  state: LeaseState;
  /** Fence token issued at claim. Strictly increasing across the ledger. */
  fence: number | null;
  claimId: string | null;
  createdAt: number;
  /** Claim deadline while reserved, heartbeat deadline while running. */
  expiresAt: number;
  cancelRequested: boolean;
  finishedAt: number | null;
  /** Why the lease left the normal path (expiry, supersession, cancellation, abandonment). */
  reason: string | null;
  result: unknown;
  /** A report that arrived after fencing. Kept as evidence only; never changes the state. */
  lateReport: unknown;
  /** The earlier lease this attempt explicitly retries. */
  retryOf: string | null;
}

export type RejectCode =
  | 'request-conflict'
  | 'stale-generation'
  | 'unknown-worker'
  | 'worker-not-accepting'
  | 'job-active'
  | 'retry-not-allowed'
  | 'capacity'
  | 'host-pressure'
  | 'unknown-lease'
  | 'wrong-worker'
  | 'already-claimed'
  | 'not-claimable'
  | 'stale-fence'
  | 'not-running'
  | 'not-uncertain';

export type LeaseResult =
  | { ok: true; lease: Lease; /** true when this repeats an already recorded decision. */ replayed: boolean }
  | { ok: false; code: RejectCode; detail: string; lease?: Lease };

export interface LeaseRequest {
  /** Idempotency key. A repeat returns the first receipt and charges nothing. */
  requestId: string;
  jobId: string;
  workerId: string;
  jobClass: string;
  /** Must equal the ledger's current coordinator generation. */
  generation: number;
  memoryBytes?: number;
  diskBytes?: number;
  /** Links a new attempt to a finished one. Never implied. */
  retryOf?: string;
  /** Optional measured host state, judged with `admission` on top of the ledger budgets. */
  sample?: HostSample;
  policy?: Partial<AdmissionPolicy>;
}

export interface LeaseBookOptions {
  /** Database file, or ':memory:' (the default) for a throwaway ledger. */
  file?: string;
  clock?: () => number;
  /** How long a reservation waits for its claim. */
  claimTtlMs?: number;
  /** How long a running lease survives without a heartbeat. */
  heartbeatTtlMs?: number;
}

type Row = Record<string, unknown>;

function parse(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : null;
}

function toLease(r: Row): Lease {
  return {
    leaseId: r.id as string,
    requestId: r.request_id as string,
    jobId: r.job_id as string,
    workerId: r.worker_id as string,
    jobClass: r.job_class as string,
    memoryBytes: Number(r.memory_bytes),
    diskBytes: Number(r.disk_bytes),
    generation: Number(r.generation),
    state: r.state as LeaseState,
    fence: r.fence === null ? null : Number(r.fence),
    claimId: (r.claim_id as string | null) ?? null,
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
    cancelRequested: Number(r.cancel_requested) === 1,
    finishedAt: r.finished_at === null ? null : Number(r.finished_at),
    reason: (r.reason as string | null) ?? null,
    result: parse(r.result),
    lateReport: parse(r.late_report),
    retryOf: (r.retry_of as string | null) ?? null,
  };
}

function text(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.length === 0)
    throw new TypeError(`${name} must be a non-empty string`);
  return value;
}

function amount(name: string, value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
  return value as number;
}

function reject(code: RejectCode, detail: string, lease?: Lease): LeaseResult {
  return lease ? { ok: false, code, detail, lease } : { ok: false, code, detail };
}

export class LeaseBook {
  private readonly db: DatabaseSync;
  private readonly clock: () => number;
  private readonly claimTtlMs: number;
  private readonly heartbeatTtlMs: number;

  constructor(options: LeaseBookOptions = {}) {
    this.clock = options.clock ?? Date.now;
    this.claimTtlMs = options.claimTtlMs ?? 30_000;
    this.heartbeatTtlMs = options.heartbeatTtlMs ?? 30_000;
    if (
      !Number.isSafeInteger(this.claimTtlMs) ||
      this.claimTtlMs < 1 ||
      !Number.isSafeInteger(this.heartbeatTtlMs) ||
      this.heartbeatTtlMs < 1
    )
      throw new TypeError('Lease deadlines must be positive integer milliseconds');
    this.db = new DatabaseSync(options.file ?? ':memory:');
    this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    this.tx(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS lease_meta(key TEXT PRIMARY KEY, value INTEGER NOT NULL);
        INSERT OR IGNORE INTO lease_meta VALUES('generation',1),('fence',0),('seq',0);
        CREATE TABLE IF NOT EXISTS lease_workers(
          id TEXT PRIMARY KEY, accepting INTEGER NOT NULL, classes TEXT NOT NULL,
          memory_bytes INTEGER, disk_bytes INTEGER);
        CREATE TABLE IF NOT EXISTS leases(
          id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
          job_id TEXT NOT NULL, worker_id TEXT NOT NULL, job_class TEXT NOT NULL,
          memory_bytes INTEGER NOT NULL, disk_bytes INTEGER NOT NULL, generation INTEGER NOT NULL,
          state TEXT NOT NULL, fence INTEGER, claim_id TEXT,
          created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
          cancel_requested INTEGER NOT NULL DEFAULT 0, finished_at INTEGER,
          reason TEXT, result TEXT, late_report TEXT, retry_of TEXT);
        -- The database itself refuses a second live lease for one job.
        CREATE UNIQUE INDEX IF NOT EXISTS leases_one_live_per_job ON leases(job_id)
          WHERE state IN ${CHARGED};
        CREATE INDEX IF NOT EXISTS leases_expiry ON leases(expires_at)
          WHERE state IN ('reserved','running');
        CREATE INDEX IF NOT EXISTS leases_by_worker ON leases(worker_id, state);`);
    });
  }

  close(): void {
    this.db.close();
  }

  // ------------------------------------------------------------------ workers

  /** Registers or replaces a worker's capacity. Lowering it never evicts existing leases. */
  setWorker(workerId: string, capacity: WorkerCapacity): void {
    text('workerId', workerId);
    for (const [name, limit] of Object.entries(capacity.classes)) amount(`classes.${name}`, limit);
    const memory = capacity.memoryBytes == null ? null : amount('memoryBytes', capacity.memoryBytes);
    const disk = capacity.diskBytes == null ? null : amount('diskBytes', capacity.diskBytes);
    this.tx(() => {
      this.db
        .prepare('INSERT OR REPLACE INTO lease_workers VALUES(?,?,?,?,?)')
        .run(workerId, capacity.accepting === false ? 0 : 1, JSON.stringify(capacity.classes), memory, disk);
    });
  }

  /** What charged leases currently hold on a worker. */
  usage(workerId: string): { classes: Record<string, number>; memoryBytes: number; diskBytes: number } {
    return this.tx((now) => {
      this.expire(now);
      return this.charged(workerId);
    });
  }

  // --------------------------------------------------------------- generation

  generation(): number {
    return this.meta('generation');
  }

  /**
   * Moves to a newer coordinator generation. Older reservations that never started are
   * cancelled; older running leases become uncertain and their results are fenced.
   * Returns false, changing nothing, when `generation` is older than the current one.
   */
  advanceGeneration(generation: number): boolean {
    amount('generation', generation);
    return this.tx((now) => {
      const current = this.meta('generation');
      if (generation < current) return false;
      if (generation === current) return true;
      this.expire(now);
      this.db.prepare(`UPDATE lease_meta SET value=? WHERE key='generation'`).run(generation);
      const reason = `superseded by coordinator generation ${generation}`;
      this.db
        .prepare(
          `UPDATE leases SET state='cancelled', finished_at=?, reason=? WHERE state='reserved' AND generation<?`,
        )
        .run(now, reason, generation);
      this.db
        .prepare(`UPDATE leases SET state='uncertain', reason=? WHERE state='running' AND generation<?`)
        .run(reason, generation);
      return true;
    });
  }

  // ------------------------------------------------------------------ request

  /** Reserves capacity for a job on a worker. Rejections are not recorded and may be retried. */
  request(input: LeaseRequest): LeaseResult {
    const memory = amount('memoryBytes', input.memoryBytes ?? 0);
    const disk = amount('diskBytes', input.diskBytes ?? 0);
    const fingerprint = JSON.stringify([
      text('jobId', input.jobId),
      text('workerId', input.workerId),
      text('jobClass', input.jobClass),
      amount('generation', input.generation),
      memory,
      disk,
      input.retryOf ?? null,
    ]);
    text('requestId', input.requestId);

    return this.tx((now) => {
      this.expire(now);

      const prior = this.db.prepare('SELECT * FROM leases WHERE request_id=?').get(input.requestId) as
        Row | undefined;
      if (prior) {
        const lease = toLease(prior);
        return prior.fingerprint === fingerprint
          ? { ok: true, lease, replayed: true }
          : reject(
              'request-conflict',
              `request ${input.requestId} was already used with different parameters`,
              lease,
            );
      }

      const current = this.meta('generation');
      if (input.generation !== current) {
        return reject('stale-generation', `request generation ${input.generation}, ledger is at ${current}`);
      }

      const worker = this.db.prepare('SELECT * FROM lease_workers WHERE id=?').get(input.workerId) as
        Row | undefined;
      if (!worker) return reject('unknown-worker', `worker ${input.workerId} is not registered`);
      if (Number(worker.accepting) !== 1) {
        return reject('worker-not-accepting', `worker ${input.workerId} is not accepting new work`);
      }

      const live = this.db
        .prepare(`SELECT * FROM leases WHERE job_id=? AND state IN ${CHARGED}`)
        .get(input.jobId) as Row | undefined;
      if (live) {
        const lease = toLease(live);
        return reject(
          'job-active',
          lease.state === 'uncertain'
            ? `job ${input.jobId} has an uncertain lease ${lease.leaseId}: inspect and abandon it before another attempt`
            : `job ${input.jobId} already holds lease ${lease.leaseId} (${lease.state})`,
          lease,
        );
      }

      if (input.retryOf !== undefined) {
        const earlier = this.row(input.retryOf);
        if (!earlier || earlier.job_id !== input.jobId) {
          return reject(
            'retry-not-allowed',
            `lease ${input.retryOf} is not an earlier attempt of job ${input.jobId}`,
          );
        }
      }

      const classes = JSON.parse(worker.classes as string) as Record<string, number>;
      const limit = Object.hasOwn(classes, input.jobClass) ? classes[input.jobClass] : 0;
      const used = this.charged(input.workerId);
      const active = Object.hasOwn(used.classes, input.jobClass) ? used.classes[input.jobClass] : 0;
      if (active >= limit) {
        return reject(
          'capacity',
          `job limit reached for ${input.jobClass}: ${active} of ${limit} reserved or running`,
        );
      }
      const memoryBudget = worker.memory_bytes === null ? null : Number(worker.memory_bytes);
      if (memoryBudget !== null && used.memoryBytes + memory > memoryBudget) {
        return reject(
          'capacity',
          `memory budget: ${used.memoryBytes} reserved plus ${memory} exceeds ${memoryBudget} bytes`,
        );
      }
      const diskBudget = worker.disk_bytes === null ? null : Number(worker.disk_bytes);
      if (diskBudget !== null && used.diskBytes + disk > diskBudget) {
        return reject(
          'capacity',
          `disk budget: ${used.diskBytes} reserved plus ${disk} exceeds ${diskBudget} bytes`,
        );
      }

      if (input.sample) {
        // Running work already shows in the sample; only reservations that have not
        // started are added on top, so running usage is not counted twice.
        const pending = this.db
          .prepare(
            `SELECT coalesce(sum(memory_bytes),0) AS m, coalesce(sum(disk_bytes),0) AS d
             FROM leases WHERE worker_id=? AND state='reserved'`,
          )
          .get(input.workerId) as Row;
        const pressure = admission(
          input.sample,
          active,
          limit,
          {
            ...input.policy,
            reserveMemoryBytes: (input.policy?.reserveMemoryBytes ?? 0) + Number(pending.m) + memory,
            reserveDiskBytes: (input.policy?.reserveDiskBytes ?? 0) + Number(pending.d) + disk,
          },
          now,
        );
        if (pressure !== null) return reject('host-pressure', pressure);
      }

      const leaseId = `lease-${this.bump('seq')}`;
      this.db
        .prepare(
          `INSERT INTO leases(id,request_id,fingerprint,job_id,worker_id,job_class,memory_bytes,disk_bytes,
             generation,state,created_at,expires_at,retry_of)
           VALUES(?,?,?,?,?,?,?,?,?,'reserved',?,?,?)`,
        )
        .run(
          leaseId,
          input.requestId,
          fingerprint,
          input.jobId,
          input.workerId,
          input.jobClass,
          memory,
          disk,
          input.generation,
          now,
          now + this.claimTtlMs,
          input.retryOf ?? null,
        );
      return { ok: true, lease: this.must(leaseId), replayed: false };
    });
  }

  // -------------------------------------------------------------------- claim

  /**
   * The worker takes a reserved lease and receives its fence token. `claimId` makes a
   * repeated claim return the same token; a different claimant is refused.
   */
  claim(leaseId: string, workerId: string, claimId: string): LeaseResult {
    text('claimId', claimId);
    return this.tx((now) => {
      this.expire(now);
      const lease = this.find(leaseId);
      if (!lease) return reject('unknown-lease', `lease ${leaseId} does not exist`);
      if (lease.workerId !== workerId) {
        return reject('wrong-worker', `lease ${leaseId} belongs to ${lease.workerId}, not ${workerId}`);
      }
      if (lease.state === 'running' && lease.claimId === claimId && lease.fence !== null)
        return { ok: true, lease, replayed: true };
      if (lease.state === 'running')
        return reject('already-claimed', `lease ${leaseId} is already claimed`, lease);
      if (lease.state !== 'reserved') {
        return reject(
          'not-claimable',
          `lease ${leaseId} is ${lease.state}${lease.reason ? `: ${lease.reason}` : ''}`,
          lease,
        );
      }
      this.db
        .prepare(`UPDATE leases SET state='running', fence=?, claim_id=?, expires_at=? WHERE id=?`)
        .run(this.bump('fence'), claimId, now + this.heartbeatTtlMs, leaseId);
      return { ok: true, lease: this.must(leaseId), replayed: false };
    });
  }

  // ---------------------------------------------------------------- heartbeat

  /** Extends a running lease. Check `lease.cancelRequested` on the reply and stop if set. */
  heartbeat(leaseId: string, fence: number): LeaseResult {
    return this.tx((now) => {
      this.expire(now);
      const lease = this.find(leaseId);
      const refused = this.fenced(leaseId, lease, fence);
      if (refused) return refused;
      this.db.prepare('UPDATE leases SET expires_at=? WHERE id=?').run(now + this.heartbeatTtlMs, leaseId);
      return { ok: true, lease: this.must(leaseId), replayed: false };
    });
  }

  // ----------------------------------------------------------------- complete

  /**
   * Records the worker's confirmed outcome and releases the capacity. Accepted only from
   * the current fence holder of a running lease. A report for a lease that already lapsed
   * is refused and kept as `lateReport` for inspection.
   */
  complete(
    leaseId: string,
    fence: number,
    outcome: 'succeeded' | 'failed' | 'cancelled',
    result: unknown = null,
  ): LeaseResult {
    if (!['succeeded', 'failed', 'cancelled'].includes(outcome)) throw new TypeError('Invalid lease outcome');
    return this.tx((now) => {
      this.expire(now);
      const lease = this.find(leaseId);
      if (lease && lease.fence === fence && lease.state === outcome)
        return { ok: true, lease, replayed: true };
      const refused = this.fenced(leaseId, lease, fence);
      if (refused) {
        if (lease && lease.fence === fence && lease.state === 'uncertain' && lease.lateReport === null) {
          this.db
            .prepare('UPDATE leases SET late_report=? WHERE id=?')
            .run(JSON.stringify({ outcome, result, at: now }), leaseId);
          return { ...refused, lease: this.must(leaseId) };
        }
        return refused;
      }
      this.db
        .prepare('UPDATE leases SET state=?, finished_at=?, result=? WHERE id=?')
        .run(outcome, now, JSON.stringify(result ?? null), leaseId);
      return { ok: true, lease: this.must(leaseId), replayed: false };
    });
  }

  // ------------------------------------------------------------------- cancel

  /**
   * Cancels a lease. Unstarted work is cancelled at once. Running work is only flagged:
   * the worker sees it on its next heartbeat and confirms with `complete(..., 'cancelled')`.
   * Capacity stays charged until that confirmation. Repeats are harmless.
   */
  cancel(leaseId: string, reason = 'cancelled by request'): LeaseResult {
    return this.tx((now) => {
      this.expire(now);
      const lease = this.find(leaseId);
      if (!lease) return reject('unknown-lease', `lease ${leaseId} does not exist`);
      if (lease.state === 'reserved') {
        this.db
          .prepare(
            `UPDATE leases SET state='cancelled', cancel_requested=1, finished_at=?, reason=? WHERE id=?`,
          )
          .run(now, reason, leaseId);
      } else if ((lease.state === 'running' || lease.state === 'uncertain') && !lease.cancelRequested) {
        this.db.prepare('UPDATE leases SET cancel_requested=1 WHERE id=?').run(leaseId);
      } else {
        return { ok: true, lease, replayed: true };
      }
      return { ok: true, lease: this.must(leaseId), replayed: false };
    });
  }

  // ------------------------------------------------------------------ abandon

  /**
   * Explicitly gives up on an uncertain lease after inspection, releasing its capacity.
   * This is the only way an uncertain job becomes eligible for another attempt.
   * A coordinator that has stopped accepting results on cancellation may also
   * abandon its own flagged lease before the heartbeat deadline.
   */
  abandon(leaseId: string, reason: string, afterCancellation?: { generation: number }): LeaseResult {
    text('reason', reason);
    return this.tx((now) => {
      if (afterCancellation && afterCancellation.generation !== this.meta('generation'))
        return reject('stale-generation', 'Coordinator changed');
      this.expire(now);
      const lease = this.find(leaseId);
      if (!lease) return reject('unknown-lease', `lease ${leaseId} does not exist`);
      if (lease.state === 'abandoned') return { ok: true, lease, replayed: true };
      const interrupted =
        lease.state === 'running' &&
        lease.cancelRequested &&
        lease.generation === afterCancellation?.generation;
      if (lease.state !== 'uncertain' && !interrupted)
        return reject('not-uncertain', `lease ${leaseId} is ${lease.state}`, lease);
      this.db
        .prepare(`UPDATE leases SET state='abandoned', finished_at=?, reason=? WHERE id=?`)
        .run(now, `${lease.reason ?? 'uncertain'}; abandoned: ${reason}`, leaseId);
      return { ok: true, lease: this.must(leaseId), replayed: false };
    });
  }

  // ------------------------------------------------------------------ reading

  /** Applies due expiries and returns the leases that changed. Every other call does this too. */
  sweep(): Lease[] {
    return this.tx((now) => this.expire(now).map((id) => this.must(id)));
  }

  get(leaseId: string): Lease | null {
    return this.tx((now) => {
      this.expire(now);
      return this.find(leaseId);
    });
  }

  list(filter: { workerId?: string; state?: LeaseState; requestId?: string; charged?: true } = {}): Lease[] {
    return this.tx((now) => {
      this.expire(now);
      const where: string[] = [];
      const args: string[] = [];
      if (filter.workerId !== undefined) (where.push('worker_id=?'), args.push(filter.workerId));
      if (filter.state !== undefined) (where.push('state=?'), args.push(filter.state));
      if (filter.requestId !== undefined) (where.push('request_id=?'), args.push(filter.requestId));
      if (filter.charged) where.push(`state IN ${CHARGED}`);
      const rows = this.db
        .prepare(
          `SELECT * FROM leases ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at, rowid`,
        )
        .all(...args) as Row[];
      return rows.map(toLease);
    });
  }

  // ---------------------------------------------------------------- internals

  private tx<T>(body: (now: number) => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = body(this.clock());
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Unclaimed reservations expire (nothing ran). Silent running leases become uncertain. */
  private expire(now: number): string[] {
    const due = this.db
      .prepare(`SELECT id, state FROM leases WHERE state IN ('reserved','running') AND expires_at<=?`)
      .all(now) as Row[];
    for (const row of due) {
      if (row.state === 'reserved') {
        this.db
          .prepare(
            `UPDATE leases SET state='expired', finished_at=?, reason='not claimed before the deadline' WHERE id=?`,
          )
          .run(now, row.id as string);
      } else {
        this.db
          .prepare(`UPDATE leases SET state='uncertain', reason='heartbeat deadline passed' WHERE id=?`)
          .run(row.id as string);
      }
    }
    return due.map((row) => row.id as string);
  }

  /** The reason a worker call with `fence` must be refused, or null when it holds the lease. */
  private fenced(leaseId: string, lease: Lease | null, fence: number): LeaseResult | null {
    if (!lease) return reject('unknown-lease', `lease ${leaseId} does not exist`);
    if (lease.fence !== fence) {
      return reject('stale-fence', `fence ${fence} does not hold lease ${leaseId}`, lease);
    }
    if (lease.state !== 'running') {
      return reject(
        'not-running',
        `lease ${leaseId} is ${lease.state}${lease.reason ? `: ${lease.reason}` : ''}`,
        lease,
      );
    }
    return null;
  }

  private charged(workerId: string): {
    classes: Record<string, number>;
    memoryBytes: number;
    diskBytes: number;
  } {
    const rows = this.db
      .prepare(
        `SELECT job_class, count(*) AS n, sum(memory_bytes) AS m, sum(disk_bytes) AS d
         FROM leases WHERE worker_id=? AND state IN ${CHARGED} GROUP BY job_class`,
      )
      .all(workerId) as Row[];
    const out = { classes: {} as Record<string, number>, memoryBytes: 0, diskBytes: 0 };
    for (const row of rows) {
      Object.defineProperty(out.classes, row.job_class as string, { value: Number(row.n), enumerable: true });
      out.memoryBytes += Number(row.m);
      out.diskBytes += Number(row.d);
    }
    return out;
  }

  private meta(key: string): number {
    return Number((this.db.prepare('SELECT value FROM lease_meta WHERE key=?').get(key) as Row).value);
  }

  private bump(key: string): number {
    this.db.prepare('UPDATE lease_meta SET value=value+1 WHERE key=?').run(key);
    return this.meta(key);
  }

  private row(leaseId: string): Row | undefined {
    return this.db.prepare('SELECT * FROM leases WHERE id=?').get(leaseId) as Row | undefined;
  }

  private find(leaseId: string): Lease | null {
    const row = this.row(leaseId);
    return row ? toLease(row) : null;
  }

  private must(leaseId: string): Lease {
    return toLease(this.row(leaseId)!);
  }
}

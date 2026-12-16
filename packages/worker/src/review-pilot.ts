// Offline M4 pilot: one bounded, read-only review moves between a coordinator and an
// assigned host as signed typed messages. It joins HostTrust (who), the review gate
// (may they) and LeaseBook (capacity, fencing, one result). No socket, no process and
// no access to the project filesystem. Callers carry the envelopes. See docs/review-pilot.md.
import { createHash, createPublicKey, randomUUID, sign, verify, type KeyObject } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { syntheticSample, type HostSample } from './host.ts';
import type { Lease, LeaseBook, RejectCode } from './leases.ts';
import type { DeviceIdentity, HostRecord, SignedEnvelope } from './pairing.ts';
import { createReviewGate, type ReviewDecision } from './review-gate.ts';
import type { openTrustStore } from './trust-store.ts';

const DOMAIN = 'hive/review-pilot/v1';
const MAX_PAYLOAD = 128 * 1024;
const MIB = 1024 * 1024;

/** Hard bounds of one pilot review. An offer outside them is never signed or accepted. */
export const PILOT_LIMITS = {
  maxFiles: 16,
  maxFileBytes: 8 * 1024,
  maxInputBytes: 32 * 1024,
  maxFindings: 64,
} as const;

// ------------------------------------------------------------------ schemas

const id = z.string().min(1).max(128);
const projectId = z.string().min(1).max(256);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const segment = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;

const fileSchema = z
  .object({
    path: z
      .string()
      .min(1)
      .max(200)
      .refine((path) => path.split('/').every((part) => segment.test(part))),
    text: z
      .string()
      .refine((text) => Buffer.byteLength(text) <= PILOT_LIMITS.maxFileBytes)
      .refine((text) => !/[\x00-\x08\x0b-\x1f\x7f]/.test(text)),
  })
  .strict();

const filesSchema = z
  .array(fileSchema)
  .min(1)
  .max(PILOT_LIMITS.maxFiles)
  .refine((files) => new Set(files.map((file) => file.path)).size === files.length)
  .refine(
    (files) =>
      files.reduce((sum, file) => sum + Buffer.byteLength(file.text), 0) <= PILOT_LIMITS.maxInputBytes,
  );

/** A synthetic text file handed to the reviewer. Relative path, plain text, no control characters. */
export type ReviewFile = z.infer<typeof fileSchema>;

const findingSchema = z
  .object({
    path: z.string().min(1).max(200),
    line: positive,
    rule: z.string().min(1).max(64),
    message: z.string().min(1).max(200),
  })
  .strict();

export type ReviewFinding = z.infer<typeof findingSchema>;

const reviewResultSchema = z
  .object({
    jobId: id,
    inputDigest: id,
    filesReviewed: z.number().int().min(0).max(PILOT_LIMITS.maxFiles),
    findings: z.array(findingSchema).max(PILOT_LIMITS.maxFindings),
  })
  .strict();

export type ReviewResult = z.infer<typeof reviewResultSchema>;

const head = { v: z.literal(1), coordinatorId: id, workerId: id, leaseId: id };
/** Strictly increasing per lease. The coordinator refuses anything not above the last value it saw. */
const fromWorker = { ...head, seq: positive };

const workerMessageSchema = z.discriminatedUnion('type', [
  z.object({ ...fromWorker, type: z.literal('claim'), claimId: id }).strict(),
  z.object({ ...fromWorker, type: z.literal('heartbeat'), fence: positive }).strict(),
  z
    .object({
      ...fromWorker,
      type: z.literal('result'),
      fence: positive,
      outcome: z.enum(['succeeded', 'failed', 'cancelled']),
      result: reviewResultSchema,
    })
    .strict(),
]);

/** What a worker may sign: a claim, a heartbeat or a result. */
export type PilotWorkerMessage = z.infer<typeof workerMessageSchema>;

const offerSchema = z
  .object({
    ...head,
    type: z.literal('offer'),
    projectId,
    jobId: id,
    generation: count,
    /** Claim deadline on the coordinator's clock. Informational: the ledger enforces it. */
    expiresAt: count,
    access: z.literal('read-only'),
    limits: z.object({ maxFindings: z.number().int().min(0).max(PILOT_LIMITS.maxFindings) }).strict(),
    inputDigest: id,
    files: filesSchema,
  })
  .strict();

type Offer = z.infer<typeof offerSchema>;

const receiptSchema = z
  .object({
    ...head,
    type: z.literal('receipt'),
    /** The `seq` this answers. A worker ignores a receipt for anything but its last message. */
    replyTo: positive,
    decision: z.union([
      z
        .object({
          ok: z.literal(true),
          leaseId: id,
          state: z.enum([
            'reserved',
            'running',
            'uncertain',
            'succeeded',
            'failed',
            'cancelled',
            'expired',
            'abandoned',
          ]),
          replayed: z.boolean(),
          cancelRequested: z.boolean(),
          expiresAt: count,
          fence: positive.optional(),
        })
        .strict(),
      z.object({ ok: z.literal(false), code: z.string().min(1).max(64) }).strict(),
    ]),
  })
  .strict();

// ---------------------------------------------------------------- envelopes

const envelopeSchema = z
  .object({ payload: z.string().min(2).max(MAX_PAYLOAD), signature: z.string().min(1).max(128) })
  .strict();

function seal(body: unknown, key: KeyObject): SignedEnvelope {
  const payload = JSON.stringify(body);
  if (payload.length > MAX_PAYLOAD) throw new Error('payload too large');
  return { payload, signature: sign(null, Buffer.from(`${DOMAIN}\n${payload}`), key).toString('base64url') };
}

function parse<T>(envelope: unknown, schema: z.ZodType<T>): { env: SignedEnvelope; body: T } | null {
  const env = envelopeSchema.safeParse(envelope);
  if (!env.success) return null;
  let json: unknown;
  try {
    json = JSON.parse(env.data.payload);
  } catch {
    return null;
  }
  const body = schema.safeParse(json);
  return body.success ? { env: env.data, body: body.data } : null;
}

function signedBy(env: SignedEnvelope, publicKey: string): boolean {
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' });
    return verify(
      null,
      Buffer.from(`${DOMAIN}\n${env.payload}`),
      key,
      Buffer.from(env.signature, 'base64url'),
    );
  } catch {
    return false;
  }
}

/**
 * Signs any well-formed worker message with a device key. The pilot worker uses it for
 * its own messages; tests and the script use it to play a host that lies about a lease,
 * a fence or its identity.
 */
export function signPilotMessage(identity: DeviceIdentity, message: PilotWorkerMessage): SignedEnvelope {
  return seal(workerMessageSchema.parse(message), identity.privateKey);
}

/** Binds a result to the exact input that was offered. */
export function inputDigest(files: ReviewFile[]): string {
  return createHash('sha256')
    .update(JSON.stringify(files.map((file) => [file.path, file.text])))
    .digest('base64url');
}

// Fixed key order, so equal results have equal text whatever order the sender used.
function normalResult(result: ReviewResult): ReviewResult {
  return {
    jobId: result.jobId,
    inputDigest: result.inputDigest,
    filesReviewed: result.filesReviewed,
    findings: result.findings.map(({ path, line, rule, message }) => ({ path, line, rule, message })),
  };
}

// ------------------------------------------------------------------ handler

/** Must be a pure function of one file. It is given text only: no path on disk, no handle, no clock. */
export type ReviewHandler = (file: ReviewFile) => Array<Omit<ReviewFinding, 'path'>>;

/** The pilot's stand-in for a reviewer: four fixed text rules, deterministic, no I/O. */
export const simulatedReview: ReviewHandler = (file) => {
  const findings: Array<Omit<ReviewFinding, 'path'>> = [];
  file.text.split('\n').forEach((text, index) => {
    const line = index + 1;
    if (/\b(?:TODO|FIXME)\b/.test(text))
      findings.push({ line, rule: 'unfinished', message: 'Unfinished work marker' });
    if (/\bconsole\.log\(/.test(text))
      findings.push({ line, rule: 'debug-output', message: 'Debug output left in place' });
    if (/\beval\(/.test(text))
      findings.push({ line, rule: 'dynamic-eval', message: 'Evaluates a string as code' });
    if (text.length > 120)
      findings.push({ line, rule: 'long-line', message: `Line is ${text.length} characters long` });
  });
  return findings;
};

// -------------------------------------------------------------- coordinator

/**
 * Admission sample built from the host's last accepted signed report. The signature proves
 * who reported, not that the numbers are true, and the report does not say which volume its
 * disk figures describe.
 */
export function sampleFromReport(host: HostRecord | null): HostSample | undefined {
  if (
    !host ||
    host.status !== 'trusted' ||
    !host.capabilities ||
    !host.activity ||
    host.lastReportAt === null
  )
    return undefined;
  const { activity, capabilities } = host;
  return syntheticSample({
    sampledAt: activity.sampledAt ?? host.lastReportAt,
    cpuPercent: activity.cpuPercent,
    cores: capabilities.logicalCores,
    memoryAvailable: activity.memoryAvailable,
    memoryTotal: capabilities.memoryBytes,
    diskAvailable: activity.diskAvailable,
    diskTotal: activity.diskTotal,
    gpu: capabilities.gpus.length > 0,
    memoryPressure10: null,
    ioPressure10: null,
    platform: capabilities.os,
  });
}

export type PilotCode =
  | RejectCode
  | 'access-denied'
  | 'malformed'
  | 'wrong-coordinator'
  | 'unknown-device'
  | 'bad-signature'
  | 'revoked'
  | 'replay'
  | 'invalid-input'
  | 'invalid-result'
  | 'result-conflict';

export type PilotDecision = Extract<ReviewDecision, { ok: true }> | { ok: false; code: PilotCode };

export interface PilotReceived {
  decision: PilotDecision;
  /** Signed receipt for the sender. null when the sender could not be authenticated or is revoked. */
  reply: SignedEnvelope | null;
}

export type PilotOffer =
  { ok: true; leaseId: string; replayed: boolean; offer: SignedEnvelope } | { ok: false; code: PilotCode };

export interface ReviewPilotOptions {
  /** The pilot's own SQLite file: signed offers and the last message number seen per lease. */
  file: string;
  /** The coordinator's signing key. Workers pin its public half when they pair. */
  identity: DeviceIdentity;
  trust: Pick<ReturnType<typeof openTrustStore>, 'get' | 'isTrusted' | 'mayReview' | 'revoke'>;
  coordinatorId: string;
  leases: LeaseBook;
  /** Defaults to the host's last signed report. */
  sample?: (workerId: string, projectId: string) => HostSample | undefined;
  clock?: () => number;
}

export interface PilotJobRequest {
  projectId: string;
  jobId: string;
  workerId: string;
  files: ReviewFile[];
  /** A new attempt needs a new number, after the earlier lease finished or was abandoned. */
  attempt?: number;
  memoryBytes?: number;
  diskBytes?: number;
  maxFindings?: number;
}

type Row = Record<string, unknown>;

/** Coordinator side. Every worker message is verified against HostTrust, then judged by the review gate. */
export function openReviewPilot(options: ReviewPilotOptions) {
  const { identity, trust, leases, clock = Date.now } = options;
  const coordinatorId = id.parse(options.coordinatorId);
  const gate = createReviewGate({
    trust,
    leases,
    mayReview: trust.mayReview,
    sample: options.sample ?? ((workerId) => sampleFromReport(trust.get(workerId))),
    clock,
  });
  const db = new DatabaseSync(options.file);
  db.exec(`PRAGMA busy_timeout = 3000;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS pilot_jobs (
      lease_id TEXT PRIMARY KEY, project TEXT NOT NULL, job_id TEXT NOT NULL, worker_id TEXT NOT NULL,
      input_digest TEXT NOT NULL, offer TEXT NOT NULL, last_seq INTEGER NOT NULL DEFAULT 0
    ) STRICT`);
  const find = db.prepare('SELECT * FROM pilot_jobs WHERE lease_id=?');
  const insert = db.prepare(
    'INSERT OR IGNORE INTO pilot_jobs(lease_id,project,job_id,worker_id,input_digest,offer) VALUES (?,?,?,?,?,?)',
  );
  // One statement decides and records, so two deliveries of one message cannot both pass.
  const advance = db.prepare('UPDATE pilot_jobs SET last_seq=? WHERE lease_id=? AND last_seq<?');
  const refuse = (code: PilotCode): PilotDecision => ({ ok: false, code });

  /** Reserves capacity for one bounded review and signs the offer for the assigned host. */
  function offer(request: PilotJobRequest): PilotOffer {
    const files = filesSchema.safeParse(request.files);
    const attempt = request.attempt ?? 1;
    const maxFindings = request.maxFindings ?? PILOT_LIMITS.maxFindings;
    if (
      !files.success ||
      !id.safeParse(request.jobId).success ||
      !id.safeParse(request.workerId).success ||
      !projectId.safeParse(request.projectId).success ||
      !positive.safeParse(attempt).success ||
      !Number.isInteger(maxFindings) ||
      maxFindings < 0 ||
      maxFindings > PILOT_LIMITS.maxFindings
    )
      return { ok: false, code: 'invalid-input' };
    const digest = inputDigest(files.data);
    const decision = gate(request.workerId, request.projectId, {
      kind: 'reserve',
      jobId: request.jobId,
      requestId: JSON.stringify([request.jobId, attempt]),
      generation: leases.generation(),
      memoryBytes: request.memoryBytes ?? 256 * MIB,
      diskBytes: request.diskBytes ?? 16 * MIB,
    });
    if (!decision.ok) return decision;
    const { leaseId } = decision;
    let row = find.get(leaseId) as Row | undefined;
    if (!row) {
      const body: Offer = {
        v: 1,
        coordinatorId,
        workerId: request.workerId,
        leaseId,
        type: 'offer',
        projectId: request.projectId,
        jobId: request.jobId,
        generation: leases.generation(),
        expiresAt: decision.expiresAt,
        access: 'read-only',
        limits: { maxFindings },
        inputDigest: digest,
        files: files.data,
      };
      const signed = seal(offerSchema.parse(body), identity.privateKey);
      insert.run(leaseId, request.projectId, request.jobId, request.workerId, digest, JSON.stringify(signed));
      row = find.get(leaseId) as Row;
    }
    // A repeated request must describe the same review, or it is a different job.
    const stored = parse(JSON.parse(String(row.offer)), offerSchema);
    if (
      !stored ||
      !signedBy(stored.env, identity.publicKey) ||
      stored.body.limits.maxFindings !== maxFindings ||
      row.input_digest !== digest ||
      row.worker_id !== request.workerId
    )
      return { ok: false, code: 'request-conflict' };
    return {
      ok: true,
      leaseId,
      replayed: decision.replayed,
      offer: stored.env,
    };
  }

  function checked(offered: Offer, outcome: string, result: ReviewResult): boolean {
    if (result.jobId !== offered.jobId || result.inputDigest !== offered.inputDigest) return false;
    if (outcome === 'cancelled' && result.findings.length) return false;
    if (result.filesReviewed > offered.files.length) return false;
    if (outcome === 'succeeded' && result.filesReviewed !== offered.files.length) return false;
    if (result.findings.length > offered.limits.maxFindings) return false;
    const lines = new Map(offered.files.map((file) => [file.path, file.text.split('\n').length]));
    return result.findings.every((finding) => finding.line <= (lines.get(finding.path) ?? 0));
  }

  /** Accepts one signed claim, heartbeat or result. Never throws on hostile input. */
  function receive(envelope: unknown): PilotReceived {
    const silent = (code: PilotCode): PilotReceived => ({ decision: refuse(code), reply: null });
    const parsed = parse(envelope, workerMessageSchema);
    if (!parsed) return silent('malformed');
    const { env, body } = parsed;
    if (body.coordinatorId !== coordinatorId) return silent('wrong-coordinator');
    const host = trust.get(body.workerId);
    if (!host) return silent('unknown-device');
    if (!signedBy(env, host.publicKey)) return silent('bad-signature');
    if (host.status === 'revoked') return silent('revoked');

    const answer = (decision: PilotDecision): PilotReceived => ({
      decision,
      reply: seal(
        receiptSchema.parse({
          v: 1,
          coordinatorId,
          workerId: body.workerId,
          leaseId: body.leaseId,
          type: 'receipt',
          replyTo: body.seq,
          decision,
        }),
        identity.privateKey,
      ),
    });

    const job = find.get(body.leaseId) as Row | undefined;
    if (!job) return answer(refuse('access-denied'));
    const project = String(job.project);
    // Only the assigned host moves the counter, so another host cannot burn its numbers.
    // The number is spent before the ledger changes: a crash in between costs a retry, never a replay.
    if (
      job.worker_id === body.workerId &&
      Number(advance.run(body.seq, body.leaseId, body.seq).changes) !== 1
    )
      return answer(refuse('replay'));

    if (body.type === 'claim')
      return answer(
        gate(body.workerId, project, { kind: 'claim', leaseId: body.leaseId, claimId: body.claimId }),
      );
    if (body.type === 'heartbeat')
      return answer(
        gate(body.workerId, project, { kind: 'heartbeat', leaseId: body.leaseId, fence: body.fence }),
      );

    const offered = parse(JSON.parse(String(job.offer)), offerSchema);
    if (!offered || !checked(offered.body, body.outcome, body.result))
      return answer(refuse('invalid-result'));
    const result = normalResult(body.result);
    const decision = gate(body.workerId, project, {
      kind: 'complete',
      leaseId: body.leaseId,
      fence: body.fence,
      outcome: body.outcome,
      result,
    });
    // The ledger replays on fence and outcome alone. The first recorded result stands:
    // a repeat must carry the same content to be acknowledged.
    if (
      decision.ok &&
      decision.replayed &&
      JSON.stringify(leases.get(body.leaseId)?.result) !== JSON.stringify(result)
    )
      return answer(refuse('result-conflict'));
    return answer(decision);
  }

  return {
    coordinatorId,
    publicKey: identity.publicKey,
    offer,
    receive,
    /** Unstarted work is cancelled at once. Running work is flagged and the host confirms. */
    cancel(leaseId: string, reason?: string): Lease | null {
      if (!find.get(leaseId)) return null;
      const result = leases.cancel(leaseId, reason);
      return result.ok ? result.lease : null;
    },
    /** Revokes the host and cancels what it still holds. Running work stays charged until inspected. */
    revoke(workerId: string, decision: { operator: string; reason?: string; now?: number }) {
      const result = trust.revoke(workerId, { now: clock(), ...decision });
      const cancelled: string[] = [];
      if (result.ok)
        for (const lease of leases.list({ workerId }))
          if (lease.state === 'reserved' || lease.state === 'running') {
            leases.cancel(lease.leaseId, 'worker revoked');
            cancelled.push(lease.leaseId);
          }
      return { ok: result.ok, cancelled };
    },
    /** The stored signed offer, for delivery again after a restart. */
    offerFor(leaseId: string): SignedEnvelope | null {
      const row = find.get(leaseId) as Row | undefined;
      if (
        !row ||
        !trust.isTrusted(String(row.worker_id)) ||
        !trust.mayReview(String(row.worker_id), String(row.project))
      )
        return null;
      const lease = leases.get(leaseId);
      if (!lease || lease.cancelRequested || !['reserved', 'running'].includes(lease.state)) return null;
      return JSON.parse(String(row.offer)) as SignedEnvelope;
    },
    close: () => db.close(),
  };
}

// ------------------------------------------------------------------- worker

export interface PilotWorkerOptions {
  identity: DeviceIdentity;
  coordinatorId: string;
  /** base64url Ed25519 public key of the coordinator, pinned out of band at pairing. */
  coordinatorKey: string;
  review?: ReviewHandler;
}

export type WorkerJobState = 'claiming' | 'running' | 'reporting' | 'done' | 'stopped';

type Outgoing =
  | { type: 'claim'; claimId: string }
  | { type: 'heartbeat'; fence: number }
  | { type: 'result'; fence: number; outcome: 'succeeded' | 'failed' | 'cancelled'; result: ReviewResult };

interface WorkerJob {
  offer: Offer;
  claimId: string;
  seq: number;
  state: WorkerJobState;
  fence: number | null;
  reviewed: number;
  findings: ReviewFinding[];
  cancelRequested: boolean;
  /** Why the coordinator stopped this job, when it did. */
  code: string | null;
  last: Outgoing;
}

export type WorkerFailure =
  | 'malformed'
  | 'bad-signature'
  | 'wrong-coordinator'
  | 'not-for-me'
  | 'digest-mismatch'
  | 'duplicate'
  | 'unknown-job'
  | 'unexpected';

/**
 * Host side. State lives in memory for the pilot: a real host must persist its message
 * numbers and jobs. The handler only ever sees the files inside a verified offer.
 */
export function createPilotWorker(options: PilotWorkerOptions) {
  const { identity, coordinatorId, coordinatorKey, review = simulatedReview } = options;
  const jobs = new Map<string, WorkerJob>();

  function send(job: WorkerJob, message: Outgoing): SignedEnvelope {
    job.seq += 1;
    job.last = message;
    return signPilotMessage(identity, {
      v: 1 as const,
      coordinatorId,
      workerId: identity.deviceId,
      leaseId: job.offer.leaseId,
      seq: job.seq,
      ...message,
    });
  }

  function report(job: WorkerJob, outcome: 'succeeded' | 'cancelled'): SignedEnvelope {
    job.state = 'reporting';
    return send(job, {
      type: 'result',
      fence: job.fence!,
      outcome,
      result: {
        jobId: job.offer.jobId,
        inputDigest: job.offer.inputDigest,
        filesReviewed: job.reviewed,
        // A cancelled review publishes nothing it found.
        findings: outcome === 'succeeded' ? job.findings : [],
      },
    });
  }

  return {
    deviceId: identity.deviceId,

    /** Verifies an offer from the pinned coordinator and answers with a signed claim. */
    accept(
      envelope: unknown,
    ): { ok: true; leaseId: string; claim: SignedEnvelope } | { ok: false; reason: WorkerFailure } {
      const parsed = parse(envelope, offerSchema);
      if (!parsed) return { ok: false, reason: 'malformed' };
      const { env, body } = parsed;
      if (!signedBy(env, coordinatorKey)) return { ok: false, reason: 'bad-signature' };
      if (body.coordinatorId !== coordinatorId) return { ok: false, reason: 'wrong-coordinator' };
      if (body.workerId !== identity.deviceId) return { ok: false, reason: 'not-for-me' };
      if (inputDigest(body.files) !== body.inputDigest) return { ok: false, reason: 'digest-mismatch' };
      // A repeated offer never starts the review again. Use `resend` for a lost reply.
      if (jobs.has(body.leaseId)) return { ok: false, reason: 'duplicate' };
      const claimId = randomUUID();
      const job: WorkerJob = {
        offer: body,
        claimId,
        seq: 0,
        state: 'claiming',
        fence: null,
        reviewed: 0,
        findings: [],
        cancelRequested: false,
        code: null,
        last: { type: 'claim', claimId },
      };
      jobs.set(body.leaseId, job);
      return { ok: true, leaseId: body.leaseId, claim: send(job, job.last) };
    },

    /** Applies the coordinator's signed receipt for the last message sent. Anything else is ignored. */
    receive(envelope: unknown): { ok: true; state: WorkerJobState } | { ok: false; reason: WorkerFailure } {
      const parsed = parse(envelope, receiptSchema);
      if (!parsed) return { ok: false, reason: 'malformed' };
      const { env, body } = parsed;
      if (!signedBy(env, coordinatorKey)) return { ok: false, reason: 'bad-signature' };
      if (body.coordinatorId !== coordinatorId) return { ok: false, reason: 'wrong-coordinator' };
      if (body.workerId !== identity.deviceId) return { ok: false, reason: 'not-for-me' };
      const job = jobs.get(body.leaseId);
      if (!job) return { ok: false, reason: 'unknown-job' };
      // An old receipt replayed later could otherwise hide a cancellation or a fence.
      if (body.replyTo !== job.seq || job.state === 'done' || job.state === 'stopped')
        return { ok: false, reason: 'unexpected' };
      const { decision } = body;
      if (!decision.ok) {
        // Fenced, revoked, expired or refused: stop and publish nothing further.
        job.state = 'stopped';
        job.code = decision.code;
        return { ok: true, state: job.state };
      }
      job.cancelRequested = decision.cancelRequested;
      if (job.state === 'claiming') {
        if (decision.state === 'running' && decision.fence !== undefined) {
          job.fence = decision.fence;
          job.state = 'running';
        } else {
          job.state = 'stopped';
          job.code = 'no-fence';
        }
      } else if (job.state === 'reporting') {
        job.state = 'done';
      }
      return { ok: true, state: job.state };
    },

    /**
     * Does one bounded unit of work on a claimed job and returns the message to send:
     * a heartbeat after each file, then the result. Cancellation is honoured between files.
     */
    step(leaseId: string): SignedEnvelope | null {
      const job = jobs.get(leaseId);
      if (!job || job.state !== 'running' || job.fence === null) return null;
      if (job.cancelRequested) return report(job, 'cancelled');
      const file = job.offer.files[job.reviewed];
      if (!file) return report(job, 'succeeded');
      const lines = file.text.split('\n').length;
      for (const raw of review({ path: file.path, text: file.text })) {
        if (job.findings.length >= job.offer.limits.maxFindings) break;
        const finding = findingSchema.safeParse({ ...raw, path: file.path });
        if (finding.success && finding.data.line <= lines) job.findings.push(finding.data);
      }
      job.reviewed += 1;
      return send(job, { type: 'heartbeat', fence: job.fence });
    },

    /** Signs the last message again under a new number, for a reply that never arrived. */
    resend(leaseId: string): SignedEnvelope | null {
      const job = jobs.get(leaseId);
      return job ? send(job, job.last) : null;
    },

    status(leaseId: string) {
      const job = jobs.get(leaseId);
      if (!job) return null;
      const { state, fence, reviewed, cancelRequested, code, seq } = job;
      return { state, fence, reviewed, cancelRequested, code, seq, findings: structuredClone(job.findings) };
    },
  };
}

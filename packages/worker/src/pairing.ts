import { projectEvidenceSchema, runtimeSchema } from './runtime-schema.ts';
import { gpuLimitsSchema } from '../../contracts/src/machine-limits.ts';
// Host trust for M4: device identity, pairing invitations, operator approval,
// signed capability reports and revocation. Pure and offline: no sockets, no
// timers, no disk. Callers move the envelopes and persist the snapshot.
// See docs/pairing.md for the protocol and its limits.
import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  type KeyObject,
} from 'node:crypto';
import { z } from 'zod';
import { renderEvidenceSchema } from './render-history.ts';
import { gpuBackend, runtimeMaxAge } from './runtime-evidence.ts';

const DOMAIN = {
  pair: 'hive/pair-request/v1',
  proof: 'hive/pair-proof/v1',
  report: 'hive/capability-report/v1',
} as const;
const MAX_PAYLOAD = 16 * 1024;
const MAX_HOSTS = 1024;
const MAX_OPEN_INVITATIONS = 16;
const MAX_INVITATION_TTL = 60 * 60_000;
const MAX_TASK_GRANT_TTL = 10 * 60_000;

const b64 = (bytes: Buffer) => bytes.toString('base64url');
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();

// ---------------------------------------------------------------- identity

/** A device's long-lived Ed25519 identity. The private key never leaves the KeyObject. */
export interface DeviceIdentity {
  /** base64url SHA-256 of the raw public key. */
  deviceId: string;
  /** base64url raw 32-byte Ed25519 public key. */
  publicKey: string;
  privateKey: KeyObject;
}

function identityFrom(privateKey: KeyObject): DeviceIdentity {
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('device key must be Ed25519');
  const publicKey = createPublicKey(privateKey).export({ format: 'jwk' }).x as string;
  return { deviceId: deviceIdOf(publicKey), publicKey, privateKey };
}

export function generateDeviceIdentity(): DeviceIdentity {
  return identityFrom(generateKeyPairSync('ed25519').privateKey);
}

/** PKCS#8 PEM for the device's own storage. Treat the result as a secret. */
export function exportDevicePrivateKey(identity: DeviceIdentity): string {
  return identity.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
}

export function loadDeviceIdentity(pkcs8Pem: string): DeviceIdentity {
  return identityFrom(createPrivateKey(pkcs8Pem));
}

function rawKey(publicKey: string): Buffer | null {
  const raw = Buffer.from(publicKey, 'base64url');
  return raw.length === 32 && b64(raw) === publicKey ? raw : null;
}

export function deviceIdOf(publicKey: string): string {
  const raw = rawKey(publicKey);
  if (!raw) throw new Error('public key must be 32 bytes of canonical base64url');
  return b64(sha256(raw));
}

/** Short code the operator compares with the one shown on the device, e.g. `3fa2-90bc-11de-7a40-c2e9`. */
export function fingerprint(publicKey: string): string {
  const raw = rawKey(publicKey);
  if (!raw) throw new Error('public key must be 32 bytes of canonical base64url');
  return sha256(raw).subarray(0, 10).toString('hex').match(/.{4}/g)!.join('-');
}

// --------------------------------------------------------------- envelopes

/** A signed message. `payload` is the exact JSON text that was signed. */
export interface SignedEnvelope {
  payload: string;
  signature: string;
}

const envelopeSchema = z
  .object({ payload: z.string().min(2).max(MAX_PAYLOAD), signature: z.string().min(1).max(128) })
  .strict();

function seal(domain: string, body: unknown, key: KeyObject): SignedEnvelope {
  const payload = JSON.stringify(body);
  if (payload.length > MAX_PAYLOAD) throw new Error('payload too large');
  return { payload, signature: b64(sign(null, Buffer.from(`${domain}\n${payload}`), key)) };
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

function signedBy(domain: string, env: SignedEnvelope, publicKey: string): boolean {
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' });
    return verify(
      null,
      Buffer.from(`${domain}\n${env.payload}`),
      key,
      Buffer.from(env.signature, 'base64url'),
    );
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------- pairing

/** Handed to the device out of band (QR or paste). `token` is a secret until used or expired. */
export interface Invitation {
  coordinatorId: string;
  invitationId: string;
  token: string;
  expiresAt: number;
}

const id = z.string().min(1).max(128);
const time = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const name = z.string().trim().min(1).max(64);

const pairSchema = z
  .object({
    v: z.literal(1),
    coordinatorId: id,
    invitationId: id,
    deviceId: id,
    publicKey: id,
    name,
    issuedAt: time,
    proof: id,
  })
  .strict();

function proofOf(token: string, coordinatorId: string, invitationId: string, publicKey: string): Buffer {
  return createHmac('sha256', proofKey(token))
    .update(`${coordinatorId}\n${invitationId}\n${publicKey}`)
    .digest();
}
const proofKey = (token: string) => sha256(`${DOMAIN.proof}\n${token}`);

/** Device side: answer an invitation. The token is proven by HMAC and never sent. */
export function createPairingRequest(
  identity: DeviceIdentity,
  invitation: Pick<Invitation, 'coordinatorId' | 'invitationId' | 'token'>,
  options: { name: string; now?: number },
): SignedEnvelope {
  const { coordinatorId, invitationId } = invitation;
  const body: z.infer<typeof pairSchema> = {
    v: 1,
    coordinatorId,
    invitationId,
    deviceId: identity.deviceId,
    publicKey: identity.publicKey,
    name: options.name,
    issuedAt: options.now ?? Date.now(),
    proof: b64(proofOf(invitation.token, coordinatorId, invitationId, identity.publicKey)),
  };
  return seal(DOMAIN.pair, pairSchema.parse(body), identity.privateKey);
}

// ------------------------------------------------------------ capabilities

const capabilitiesSchema = z
  .object({
    os: z.string().max(64),
    arch: z.string().max(32),
    logicalCores: z.number().int().min(1).max(4096),
    memoryBytes: time,
    gpus: z.array(z.object({ name: z.string().max(128), vramBytes: time.nullable() }).strict()).max(16),
    render: renderEvidenceSchema.optional(),
    encoders: z.array(z.string().max(64)).max(32),
  })
  .strict();

/** What a host says about itself. Descriptive only: a report never grants a permission. */
export type Capabilities = z.infer<typeof capabilitiesSchema>;

// Discovery only: it tells one device that this host will take its task. The
// sender and the worker each verify the other's identity on their own.
const taskGrantSchema = z
  .object({
    /** Device id of the sender: base64url SHA-256, 43 characters. */
    forDevice: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .refine((value) => b64(Buffer.from(value, 'base64url')) === value),
    provider: z.enum(['demo', 'codex', 'claude']).optional(),
    separatePython: z.literal(true).optional(),
    // Only the project attached to this one-time offer can supply these card checks.
    projectRuntime: projectEvidenceSchema.optional(),
    gpuLimits: gpuLimitsSchema.optional(),
    // A sender can still use legacy grants for ordinary capacity fallback.
    measuredRouting: z.literal(true).optional(),
    code: z.string().regex(/^[0-9a-f]{12}$/),
    expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();

export type TaskGrant = z.infer<typeof taskGrantSchema>;

/** A grant is never for its own reporter, and lives at most ten minutes from the report that carries it. */
function validGrant(deviceId: string, issuedAt: number, grant: TaskGrant | undefined) {
  return (
    !grant ||
    (grant.forDevice !== deviceId &&
      grant.expiresAt > issuedAt &&
      grant.expiresAt - issuedAt <= MAX_TASK_GRANT_TTL &&
      (!grant.projectRuntime ||
        (grant.separatePython === true && validRuntime(issuedAt, grant.projectRuntime))))
  );
}

/** A check is never newer than the report that carries it, and is dropped once it is half an hour old. */
function validRuntime(issuedAt: number, runtime: z.infer<typeof runtimeSchema> | undefined) {
  return !runtime || (runtime.checkedAt <= issuedAt && issuedAt - runtime.checkedAt < runtimeMaxAge);
}

const activitySchema = z
  .object({
    // If the sample predates signing, its original time must travel with it.
    sampledAt: time.optional(),
    gpuBusy: z.boolean().optional(),
    onBattery: z.boolean().optional(),
    gpuLoad: z
      .array(z.strictObject({ freeBytes: time, utilization: z.number().min(0).max(1) }).nullable())
      .max(16)
      .optional(),
    agents: z.number().int().min(0).max(4096),
    cpuPercent: z.number().min(0).max(100),
    memoryAvailable: time,
    diskTotal: time.min(1),
    diskAvailable: time,
    taskGrant: taskGrantSchema.optional(),
    runtime: runtimeSchema.optional(),
  })
  .strict()
  .refine((sample) => sample.diskAvailable <= sample.diskTotal);

export type MachineActivity = z.infer<typeof activitySchema>;

function validActivity(cap: Capabilities, activity: MachineActivity) {
  const loads = activity.gpuLoad;
  const cards = activity.runtime?.cards;
  const project = activity.taskGrant?.projectRuntime?.cards;
  return (
    activity.memoryAvailable <= cap.memoryBytes &&
    (!cards ||
      (cards.length === cap.gpus.length &&
        cards.every((card, i) => !card || gpuBackend(cap.gpus[i].name) === card.backend))) &&
    (!project ||
      (project.length === cap.gpus.length &&
        project.every((card, i) => !card || gpuBackend(cap.gpus[i].name) === card.backend))) &&
    (!loads ||
      (loads.length === cap.gpus.length &&
        loads.every(
          (load, i) => !load || load.freeBytes <= (cap.gpus[i].vramBytes ?? Number.MAX_SAFE_INTEGER),
        )))
  );
}

const reportSchema = z
  .object({
    v: z.literal(1),
    coordinatorId: id,
    deviceId: id,
    /** Strictly increasing per device; the coordinator rejects anything not above the last accepted value. */
    counter: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    issuedAt: time,
    capabilities: capabilitiesSchema,
    activity: activitySchema.optional(),
  })
  .strict()
  .refine(({ capabilities, issuedAt }) => !capabilities.render || capabilities.render.measuredAt <= issuedAt)
  .refine(
    ({ activity, capabilities, issuedAt }) =>
      !activity || (validActivity(capabilities, activity) && (activity.sampledAt ?? issuedAt) <= issuedAt),
  )
  .refine(({ activity, deviceId, issuedAt }) => validGrant(deviceId, issuedAt, activity?.taskGrant))
  .refine(({ activity, issuedAt }) => validRuntime(issuedAt, activity?.runtime));

/** Device side. The device must persist `counter` and never reuse a value. */
export function signCapabilityReport(
  identity: DeviceIdentity,
  report: {
    coordinatorId: string;
    counter: number;
    capabilities: Capabilities;
    activity?: MachineActivity;
    now?: number;
  },
): SignedEnvelope {
  const body: z.infer<typeof reportSchema> = {
    v: 1,
    coordinatorId: report.coordinatorId,
    deviceId: identity.deviceId,
    counter: report.counter,
    issuedAt: report.now ?? Date.now(),
    capabilities: report.capabilities,
    activity: report.activity,
  };
  return seal(DOMAIN.report, reportSchema.parse(body), identity.privateKey);
}

// ------------------------------------------------------------- coordinator

const hostSchema = z
  .object({
    deviceId: id,
    publicKey: id,
    name,
    status: z.enum(['pending', 'trusted', 'revoked']),
    invitationId: id,
    requestedAt: time,
    decidedAt: time.nullable(),
    decidedBy: z.string().max(128).nullable(),
    revokedReason: z.string().max(256).nullable(),
    lastCounter: time,
    lastReportAt: time.nullable(),
    capabilities: capabilitiesSchema.nullable(),
    activity: activitySchema.optional(),
  })
  .strict()
  .refine(
    ({ activity, capabilities, deviceId, lastReportAt }) =>
      !activity ||
      (capabilities !== null &&
        lastReportAt !== null &&
        validActivity(capabilities, activity) &&
        (activity.sampledAt ?? lastReportAt) <= lastReportAt &&
        // Checked against the report's own time, never the clock: a stored
        // grant that has since expired must still restore.
        validGrant(deviceId, lastReportAt, activity.taskGrant) &&
        validRuntime(lastReportAt, activity.runtime)),
  );

export type HostRecord = z.infer<typeof hostSchema>;

const snapshotSchema = z
  .object({ v: z.literal(1), coordinatorId: id, hosts: z.array(hostSchema).max(MAX_HOSTS) })
  .strict();

/** Persistable state. Holds public keys only; open invitations are deliberately left out. */
export type TrustSnapshot = z.infer<typeof snapshotSchema>;

export type TrustFailure =
  | 'malformed'
  | 'wrong-coordinator'
  | 'unknown-invitation'
  | 'expired'
  | 'bad-proof'
  | 'bad-signature'
  | 'host-limit'
  | 'already-known'
  | 'revoked'
  | 'unknown-device'
  | 'not-pending'
  | 'not-trusted'
  | 'stale'
  | 'from-the-future'
  | 'replay';

export type TrustResult = { ok: true; host: HostRecord } | { ok: false; reason: TrustFailure };

const fail = (reason: TrustFailure): TrustResult => ({ ok: false, reason });

export interface HostTrustOptions {
  coordinatorId: string;
  snapshot?: unknown;
  /** Oldest report accepted, default 5 minutes. */
  maxReportAgeMs?: number;
  /** Tolerated clock skew for reports dated ahead of the coordinator, default 60 seconds. */
  clockSkewMs?: number;
}

export class HostTrust {
  readonly coordinatorId: string;
  readonly #maxAge: number;
  readonly #skew: number;
  readonly #invitations = new Map<string, { key: Buffer; expiresAt: number }>();
  readonly #hosts = new Map<string, HostRecord>();

  constructor(options: HostTrustOptions) {
    this.coordinatorId = id.parse(options.coordinatorId);
    this.#maxAge = time.parse(options.maxReportAgeMs ?? 5 * 60_000);
    this.#skew = time.parse(options.clockSkewMs ?? 60_000);
    if (options.snapshot !== undefined) {
      const snapshot = snapshotSchema.parse(options.snapshot);
      if (snapshot.coordinatorId !== this.coordinatorId)
        throw new Error('snapshot belongs to another coordinator');
      for (const host of snapshot.hosts) {
        if (deviceIdOf(host.publicKey) !== host.deviceId)
          throw new Error('snapshot host id does not match its key');
        if (this.#hosts.has(host.deviceId)) throw new Error('duplicate host in trust snapshot');
        this.#hosts.set(host.deviceId, host);
      }
    }
  }

  /** Operator action. The returned token is shown once and is not kept: only a derived key is held in memory. */
  createInvitation(options: { ttlMs?: number; now?: number } = {}): Invitation {
    const now = options.now ?? Date.now();
    const ttl = options.ttlMs ?? 10 * 60_000;
    if (!Number.isInteger(ttl) || ttl <= 0 || ttl > MAX_INVITATION_TTL)
      throw new Error('invitation ttl out of range');
    for (const [key, open] of this.#invitations) if (open.expiresAt <= now) this.#invitations.delete(key);
    if (this.#invitations.size >= MAX_OPEN_INVITATIONS) throw new Error('too many open invitations');
    const invitationId = b64(randomBytes(9));
    const token = b64(randomBytes(20));
    const expiresAt = now + ttl;
    this.#invitations.set(invitationId, { key: proofKey(token), expiresAt });
    return { coordinatorId: this.coordinatorId, invitationId, token, expiresAt };
  }

  cancelInvitation(invitationId: string): boolean {
    return this.#invitations.delete(invitationId);
  }

  /** A valid request consumes its invitation and leaves the device `pending` until the operator decides. */
  submitPairingRequest(envelope: unknown, now = Date.now()): TrustResult {
    const parsed = parse(envelope, pairSchema);
    if (!parsed) return fail('malformed');
    const { env, body } = parsed;
    if (body.coordinatorId !== this.coordinatorId) return fail('wrong-coordinator');
    const invitation = this.#invitations.get(body.invitationId);
    if (!invitation) return fail('unknown-invitation');
    if (invitation.expiresAt <= now) {
      this.#invitations.delete(body.invitationId);
      return fail('expired');
    }
    if (!rawKey(body.publicKey) || deviceIdOf(body.publicKey) !== body.deviceId) return fail('malformed');
    const expected = createHmac('sha256', invitation.key)
      .update(`${body.coordinatorId}\n${body.invitationId}\n${body.publicKey}`)
      .digest();
    const given = Buffer.from(body.proof, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return fail('bad-proof');
    if (!signedBy(DOMAIN.pair, env, body.publicKey)) return fail('bad-signature');
    this.#invitations.delete(body.invitationId);
    const known = this.#hosts.get(body.deviceId);
    if (known) return fail(known.status === 'revoked' ? 'revoked' : 'already-known');
    if (this.#hosts.size >= MAX_HOSTS) return fail('host-limit');
    const host: HostRecord = {
      deviceId: body.deviceId,
      publicKey: body.publicKey,
      name: body.name,
      status: 'pending',
      invitationId: body.invitationId,
      requestedAt: now,
      decidedAt: null,
      decidedBy: null,
      revokedReason: null,
      lastCounter: 0,
      lastReportAt: null,
      capabilities: null,
    };
    this.#hosts.set(host.deviceId, host);
    return { ok: true, host: structuredClone(host) };
  }

  /** Operator action, after comparing `fingerprint(host.publicKey)` with the device's own display. */
  approve(deviceId: string, decision: { operator: string; now?: number }): TrustResult {
    const host = this.#hosts.get(deviceId);
    if (!host) return fail('unknown-device');
    if (host.status !== 'pending') return fail(host.status === 'revoked' ? 'revoked' : 'not-pending');
    host.status = 'trusted';
    host.decidedAt = decision.now ?? Date.now();
    host.decidedBy = decision.operator.slice(0, 128);
    return { ok: true, host: structuredClone(host) };
  }

  /** Drops a pending request. The device may pair again with a new invitation. */
  reject(deviceId: string): boolean {
    return this.#hosts.get(deviceId)?.status === 'pending' && this.#hosts.delete(deviceId);
  }

  /** Permanent for this key. The record stays so the key cannot pair again. */
  revoke(deviceId: string, decision: { operator: string; reason?: string; now?: number }): TrustResult {
    const host = this.#hosts.get(deviceId);
    if (!host) return fail('unknown-device');
    if (host.status === 'revoked') return fail('revoked');
    host.status = 'revoked';
    host.decidedAt = decision.now ?? Date.now();
    host.decidedBy = decision.operator.slice(0, 128);
    host.revokedReason = decision.reason?.slice(0, 256) ?? null;
    host.capabilities = null;
    delete host.activity;
    return { ok: true, host: structuredClone(host) };
  }

  /** Accepts a report only from a trusted host, for this coordinator, fresh, and newer than the last one. */
  acceptReport(envelope: unknown, now = Date.now()): TrustResult {
    const parsed = parse(envelope, reportSchema);
    if (!parsed) return fail('malformed');
    const { env, body } = parsed;
    const host = this.#hosts.get(body.deviceId);
    if (!host) return fail('unknown-device');
    if (!signedBy(DOMAIN.report, env, host.publicKey)) return fail('bad-signature');
    if (host.status === 'revoked') return fail('revoked');
    if (host.status !== 'trusted') return fail('not-trusted');
    if (body.coordinatorId !== this.coordinatorId) return fail('wrong-coordinator');
    if (body.issuedAt > now + this.#skew) return fail('from-the-future');
    if (body.issuedAt < now - this.#maxAge) return fail('stale');
    if (body.counter <= host.lastCounter) return fail('replay');
    host.lastCounter = body.counter;
    host.lastReportAt = body.issuedAt;
    host.capabilities = body.capabilities;
    if (body.activity) host.activity = body.activity;
    else delete host.activity;
    return { ok: true, host: structuredClone(host) };
  }

  get(deviceId: string): HostRecord | null {
    const host = this.#hosts.get(deviceId);
    return host ? structuredClone(host) : null;
  }

  isTrusted(deviceId: string): boolean {
    return this.#hosts.get(deviceId)?.status === 'trusted';
  }

  list(): HostRecord[] {
    return [...this.#hosts.values()].map((host) => structuredClone(host));
  }

  /** Persist after every change that returns `ok`, or a restart reopens the replay window. */
  snapshot(): TrustSnapshot {
    return { v: 1, coordinatorId: this.coordinatorId, hosts: this.list() };
  }
}

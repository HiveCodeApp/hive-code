import { taskDurations } from '../../../packages/worker/src/task-durations.ts';
import { taskCosts } from '../../../packages/worker/src/task-costs.ts';
import { peerWake } from '../../../packages/worker/src/peer-wake.ts';
import { taskCleanup } from '../../../packages/worker/src/task-cleanup.ts';
import { openTaskHandoff, type TaskOptions } from './task-handoff.ts';
import { workerRouting } from './worker-routing.ts';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { lstatSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { DeviceAction, DeviceState } from '../../../packages/contracts/src/device-link.ts';
import {
  createPairingRequest,
  exportDevicePrivateKey,
  fingerprint,
  generateDeviceIdentity,
  loadDeviceIdentity,
  signCapabilityReport,
  type Capabilities,
  type MachineActivity,
  type SignedEnvelope,
} from '../../../packages/worker/src/pairing.ts';
import { openTrustStore } from '../../../packages/worker/src/trust-store.ts';
import type { TrialOptions } from './render-trial.ts';
import { openVideoService } from './render-batch.ts';
import { openSnippetService } from './snippet.ts';
import { coordinator } from './pool.ts';

const invitationPrefix = 'hive-invite-v1:';
const responsePrefix = 'hive-response-v1:';
const code = z.string().max(4096).trim().min(1);
const name = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(
    (value) =>
      !/[\p{Cc}\p{Cf}\p{Surrogate}]|\bsk-|gh[pousr]_|github_pat_|bearer |password|token[ :=]|api[_-]?key[ :=]|private key|[a-z0-9_-]{40,}/iu.test(
        value,
      ),
  );
const action: z.ZodType<DeviceAction> = z.union([
  z.strictObject({ kind: z.enum(['state', 'invite']) }),
  z.strictObject({ kind: z.literal('join'), code, name }),
  z.strictObject({ kind: z.literal('submit'), code }),
  z.strictObject({
    kind: z.enum(['approve', 'reject', 'revoke']),
    id: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
  }),
  z.strictObject({ kind: z.literal('leave'), id: z.uuid() }),
]);
const invitation = z.strictObject({
  coordinatorId: z.uuid(),
  invitationId: z.string().regex(/^[a-zA-Z0-9_-]{12}$/),
  token: z.string().regex(/^[a-zA-Z0-9_-]{27}$/),
  expiresAt: z.number().int().positive(),
});
const envelope = z.strictObject({
  payload: z.string().max(16 * 1024),
  signature: z.string().regex(/^[a-zA-Z0-9_-]{86}$/),
});
function encode(prefix: string, data: unknown) {
  return prefix + Buffer.from(JSON.stringify(data)).toString('base64url');
}
function decode(prefix: string, value: string): unknown {
  if (value.startsWith(prefix)) {
    const encoded = value.slice(prefix.length);
    const bytes = Buffer.from(encoded, 'base64url');
    if (bytes.toString('base64url') === encoded) {
      try {
        return JSON.parse(bytes.toString('utf8'));
      } catch {
        /* Invalid clipboard data. */
      }
    }
  }
  throw Error('Invalid device code.');
}

// The key and global monotonically increasing report counter stay together
// in the private Hive home, never a project directory or a sync folder.
function identityStore(root: string) {
  const file = join(root, 'device-link.sqlite');
  try {
    writeFileSync(file, '', { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const info = lstatSync(file);
  if (!info.isFile() || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    throw Error('Device identity storage must be private.');
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout=2000;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS device_identity(
        singleton INTEGER PRIMARY KEY CHECK(singleton=1),
        pem TEXT NOT NULL, counter INTEGER NOT NULL CHECK(counter>=0)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS joined_coordinators(id TEXT PRIMARY KEY) STRICT`);
    const read = db.prepare('SELECT pem FROM device_identity WHERE singleton=1');
    if (!read.get()) {
      db.prepare('INSERT OR IGNORE INTO device_identity VALUES(1,?,0)').run(
        exportDevicePrivateKey(generateDeviceIdentity()),
      );
    }
    const identity = loadDeviceIdentity(String(read.get()!.pem));
    return { db, identity, workers: workerRouting(db) };
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openDeviceLink(root: string, wakeOptions?: Parameters<typeof peerWake>[2]) {
  const coordinatorId = coordinator(root);
  const { db, identity, workers } = identityStore(root);
  const costs = taskCosts(db);
  const durations = taskDurations(db);
  const publicKey = createPublicKey(identity.privateKey);
  let trust: ReturnType<typeof openTrustStore>;
  try {
    trust = openTrustStore(join(root, 'trust.sqlite'), { coordinatorId });
  } catch (error) {
    db.close();
    throw error;
  }
  // Wake configuration is optional and is never part of a shared report.
  let wol: ReturnType<typeof peerWake> | undefined;
  try {
    wol = peerWake(db, trust.isTrusted, wakeOptions);
  } catch {
    /* Ordinary pairing stays usable. */
  }
  const state = (): DeviceState => ({
    fingerprint: fingerprint(identity.publicKey),
    devices: trust.list().flatMap((host): DeviceState['devices'] => {
      if (host.status === 'revoked') return [];
      const safeName = name.safeParse(host.name);
      return [
        {
          id: host.deviceId,
          name: safeName.success ? safeName.data : 'Paired machine',
          fingerprint: fingerprint(host.publicKey),
          status: host.status,
        },
      ];
    }),
    targets: db
      .prepare('SELECT id FROM joined_coordinators ORDER BY id LIMIT 16')
      .all()
      .map((row) => z.uuid().parse(row.id)),
  });
  function request(body: unknown): DeviceState {
    const parsed = action.safeParse(body);
    if (!parsed.success) throw Error('Check the device name and code.');
    const cmd = parsed.data;
    switch (cmd.kind) {
      case 'state':
        return state();
      case 'invite': {
        const invite = trust.createInvitation();
        return { ...state(), code: encode(invitationPrefix, invite), expiresAt: invite.expiresAt };
      }
      case 'join': {
        const parsedInvite = invitation.safeParse(decode(invitationPrefix, cmd.code));
        if (!parsedInvite.success) throw Error('Invalid invitation.');
        const invite = parsedInvite.data;
        const now = Date.now();
        if (invite.coordinatorId === coordinatorId) throw Error('Use this invitation on another device.');
        if (invite.expiresAt <= now || invite.expiresAt > now + 61 * 60000)
          throw Error('Request a fresh invitation.');
        const response = createPairingRequest(identity, invite, { name: cmd.name, now });
        db.prepare(
          `INSERT OR IGNORE INTO joined_coordinators(id)
           SELECT ? WHERE (SELECT count(*) FROM joined_coordinators)<16`,
        ).run(invite.coordinatorId);
        const next = state();
        if (!next.targets.includes(invite.coordinatorId))
          throw Error('Leave a coordinator before joining another.');
        return { ...next, code: encode(responsePrefix, response), expiresAt: invite.expiresAt };
      }
      case 'submit': {
        const response = envelope.safeParse(decode(responsePrefix, cmd.code));
        if (!response.success) throw Error('Invalid response.');
        let payload: unknown;
        try {
          payload = JSON.parse(response.data.payload);
        } catch {
          throw Error('Invalid response.');
        }
        const device = z.object({ deviceId: z.string(), name }).safeParse(payload);
        if (
          !device.success ||
          device.data.deviceId === identity.deviceId ||
          !trust.submitPairingRequest(response.data).ok
        )
          throw Error('Invalid, expired or already used response.');
        break;
      }
      case 'approve':
        if (!trust.approve(cmd.id, { operator: 'Local owner' }).ok)
          throw Error('Request is no longer pending.');
        break;
      case 'reject':
        if (!trust.reject(cmd.id)) throw Error('Request is no longer pending.');
        break;
      case 'revoke':
        if (!trust.isTrusted(cmd.id) || !trust.revoke(cmd.id, { operator: 'Local owner' }).ok)
          throw Error('Device is no longer trusted.');
        costs.forget(cmd.id);
        durations.forget(cmd.id);
        workers.forget(cmd.id);
        wol?.forget(cmd.id);
        break;
      case 'leave':
        db.prepare('DELETE FROM joined_coordinators WHERE id=?').run(cmd.id);
        break;
    }
    return state();
  }
  return {
    deviceId: identity.deviceId,
    wol,
    // Keep private signing material inside the service. Only the status DTO
    // can cross the authenticated browser boundary.
    tasks(opts: TaskOptions) {
      // Permission applies only to one project root and one trusted signing key.
      const project = createHash('sha256').update(opts.cwd).digest('hex');
      const target = db.prepare('SELECT 1 FROM joined_coordinators WHERE id=?');
      return openTaskHandoff({
        cleanup: taskCleanup(db),
        costs,
        durations,
        project,
        ...opts,
        ...workers.forProject(project, trust.isTrusted),
        root,
        identity,
        trust,
        hub: coordinatorId,
        joined: (id) => !!target.get(id),
      });
    },
    trials(
      folder: () => string,
      cwd: string,
      blocked: () => boolean,
      codec: () => string,
      notify: () => void,
      overrides: Pick<TrialOptions, 'media' | 'intervalMs' | 'now' | 'predict'> = {},
    ) {
      const target = db.prepare('SELECT 1 FROM joined_coordinators WHERE id=?');
      return openVideoService(root, {
        ...overrides,
        identity,
        trust,
        hub: coordinatorId,
        folder,
        privatePaths: [root, cwd],
        blocked,
        codec,
        notify,
        joined: (id) => !!target.get(id),
      });
    },
    snippets(folder: () => string, cwd: string, blocked: () => boolean, now = Date.now) {
      const target = db.prepare('SELECT 1 FROM joined_coordinators WHERE id=?');
      return openSnippetService({
        identity,
        trust,
        hub: coordinatorId,
        folder,
        privatePaths: [root, cwd],
        blocked,
        now,
        joined: (id) => !!target.get(id),
      });
    },
    request,
    report(target: string, capabilities: Capabilities, activity: MachineActivity): SignedEnvelope {
      // Reserve the counter before signing. A crash may skip a value but can never reuse one.
      if (!z.uuid().safeParse(target).success) throw Error('Invalid coordinator.');
      const result = db
        .prepare(
          `UPDATE device_identity SET counter=counter+1
        WHERE singleton=1 AND counter<9007199254740991
        AND EXISTS(SELECT 1 FROM joined_coordinators WHERE id=?)
        RETURNING counter`,
        )
        .get(target);
      if (!result) throw Error('Join this coordinator before reporting.');
      return signCapabilityReport(identity, {
        coordinatorId: target,
        counter: Number(result.counter),
        capabilities,
        activity,
      });
    },
    accept(value: unknown): boolean {
      return trust.acceptReport(value).ok;
    },
    // A folder writer may replace only a prior report signed by this identity
    // for this recipient. Verification does not accept or replay the report.
    owns(value: unknown, target: string): boolean {
      const parsed = envelope.safeParse(value);
      if (!parsed.success) return false;
      try {
        const { payload, signature } = parsed.data;
        const body = JSON.parse(payload);
        return (
          body.v === 1 &&
          body.coordinatorId === target &&
          body.deviceId === identity.deviceId &&
          verify(
            null,
            Buffer.from('hive/capability-report/v1\n' + payload),
            publicKey,
            Buffer.from(signature, 'base64url'),
          )
        );
      } catch {
        return false;
      }
    },
    close() {
      try {
        trust.close();
      } finally {
        db.close();
      }
    },
  };
}

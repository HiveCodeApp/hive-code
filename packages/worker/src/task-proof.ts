import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Provider } from '../../contracts/src/index.ts';
import type { Ticket } from './task-leases.ts';

const device = z
  .string()
  .refine((s) => s.length === 43 && Buffer.from(s, 'base64url').toString('base64url') === s);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const sequence = z.int().positive();
const unicode = /^[^\p{Surrogate}]*$/u;

export const reservationSchema = z.strictObject({
  transfer: z.string().regex(/^[0-9a-f]{32}$/),
  worker: device,
  leaseId: sha256,
  generation: sequence,
});
const ticketSchema = reservationSchema.extend({ fence: sequence });
export const taskTeamSchema = z
  .strictObject({ lead: z.uuid(), round: z.uuid(), child: z.uuid(), ask: z.boolean() })
  .refine(({ lead, round, child }) => new Set([lead, round, child].map((id) => id.toLowerCase())).size === 3);
export type TaskTeam = z.infer<typeof taskTeamSchema>;
// Optional requirements negotiated for an automatic move. Preserve request
// hashes byte for byte for all existing manual and capacity-only transfers.
export const taskRouteSchema = z
  .strictObject({
    faster: z.enum(['cpu', 'gpu']).optional(),
    projectCheckedAt: sequence.optional(),
  })
  .refine((route) => !!route.faster || route.projectCheckedAt !== undefined);
export type TaskRoute = z.infer<typeof taskRouteSchema>;
const details = {
  coordinator: device,
  coordinatorHub: z.uuid(),
  workerHub: z.uuid(),
  revision: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  provider: z.enum(['demo', 'codex', 'claude']),
  team: taskTeamSchema.optional(),
};
const requestSchema = z.strictObject({
  ...details,
  prompt: z.string().min(1).max(32000).regex(unicode),
  compute: z.enum(['cpu', 'auto', 'gpu']),
  automatic: z.literal(true).optional(),
  route: taskRouteSchema.optional(),
});
export const taskProofSchema = ticketSchema
  .extend({ ...details, requestHash: sha256 })
  .refine((p) => p.worker !== p.coordinator);

type Authority = Ticket & {
  coordinator: string;
  coordinatorHub: string;
  workerHub: string;
  revision: string;
  provider: Provider;
  team?: TaskTeam;
};
export type TaskProof = Authority & { requestHash: string };

// Both peers hash the same ordered fields regardless of JSON property order.
function fields(p: Authority) {
  return [
    p.transfer,
    p.worker,
    p.leaseId,
    p.generation,
    p.fence,
    p.coordinator,
    p.coordinatorHub,
    p.workerHub,
    p.revision,
    p.provider,
    ...(p.team ? [p.team.lead, p.team.round, p.team.child, p.team.ask] : []),
  ];
}

// Keep single-task bytes stable. Both hashes bind the team independently so
// copying an old request hash cannot move its delivery into another round.
function hash(kind: 'request' | 'result', authority: Authority, rest: (string | boolean)[]) {
  const domain = (authority.team ? 'hive/task/team/' : 'hive/task/') + kind + '/v1\n';
  const values = [...fields(authority), ...rest];
  return createHash('sha256').update(domain).update(JSON.stringify(values)).digest('hex');
}

export function makeTaskProof(ticket: Ticket, data: z.infer<typeof requestSchema>): TaskProof {
  const claim = ticketSchema.safeParse(ticket);
  const request = requestSchema.safeParse(data);
  if (!claim.success || !request.success || claim.data.worker === request.data.coordinator)
    throw Error('Invalid task proof.');
  const { prompt, compute, automatic, team, route, ...agreed } = request.data;
  if (route && (!automatic || team)) throw Error('Invalid task proof.');
  const authority = { ...claim.data, ...agreed, ...(team && { team }) };
  return {
    ...authority,
    requestHash: hash('request', authority, [
      compute,
      automatic ?? false,
      prompt,
      ...(route ? ['route-v1', route.faster ?? '', String(route.projectCheckedAt ?? '')] : []),
    ]),
  };
}

const bodySchema = z.strictObject({
  proof: taskProofSchema,
  use: z.enum(['cpu', 'gpu']),
  text: z.string().min(1).max(24000).regex(unicode),
});
const resultSchema = bodySchema.extend({ digest: sha256 });
export type TaskResult = { proof: TaskProof; use: 'cpu' | 'gpu'; text: string; digest: string };

function digest({ proof, use, text }: z.infer<typeof bodySchema>) {
  return hash('result', proof, [proof.requestHash, use, text]);
}

export function taskResult(proof: TaskProof, use: 'cpu' | 'gpu', text: string): TaskResult {
  const body = bodySchema.safeParse({ proof, use, text });
  if (!body.success) throw Error('Invalid task result.');
  return { ...body.data, digest: digest(body.data) };
}

/**
 * Only check results opened by the authenticated task channel. The digest binds
 * the delivery to the locally reconstructed request. The channel verifies the
 * signer and the coordinator must still check the live lease before accepting.
 */
export function verifyTaskResult(expected: TaskProof, value: unknown): TaskResult {
  const local = taskProofSchema.safeParse(expected);
  const result = resultSchema.safeParse(value);
  if (
    !local.success ||
    !result.success ||
    !isDeepStrictEqual(local.data, result.data.proof) ||
    digest(result.data) !== result.data.digest
  )
    throw Error('Invalid task result.');
  return result.data;
}

import { z } from 'zod';
import { routingScopes } from './task-placement.ts';
import { providers } from './index.ts';

const transfer = z.string().regex(/^[0-9a-f]{32}$/);
const code = z.string().regex(/^[0-9a-f]{12}$/);
const peer = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const account = {
  peer,
  provider: z.enum(providers),
  accountId: z.uuid().optional(),
};
export type UncertainTask = { transfer: string; worker: string; createdAt: number; thread?: string };
export const taskAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('abandon'), transfer, inspected: z.literal(true) }),
  z.strictObject({ kind: z.literal('getReply'), transfer, code }),
  z.strictObject({ kind: z.literal('offerReply'), transfer }),
  z.strictObject({ kind: z.literal('placement'), id: peer, enabled: z.boolean() }),
  z.strictObject({
    kind: z.literal('scope'),
    id: peer,
    previous: z.enum(routingScopes),
    scope: z.enum(routingScopes),
  }),
  z.strictObject({ kind: z.literal('allow'), ...account }),
  z.strictObject({
    kind: z.literal('send'),
    automatic: z.literal(true).optional(),
    team: z.strictObject({ lead: z.uuid(), round: z.uuid() }).optional(),
    ...account,
    code,
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(32000)
      .regex(/^[^\p{Surrogate}]*$/u),
    compute: z.enum(['auto', 'cpu', 'gpu']),
  }),
  z.strictObject({ kind: z.enum(['stop', 'dismiss']), run: z.uuid() }),
]);
export type TaskAction = z.infer<typeof taskAction>;
export type TaskState = {
  run: string;
  peer: string;
  role: 'sender' | 'worker';
  phase: 'waiting' | 'connecting' | 'running' | 'done' | 'failed';
  message: string;
  thread?: string;
  expiresAt?: number;
  recovery?: { transfer: string; code?: string };
};

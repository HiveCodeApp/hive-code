import type { ComputeHost } from '../../worker/src/compute-fit.ts';
import { z } from 'zod';
import { command, permissionMode } from './index.ts';
import { computerId } from './computers.ts';
import { hostProjectId } from './host-projects.ts';

// Where a new chat runs. Hive chooses once, when the chat starts. After that the
// chat stays until the owner moves it.

export const placementAccount = z.object({
  id: z.uuid(),
  provider: z.enum(['claude', 'codex']),
  email: z.string().optional(),
  /** Billed per token. Never the same account as a plan with the same email. */
  billing: z.literal('api').optional(),
});

/** GET /api/placement: what a host can take on now. Only the owner's desktop asks. */
export const hostCapacity = z.object({
  /** Connected accounts. The email tells which accounts on two hosts are the same one. */
  accounts: z.array(placementAccount),
  projects: z
    .array(
      z.object({
        id: hostProjectId,
        name: z.string(),
        repo: z.string().optional(),
        /** Its chats are kept on that computer. */
        shared: z.literal(false).optional(),
      }),
    )
    .max(10000),
  /** Why a new turn would wait, such as a busy processor. Null when it could start now. */
  busy: z.string().nullable(),
  running: z.number(),
  limit: z.number(),
  gpu: z.boolean(),
  /**
   * The host's live resources and GPU checks, for Auto to send GPU work where a GPU
   * is free. Older hosts leave it out.
   */
  compute: z.custom<ComputeHost>((value) => !!value && typeof value === 'object').optional(),
});
export type HostCapacity = z.infer<typeof hostCapacity>;

const createCommand = command.refine((value) => value.kind === 'create', 'Only new chats can be placed.');

/** `auto`, or the computer the owner chose. */
export const startRequest = z.strictObject({
  kind: z.literal('start'),
  key: z.uuidv4(),
  source: computerId,
  scope: z.uuid(),
  permission: permissionMode,
  /** Identities selected in the composer, including reviewers. */
  accounts: z.array(placementAccount),
  /** Confirm the Hive homes the owner saw, even if an SSH address is reassigned. */
  destinations: z.array(z.strictObject({ computer: computerId, host: z.uuid() })).max(17),
  computer: z.union([z.literal('auto'), computerId]),
  /** Where the page is now. Hive finds the same project elsewhere by its repository. */
  project: z.strictObject({
    id: hostProjectId,
    name: z.string().max(255),
    repo: z.string().max(200).optional(),
  }),
  command: createCommand,
});
export type StartRequest = z.infer<typeof startRequest>;

/** Include every agent, without transferring unrelated accounts or private profile data. */
export function placementIdentities(command: StartRequest['command'], accounts: HostCapacity['accounts']) {
  if (command.kind !== 'create' || (command.reviewAccountId && !command.peer)) return;
  const selected: HostCapacity['accounts'] = [];
  for (const { provider, accountId } of [
    command,
    ...(command.reviewers ?? []),
    ...(command.peer ? [{ provider: command.peer, accountId: command.reviewAccountId }] : []),
  ]) {
    if (provider === 'demo' && !accountId) continue;
    const matches = accounts.filter((a) => a.id === accountId && a.provider === provider);
    if (matches.length !== 1 || !matches[0].email?.trim()) return;
    const identity = placementAccount.safeParse(matches[0]);
    if (!identity.success) return;
    if (!selected.some((a) => a.id === accountId)) selected.push(identity.data);
  }
  return selected;
}

export const startReply = z.union([
  /** The best place is the page's own computer and project. It sends the chat itself, as always. */
  z.strictObject({ key: z.uuidv4(), ok: z.literal(true), here: z.literal(true), why: z.string() }),
  /** The renderer can follow once it has saved any newer work. */
  z.strictObject({
    key: z.uuidv4(),
    ok: z.literal(true),
    here: z.literal(false),
    computer: computerId,
    project: hostProjectId,
    thread: z.uuid(),
    why: z.string(),
  }),
  /** An unconfirmed delivery requires review before the owner can send again. */
  z.strictObject({
    key: z.uuidv4().optional(),
    ok: z.literal(false),
    reason: z.string(),
    uncertain: z.literal(true).optional(),
  }),
]);
export type StartReply = z.infer<typeof startReply>;

import { z } from 'zod';
import { command } from './index.ts';

// Where a new chat runs. Hive chooses once, when the chat starts. After that the
// chat stays until the owner moves it.

/** GET /api/placement: what a host can take on now. Only the owner's desktop asks. */
export const hostCapacity = z.object({
  /** Connected accounts. The email tells which accounts on two hosts are the same one. */
  accounts: z.array(
    z.object({
      id: z.uuid(),
      provider: z.enum(['claude', 'codex']),
      email: z.string().optional(),
      /** Billed per token. Never the same account as a plan with the same email. */
      billing: z.literal('api').optional(),
    }),
  ),
  projects: z
    .array(
      z.object({
        id: z.string(),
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
});
export type HostCapacity = z.infer<typeof hostCapacity>;

const createCommand = command.refine((value) => value.kind === 'create', 'Only new chats can be placed.');

/** `auto`, or the computer the owner chose. */
export const startRequest = z.strictObject({
  kind: z.literal('start'),
  computer: z.union([z.literal(['auto', 'local']), z.string().regex(/^[a-f0-9]{16}$/)]),
  /** Where the page is now. Hive finds the same project elsewhere by its repository. */
  project: z.strictObject({
    id: z.string().max(100),
    name: z.string().max(255),
    repo: z.string().max(200).optional(),
  }),
  command: createCommand,
});
export type StartRequest = z.infer<typeof startRequest>;

export type StartReply =
  /** The best place is the page's own computer and project. It sends the chat itself, as always. */
  | { ok: true; here: true; why: string }
  /** The chat started there, and the window is opening it. */
  | { ok: true; here: false; computer: string; thread: string; why: string }
  /** Nothing was sent. */
  | { ok: false; reason: string };

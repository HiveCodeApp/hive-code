import { z } from 'zod';
import { attachmentBytes } from './attachments.ts';
import { hostProjectId } from './host-projects.ts';
import type { Provider, Thread, Work } from './index.ts';

// Every Hive host keeps readable copies of the chats on the owner's other hosts.
// A chat has exactly one owning host, which is the only one that runs it. The
// desktop connects to both and carries the changes, because a server usually
// can't reach a PC. Every route needs an owner session and none is tied to a project.
//
// GET  /api/library/manifest[?not=<etag>]   LibraryManifest, or 304 when it is still that one
// POST /api/library/offer                   LibraryManifest in, LibraryWants out
// POST /api/library/superseded              supersededReport in. Those chats stop running here
// GET  /api/library/copy/<host>/<thread>    ThreadCopy: this host's own chat, or one held for <host>
// POST /api/library/copy?host=<host>        ThreadCopy in, CopyStored out
// GET  /api/library/attachment/<host>/<thread>/<file>   the bytes, for the same two cases
// POST /api/library/attachment/<host>/<thread>/<file>   the bytes
// GET  /api/library/checkpoint/<host>/<thread>?have=<commit>,…   a Git bundle of an own chat's files
// POST /api/library/checkpoint/<host>/<thread>          the bundle
// GET  /api/library/share/<project>         { shared }
// POST /api/library/share/<project>         shareRequest
//
// `<host>` in a POST is the host the caller got it from. JSON is `application/json`,
// and files and bundles are `application/octet-stream`.

export const libraryPrefix = '/api/library/';

/** What one host accepts from another. Anything larger is refused, never cut. */
export const libraryLimits = {
  entries: 20000,
  /** An offer or another list. */
  list: 8 * 1024 * 1024,
  /** One chat with its team, as JSON. A larger chat isn't offered. */
  copy: 64 * 1024 * 1024,
  attachment: attachmentBytes,
  bundle: 512 * 1024 * 1024,
  /** A larger file is left out of a checkpoint, which names it. */
  file: 25 * 1024 * 1024,
  have: 64,
} as const;

// They become file and ref names, so only one spelling is accepted.
const uuid = z.uuid().lowercase();
export const hostId = uuid;
const threadId = uuid;
const commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const epoch = z.int().nonnegative();

/** How hosts recognise one project. Paths never leave their computer. */
export type SharedProject = {
  /** The project's ID on its own host, so a click can open it there. */
  id: string;
  name: string;
  /** `owner/repo`. Projects with the same one are the same project. */
  repo?: string;
};

const id = z.string().min(1).max(100);
const text = z.string().max(libraryLimits.copy);
const time = z.number().int().nonnegative().max(8640000000000000);
const provider = z.enum(['demo', 'codex', 'claude']);
// A detail in a form this version doesn't know is left out. It never holds back the chat.
const detail = <T extends z.ZodType>(type: T) => type.optional().catch(undefined);
const flag = detail(z.literal(true));
const name = z.string().min(1).max(255);

const files = detail(
  z
    .array(
      z.object({
        id: uuid,
        name,
        marker: z.string().max(64),
        type: z.string().max(100),
        size: z.int().positive().max(attachmentBytes),
      }),
    )
    .max(8),
);
const message = z.object({
  id,
  at: time,
  role: z.enum(['user', 'assistant', 'system']),
  text,
  provider: detail(provider),
  model: detail(name),
  verdict: flag,
  took: detail(z.array(z.string().regex(/^[a-f0-9]{16}$/)).max(10000)),
  attachments: files,
  agent: detail(
    z.object({
      id: z.string().max(255),
      turn: z.string().max(255),
      name: detail(z.string().max(1000)),
      role: detail(z.enum(['user', 'assistant'])),
      item: detail(z.string().max(255)),
      state: detail(z.enum(['finished', 'failed', 'stopped'])),
    }),
  ),
});
const slot = z.int().min(1).max(32);
/** The same account has the same mark on every computer. It says nothing about whose it is. */
const mark = detail(z.string().regex(/^[a-f0-9]{16}$/));
const report = z.object({ slot, text });
const work = z.object({
  id,
  prompt: text,
  kind: z.enum(['chat', 'plan', 'summary', 'review']),
  at: time,
  attachments: files,
  compute: detail(z.enum(['auto', 'cpu', 'gpu'])),
  requireAsk: flag,
  /** An account decision on the original host still needs the owner's review. */
  reviewAccount: flag,
  wake: detail(z.string().max(10000)),
  teamReports: detail(text),
  prerequisiteReport: detail(z.union([report, z.array(report).max(32)])),
  progress: detail(z.object({ iteration: z.int(), last: z.string(), repeats: z.int(), unclear: z.int() })),
  suggestTitle: flag,
  /** It had begun, and goes on from this message. `ask` keeps its stricter permission. */
  begun: detail(
    z.object({ from: z.int().nonnegative(), startedAt: detail(time), ask: flag, decision: flag }),
  ),
});
export type CarriedWork = Work & {
  reviewAccount?: true;
  begun?: { from: number; startedAt?: number; ask?: true; decision?: true };
};
/** What another computer needs to go on with a chat, beyond what the owner reads in the copy. */
export type CarriedThread = Omit<Thread, 'queue' | 'preparing'> & {
  queue: CarriedWork[];
  preparing?: CarriedWork;
  /** The status on its own computer, when the copy shows another one. */
  state?: 'waiting';
  /** The turn that was in progress when the copy was made. */
  turn?: CarriedWork;
  /** Marks of the accounts it uses, in the order of `reviewers` for `team`. */
  account?: string;
  resultAccount?: string;
  team?: { provider: Provider; account?: string }[];
  /** It leaves the owner's personal notes out, and must keep doing so. */
  skipsPersonal?: true;
  /** It has a specialist's limits, which only its own computer knows. It can't be continued elsewhere. */
  specialist?: true;
};

/**
 * The parts of a chat that travel. Both sides read through this list, so a field
 * added to `Thread` stays on its computer until it is added here too.
 */
const copiedThread = z.object({
  id: threadId,
  parent: threadId.optional(),
  children: z.array(threadId).max(10000),
  title: z.string().max(1000),
  provider,
  model: detail(name),
  effort: detail(name),
  reportedModel: detail(name),
  reportedEffort: detail(name),
  contextUsage: detail(
    z.object({ used: z.number().nonnegative(), limit: detail(z.number().positive()), model: detail(name) }),
  ),
  compactedAt: detail(time),
  peer: detail(provider),
  chatMode: detail(z.enum(['normal', 'review', 'swarm', 'zerg', 'persistent'])),
  goalPaused: flag,
  workingSwarm: flag,
  delegate: flag,
  delegatedSlots: detail(z.array(slot).max(32)),
  swarmWorker: flag,
  separateWorkers: flag,
  isolated: detail(z.boolean()),
  scratch: flag,
  retired: detail(z.boolean()),
  reviewers: detail(
    z
      .array(
        z.object({
          provider,
          model: detail(name),
          focus: z.string().max(1000),
          after: detail(z.union([slot, z.array(slot).max(32)])),
        }),
      )
      .max(32),
  ),
  lastReviewBatch: detail(z.array(threadId).max(1000)),
  focus: detail(z.string().max(1000)),
  reviewResult: detail(text),
  settled: detail(z.boolean()),
  pinned: flag,
  snoozedUntil: detail(time),
  created: time,
  updated: time,
  activityAt: detail(time),
  // Never `running`, `waiting` or `approval`, because nothing here can be answered or stopped.
  status: z.enum(['queued', 'sleeping', 'idle', 'stopped', 'blocked', 'failed', 'interrupted']),
  reason: detail(z.string().max(10000)),
  wakeAt: detail(time),
  waitFor: detail(threadId),
  continueAsk: flag,
  messages: z.array(message).max(1000000),
  queue: z.array(work).max(1000),
  turn: detail(work),
  preparing: detail(work),
  state: detail(z.literal('waiting')),
  account: mark,
  resultAccount: mark,
  team: detail(z.array(z.object({ provider, account: mark })).max(32)),
  skipsPersonal: flag,
  specialist: flag,
  reviewBatch: detail(z.array(threadId).max(1000)),
  prerequisite: detail(z.union([threadId, z.array(threadId).max(32)])),
  delegatedBrief: detail(text),
  schedule: detail(
    z.object({
      prompt: text,
      at: time,
      attachments: files,
      compute: detail(z.enum(['auto', 'cpu', 'gpu'])),
      every: detail(z.number().int().positive()),
      timeZone: detail(z.string().max(96)),
      weekly: detail(z.boolean()),
      remaining: detail(z.int().positive()),
      paused: flag,
      requireAsk: flag,
    }),
  ),
});

/**
 * One chat with its team, as the owning host last saved it. Provider sessions,
 * accounts, live approvals and key requests are left out, and text is redacted
 * as it is in the sidebar and in backups.
 */
export type ThreadCopy = {
  version: 1;
  host: string;
  /** Goes up each time the chat moves. The highest one is the owner. */
  epoch: number;
  /** When the owning host made this copy. */
  at: number;
  project: SharedProject;
  /** The lead first, then its agents. */
  family: CarriedThread[];
};

export const threadCopy = z.strictObject({
  version: z.literal(1),
  host: hostId,
  epoch,
  at: time,
  project: z.strictObject({
    id: hostProjectId,
    name,
    repo: z
      .string()
      .regex(/^[a-z0-9][\w-]{0,38}\/[\w.-]{1,100}$/i)
      .optional(),
  }),
  family: z
    .array(copiedThread)
    .min(1)
    .max(1000)
    .refine(([lead, ...team]) => {
      if (!lead) return false;
      const ids = new Set([lead.id]);
      // Each agent comes after the one it belongs to, so the chain always ends at the lead.
      for (const t of team) {
        if (!t.parent || !ids.has(t.parent) || ids.has(t.id)) return false;
        ids.add(t.id);
      }
      return !lead.parent && [lead, ...team].every((t) => t.children.every((child) => ids.has(child)));
    }),
}) satisfies z.ZodType<ThreadCopy>;

/** `hash` covers the copy without `at`. `checkpoint` is the commit that holds its files, if any. */
export type LibraryEntry = { id: string; epoch: number; hash: string; checkpoint?: string };

const entry = z.strictObject({
  id: threadId,
  epoch,
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  checkpoint: commit.optional(),
});

/** GET /api/library/manifest: everything this host owns and shares. POST /api/library/offer: the same from another host. */
export const libraryManifest = z.strictObject({
  host: hostId,
  name: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u),
  /** The most recently used first. */
  entries: z
    .array(entry)
    .max(libraryLimits.entries)
    .refine((entries) => new Set(entries.map((e) => e.id)).size === entries.length),
});
export type LibraryManifest = z.infer<typeof libraryManifest>;

const superseded = z.strictObject({ id: threadId, host: hostId, epoch });
export const supersededChats = z.array(superseded).max(libraryLimits.entries);
/**
 * POST /api/library/superseded. `confirmed` is set by the desktop when its own host took
 * the chat over. Without it only another computer says so, and nothing here is removed.
 */
export const supersededReport = z
  .array(superseded.extend({ confirmed: z.literal(true).optional() }))
  .max(libraryLimits.entries);
const missingFile = z.strictObject({ thread: threadId, id: uuid });

/**
 * The answer to an offer. Chats missing from the offer are dropped. The sender
 * then puts each wanted copy with POST /api/library/copy, each attachment, and
 * each checkpoint with POST /api/library/checkpoint/<host>/<thread>.
 */
export const libraryWants = z.strictObject({
  copies: z.array(threadId).max(libraryLimits.entries),
  /** Files that copies stored here mention and that haven't arrived. */
  attachments: z.array(missingFile).max(1000),
  /** Some at a time. Offer again for the rest. `have` names commits the bundle can leave out. */
  checkpoints: z
    .array(z.strictObject({ id: threadId, commit, have: z.array(commit).max(libraryLimits.have) }))
    .max(1000),
  /** Offered chats that another host now owns with a higher epoch. The offering host must not run them. */
  superseded: supersededChats,
  /** How many copies this offer removed. */
  dropped: z.int().nonnegative(),
});
export type LibraryWants = z.infer<typeof libraryWants>;

export const copyStored = z.strictObject({ attachments: libraryWants.shape.attachments });
export type CopyStored = z.infer<typeof copyStored>;

/** A chat from another host in this host's sidebar. */
export type CopiedThread = {
  host: string;
  /** The name of the computer it is on. */
  computer: string;
  /** When this copy was last known to be current. */
  seen: number;
};

/** Kept on one computer: its chats are never offered to another one. */
export const shareRequest = z.strictObject({ shared: z.boolean() });

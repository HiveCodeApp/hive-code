import { z } from 'zod';
import type { Thread } from './index.ts';

// Every Hive host keeps readable copies of the chats on the owner's other hosts.
// A chat has exactly one owning host, which is the only one that runs it. The
// desktop connects to both and carries the changes, because a server usually
// can't reach a PC. Every route needs an owner session and none is tied to a project.

export const hostId = z.uuid();
const threadId = z.uuid();

/** How hosts recognise one project. Paths never leave their computer. */
export type SharedProject = {
  /** The project's ID on its own host, so a click can open it there. */
  id: string;
  name: string;
  /** `owner/repo`. Projects with the same one are the same project. */
  repo?: string;
};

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
  family: Thread[];
};

/** `hash` covers the copy without `at`. `checkpoint` is the commit that holds its files, if any. */
export type LibraryEntry = { id: string; epoch: number; hash: string; checkpoint?: string };

const entry = z.strictObject({
  id: threadId,
  epoch: z.int().nonnegative(),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  checkpoint: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
    .optional(),
});

/** GET /api/library/manifest: everything this host owns and shares. POST /api/library/offer: the same from another host. */
export const libraryManifest = z.strictObject({
  host: hostId,
  name: z.string().min(1).max(255),
  entries: z.array(entry).max(20000),
});
export type LibraryManifest = z.infer<typeof libraryManifest>;

/**
 * The answer to an offer. Chats missing from the offer are dropped. The sender
 * then puts each wanted copy with POST /api/library/copy and each checkpoint
 * with POST /api/library/checkpoint/<host>/<thread>.
 */
export type LibraryWants = {
  copies: string[];
  checkpoints: { id: string; commit: string; have: string[] }[];
  /** Offered chats that another host now owns with a higher epoch. The offering host must not run them. */
  superseded: { id: string; host: string; epoch: number }[];
};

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

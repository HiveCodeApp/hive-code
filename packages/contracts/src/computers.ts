import { z } from 'zod';
import { hostProjectId } from './host-projects.ts';

// The desktop app can work on this PC or on another computer running Hive,
// such as an always-on server. It reaches the other one over the owner's own SSH.

/** This PC. Another computer has an ID the desktop made when it was added. */
export const thisComputer = 'local';
export const computerId = z.union([z.literal(thisComputer), z.string().regex(/^[a-f0-9]{16}$/)]);

/** Changes whenever the contracts do, so both sides know they speak the same language. */
export type HostInfo = {
  /** Stable for one Hive home. Chats name the host that owns them. */
  host: string;
  /** The computer's name. */
  name: string;
  /** A fingerprint of the API. `dev` when run from source. */
  api: string;
  /** Build number, or 0 when built from source. */
  build: number;
  /** It runs as an always-on service that can be updated in place. */
  service: boolean;
};
/** GET /api/host-info. The counts cover every project: turns in progress or queued, and threads that need the owner. */
export type HostStatus = HostInfo & { working: number; waiting: number };

export type ComputerPhase =
  | 'connected'
  // First attempt, or trying again after the connection dropped.
  | 'connecting'
  | 'reconnecting'
  // Waiting before the next attempt. `detail` says why.
  | 'offline'
  // SSH works and Hive isn't installed there, or is stopped.
  | 'setup'
  // Hive there speaks an older API. Nothing can be opened until it is updated.
  | 'update'
  // Hive there is newer than this app.
  | 'outdated'
  // Being installed, updated or restarted.
  | 'working';

export type Computer = {
  id: string;
  name: string;
  /** SSH destination, such as `user@server` or a name from the SSH config. Absent for this PC. */
  address?: string;
  /** The host ID from HostInfo, once known. */
  host?: string;
  phase: ComputerPhase;
  /** One plain sentence about the phase, with what to do. Never contains a key. */
  detail?: string;
  /** The window shows this computer now. */
  current: boolean;
  /** Turns in progress and threads that need the owner, over all its projects. */
  working: number;
  waiting: number;
  /** A newer Hive can be installed there without being required. */
  updateReady?: true;
};

export type Computers = {
  computers: Computer[];
  /** Where Hive opens and where new chats start. */
  preferred: string;
  /** Servers the app installed follow each app update by themselves. Absent in older apps. */
  autoUpdate?: boolean;
  /** Chats on their way between two of them, and moves that failed. Absent when there are none. */
  moves?: import('./moves.ts').ChatMove[];
};

const address = z
  .string()
  .trim()
  .min(1)
  .max(255)
  // It becomes one SSH argument, so it can never start an option or hold a space.
  .regex(/^(?!-)[\w.@:%[\]-]+$/);

export const computerRequest = z.discriminatedUnion('kind', [
  // Shows that computer in this window, with a project and thread when given.
  z.strictObject({
    kind: z.literal('open'),
    id: computerId,
    project: hostProjectId.optional(),
    thread: z.uuid().optional(),
  }),
  z.strictObject({ kind: z.literal('prefer'), id: computerId }),
  // Whether servers the app installed follow each app update by themselves.
  z.strictObject({ kind: z.literal('auto-update'), on: z.boolean() }),
  // Looks the server up and returns its key fingerprint for the owner to confirm. Saves nothing.
  z.strictObject({ kind: z.literal('check'), address }),
  z.strictObject({
    kind: z.literal('add'),
    address,
    name: z.string().trim().min(1).max(64),
    // What `check` returned. The connection is refused if the server shows another key.
    fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/),
  }),
  z.strictObject({ kind: z.literal('rename'), id: computerId, name: z.string().trim().min(1).max(64) }),
  // Forgets the connection. Nothing on the other computer changes.
  z.strictObject({ kind: z.literal('remove'), id: computerId }),
  z.strictObject({ kind: z.literal('retry'), id: computerId }),
  // Opens the provider's sign-in for this account in a terminal on that computer.
  z.strictObject({ kind: z.literal('sign-in'), id: computerId, account: z.uuid() }),
  // Installs or updates Hive there. Unfinished turns are saved and continue afterwards.
  z.strictObject({ kind: z.literal('install'), id: computerId }),
]);
export type ComputerRequest = z.infer<typeof computerRequest>;

export type ComputerReply =
  | { ok: true; fingerprint?: string; id?: string }
  /** A refusal in plain words. */
  | { ok: false; reason: string }
  /** Only for `move`. `from` can't be reached, and `to` has a copy from this time to continue from. */
  | { ok: false; reason: string; copy: number; confirmation: string };

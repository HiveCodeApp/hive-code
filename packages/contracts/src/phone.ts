import { z } from 'zod';
import { hostProjectId } from './host-projects.ts';
import type { Message, Provider, Thread } from './index.ts';

// This is a separate, intentionally small protocol. Adding an owner command to
// the desktop must never make it available to a paired controller.
const id = z.uuid();
const prompt = z.string().trim().min(1).max(16000);
const stamp = z.string().regex(/^[\w-]{43}$/);
export const phoneCommand = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('create'),
    provider: z.enum(['codex', 'claude', 'demo']),
    accountId: id.optional(),
    chatMode: z.literal('swarm').optional(),
    prompt,
    stamp,
    /** Needed from a phone that can use every project. */
    project: hostProjectId.optional(),
  }),
  z.strictObject({ kind: z.literal('send'), id, prompt, mode: z.enum(['queue', 'steer']), stamp }),
  z.strictObject({ kind: z.literal('stop'), id, stamp }),
  z.strictObject({ kind: z.literal('decide'), id, approval: id, accept: z.boolean() }),
]);
export const phoneAction = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('voice'),
    offer: id,
    index: z.number().int().min(0).max(7),
    final: z.boolean(),
    audio: z.string().min(4).max(120000),
  }),
  z.strictObject({ kind: z.literal('discardVoice'), offer: id }),
  z.strictObject({ kind: z.literal('state'), selected: id.optional(), cursor: stamp.optional() }),
  z.strictObject({
    kind: z.literal('changes'),
    id,
    project: hostProjectId.optional(),
    file: z.string().min(1).max(4096).optional(),
  }),
  z.strictObject({ kind: z.literal('alerts'), token: z.string().max(512).nullable() }),
  z.strictObject({ kind: z.literal('receipt'), key: id }),
  // Starts a saved project's agents, queue and schedules on the computer.
  z.strictObject({ kind: z.literal('open'), project: hostProjectId }),
  z.strictObject({ kind: z.literal('command'), key: id, command: phoneCommand }),
]);

export type PhoneCommand = z.infer<typeof phoneCommand>;
export type PhoneAccount = {
  id?: string;
  label: string;
  provider: Provider;
  stamp: string;
  swarmStamp: string;
};
export type PhoneThread = Pick<Thread, 'id' | 'status' | 'provider' | 'parent' | 'updated' | 'title'> & {
  model?: string;
  chatMode?: Thread['chatMode'];
  agents?: number;
  queued: number;
  question: boolean;
  /** Only for a phone that can use every project. */
  project?: string;
};
export type PhoneProjectRow = {
  id: string;
  name: string;
  /** Closed projects are listed only for a Control phone. */
  open: boolean;
  writeFailed?: true;
  working: number;
  waiting: number;
};
export type PhoneDetail = PhoneThread & {
  restricted?: 'ask' | 'read-only';
  team?: PhoneThread[];
  messages: Pick<Message, 'role' | 'text' | 'id' | 'at' | 'provider' | 'model'>[];
  truncated: boolean;
  approval?: { id: string; text: string };
  destination?: string;
  queue?: string;
  steer?: string;
  stop?: string;
  schedule: boolean;
  workspace: 'isolated' | 'project' | 'scratch';
  permission: import('./index.ts').PermissionMode;
  reason?: string;
  account?: string;
};
export type PhoneSnapshot = {
  /** One foreground, owner-offered transcription on the paired computer. */
  voice?: string;
  cursor: string;
  alerts: { enabled: boolean; subscribed: boolean };
  permission: import('./index.ts').PermissionMode;
  draining: boolean;
  writeFailed?: true;
  accounts: PhoneAccount[];
  threads: PhoneThread[];
  total: number;
  /** Only for a phone that can use every project. */
  projects?: PhoneProjectRow[];
  detail?: PhoneDetail;
};
export type PhoneChanges = { paths: string[]; patch?: string };

/** GET and POST /api/phones, for the owner. */
export type PhoneOwnerDevice = {
  id: string;
  name: string;
  fingerprint: string;
  role: 'watch' | 'control';
  createdAt: number;
  alerts?: { enabled: boolean; subscribed: boolean };
  /** The only project it can use. Absent for a phone that can use all of them. */
  project?: string;
};
export type PhoneOwnerState = {
  /** What a new phone gets: this project, or every project on this computer. */
  scope: 'project' | 'computer';
  project: string;
  machine: string;
  /** Where a phone opens Hive. */
  path: string;
  /** The private HTTPS address the owner set, such as one from `tailscale serve`. */
  address: string | null;
  invite: { code: string; expiresAt: number; role: 'watch' | 'control' } | null;
  pending: PhoneOwnerDevice | null;
  devices: PhoneOwnerDevice[];
};

/** Only the origin, or undefined when it isn't a plain HTTPS address. */
export function phoneAddress(input: string) {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : 'https://' + text);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return;
  if (!/^\/(?:phone\/?)?$/.test(url.pathname) || !url.hostname.includes('.')) return;
  return url.origin.length <= 255 ? url.origin : undefined;
}

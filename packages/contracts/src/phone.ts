import { z } from 'zod';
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
  z.strictObject({ kind: z.literal('changes'), id, file: z.string().min(1).max(4096).optional() }),
  z.strictObject({ kind: z.literal('alerts'), token: z.string().max(512).nullable() }),
  z.strictObject({ kind: z.literal('receipt'), key: id }),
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
  pairedAgent?: boolean;
  queued: number;
  question: boolean;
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
  workspace: 'peer' | 'isolated' | 'project' | 'scratch';
  permission: 'ask' | 'auto';
  reason?: string;
  account?: string;
};
export type PhoneSnapshot = {
  /** One foreground, owner-offered transcription on the paired computer. */
  voice?: string;
  cursor: string;
  alerts: { enabled: boolean; subscribed: boolean };
  permission: 'ask' | 'auto';
  draining: boolean;
  writeFailed?: true;
  accounts: PhoneAccount[];
  threads: PhoneThread[];
  total: number;
  detail?: PhoneDetail;
};
export type PhoneChanges = { paths: string[]; patch?: string };

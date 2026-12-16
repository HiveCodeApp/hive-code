import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Attachment } from '../../../packages/contracts/src/attachments.ts';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import { threadCopy, type SharedProject, type ThreadCopy } from '../../../packages/contracts/src/library.ts';
import { redact } from '../../../packages/core/src/redact.ts';

// Turns this host's chats into copies another host can keep. `threadCopy` lists
// what travels, so anything it doesn't name is left out here as well.

/** What decides whether a chat changed, without reading its text. */
export type Outline = Pick<Thread, 'id' | 'parent' | 'updated' | 'status' | 'movingTo' | 'activityAt'> & {
  messages: number;
};

const live = new Set<Thread['status']>(['running', 'waiting', 'approval']);
export const working = (status: Thread['status']) => live.has(status);

/** A lead first, then each agent after the one it belongs to. An agent without its lead is left out. */
export function families<T extends { id: string; parent?: string }>(threads: T[]): T[][] {
  const members = new Map<string, T[]>();
  for (const t of threads)
    if (t.parent) {
      const list = members.get(t.parent);
      if (list) list.push(t);
      else members.set(t.parent, [t]);
    }
  return threads
    .filter((t) => !t.parent)
    .map((lead) => {
      const family = [lead];
      const seen = new Set([lead.id]);
      for (const t of family)
        for (const child of members.get(t.id) ?? [])
          if (!seen.has(child.id)) {
            seen.add(child.id);
            family.push(child);
          }
      return family;
    });
}

// Messages of an open project stay in memory and rarely change, so each is cleaned once.
const cleaned = new WeakMap<object, { text: string; clean: string }>();
function clean(message: { text: string }) {
  const known = cleaned.get(message);
  if (known?.text === message.text) return known.clean;
  const result = redact(message.text);
  // Equal text shares its memory with the original.
  const entry = { text: message.text, clean: result === message.text ? message.text : result };
  cleaned.set(message, entry);
  return entry.clean;
}

/**
 * Says what was going on as history. The copy shows what its owner last saved,
 * and offers nothing to answer, stop or retry.
 */
function settled(t: Thread, open: boolean): { status: Thread['status']; note?: string } {
  if (!live.has(t.status)) return { status: t.status };
  // Nothing runs while a project is closed.
  if (!open) return { status: 'interrupted' };
  return {
    status: 'stopped',
    note:
      t.status === 'approval'
        ? 'This chat was waiting for your answer when this copy was made. Answer it on its own computer.'
        : 'This chat was still working when this copy was made. It continues on its own computer.',
  };
}

function shared(t: Thread, family: Set<string>, open: boolean, hide: (text: string) => string): unknown {
  const { status, note } = settled(t, open);
  const messages = t.messages.map((m) => ({
    ...m,
    text: clean(m),
    // Older replies have no provider, and the reader can't tell which one the chat had then.
    ...(m.role === 'assistant' && !m.provider && { provider: t.provider }),
    ...(m.agent && {
      agent: {
        ...m.agent,
        ...(m.agent.name && { name: redact(m.agent.name) }),
        state: m.agent.state === 'running' ? undefined : m.agent.state,
      },
    }),
  }));
  if (note)
    messages.push({
      // The turn's own ID, so one turn never leaves two of these.
      id: t.active?.id ?? t.id,
      at: t.messages.at(-1)?.at ?? t.created,
      role: 'system',
      text: note,
    });
  return {
    ...t,
    title: redact(t.title),
    ...(t.focus && { focus: redact(t.focus) }),
    ...(t.reviewers && { reviewers: t.reviewers.map((r) => ({ ...r, focus: redact(r.focus) })) }),
    ...(t.reviewResult && { reviewResult: redact(t.reviewResult) }),
    children: t.children.filter((id) => family.has(id)),
    status,
    reason: note ?? (t.reason && hide(redact(t.reason))),
    messages,
    queue: t.queue.map((work) => ({
      ...work,
      prompt: redact(work.prompt),
      ...(work.wake && { wake: redact(work.wake) }),
    })),
    ...(t.schedule && { schedule: { ...t.schedule, prompt: redact(t.schedule.prompt) } }),
  };
}

export function makeCopy(
  family: Thread[],
  from: {
    host: string;
    epoch: number;
    at: number;
    project: SharedProject;
    open: boolean;
    /** Folders on this computer, which a reason for a failure can name. */
    paths: string[];
  },
): ThreadCopy {
  const ids = new Set(family.map((t) => t.id));
  const hide = (text: string) =>
    from.paths.reduce((rest, path) => (path ? rest.replaceAll(path, 'the project folder') : rest), text);
  return threadCopy.parse({
    version: 1,
    host: from.host,
    epoch: from.epoch,
    at: from.at,
    project: from.project,
    family: family.map((t) => shared(t, ids, from.open, hide)),
  });
}

/** Both sides get the same one, because both read the copy through `threadCopy`. */
export function copyHash({ at: _, ...copy }: ThreadCopy) {
  return createHash('sha256').update(JSON.stringify(copy)).digest('hex');
}

/** Every file the chat mentions, once. */
export function copyFiles(copy: Pick<ThreadCopy, 'family'>): Attachment[] {
  const found = new Map<string, Attachment>();
  for (const t of copy.family)
    for (const item of [...t.messages, ...t.queue, t.schedule])
      for (const file of item?.attachments ?? []) if (!found.has(file.id)) found.set(file.id, file);
  return [...found.values()];
}

/** Reads a closed project. Nothing in it can change, and no engine starts. */
export function closedChats<T>(
  file: string,
  read: (db: {
    outlines(): Outline[];
    threads(ids: string[]): Thread[];
    attachment(id: string): Uint8Array | undefined;
  }) => T,
): T {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=500; PRAGMA trusted_schema=OFF;');
    return read({
      outlines: () =>
        db
          .prepare(
            `SELECT id, json_array_length(data, '$.messages') AS messages,
                    json_extract(data, '$.parent', '$.updated', '$.status', '$.movingTo', '$.activityAt') AS fields
             FROM threads`,
          )
          .all()
          .map((row) => {
            const [parent, updated, status, movingTo, activityAt] = JSON.parse(String(row.fields));
            return {
              id: String(row.id),
              messages: Number(row.messages),
              parent: parent ?? undefined,
              updated: Number(updated),
              status,
              movingTo: movingTo ?? undefined,
              activityAt: activityAt ?? undefined,
            };
          }),
      threads: (ids) => {
        const row = db.prepare('SELECT data FROM threads WHERE id = ?');
        return ids.map((id) => JSON.parse(String(row.get(id)?.data)) as Thread);
      },
      attachment: (id) =>
        db.prepare('SELECT data FROM attachments WHERE id = ?').get(id)?.data as Uint8Array | undefined,
    });
  } finally {
    db.close();
  }
}

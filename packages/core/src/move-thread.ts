import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Thread } from '../../contracts/src/index.ts';
import { mixedSession } from './recent-projects.ts';
import { Store } from './store.ts';

/** Where an owner asked a thread to continue. The service resolves every field. */
export type MoveTarget = {
  db: string;
  /** Project names for the note in the chat, never paths. */
  from: string;
  to: string;
  /** The destination gives the thread its own worktree on its next turn. */
  isolated: boolean;
};

/** Why this family has to stay, or null. Reads the saved state only. */
export function moveBlocker(family: Thread[]): string | null {
  for (const t of family) {
    if (t.parent && t.children.length) return 'This team can’t move between projects.';
    if (
      !['idle', 'stopped', 'failed', 'interrupted'].includes(t.status) ||
      t.active ||
      t.approval ||
      t.secretRequest ||
      t.preparing ||
      t.queue.length ||
      t.schedule ||
      t.wakeAt !== undefined ||
      t.waitFor ||
      t.reviewBatch?.length
    )
      return 'Finish or stop this thread’s pending work and schedules before moving it.';
    if (t.handoff || t.transferId || t.paired || t.pairedRound)
      return 'Threads that worked with a paired machine stay in their project.';
    if (t.retired) return 'This workspace is retired. Start a new thread in the other project.';
    if (t.separateWorkers) return 'This team has its own worktrees in this project, so it can’t move.';
    const { skip: _, ...grants } = t.personal ?? {};
    if (Object.keys(grants).length || t.reviewers?.some((r) => r.profile))
      return 'This thread uses a specialist saved in this project, so it can’t move.';
  }
  return null;
}

// A provider session, its worktree and its grants belong to the old folder.
// Earlier messages reach the new session only when one account wrote them all.
function arriving(source: Thread, target: MoveTarget): Thread {
  const t = structuredClone(source);
  for (const key of [
    'movingTo',
    'session',
    'reportedModel',
    'contextUsage',
    'compactedAt',
    'reportedEffort',
    'scratch',
    'scratchHistory',
    'drainHistory',
    'isolated',
    'workspaceInputs',
    'specialistVersion',
    'lastFailed',
    'reason',
    'waits',
  ] as const)
    delete t[key];
  // A retry would replay a turn, and its grants, against different files.
  if (t.status !== 'idle') t.status = 'stopped';
  if (target.isolated) t.isolated = true;
  if (!t.parent && t.provider !== 'demo') {
    if (!t.personal?.skip) t.contextPending = true;
    if (t.accountId && !mixedSession(t))
      t.scratchHistory = { accountId: t.accountId, provider: t.provider, count: t.messages.length };
  }
  return t;
}

function attachments(family: Thread[]) {
  const ids = new Set<string>();
  for (const t of family)
    for (const message of t.messages) for (const file of message.attachments ?? []) ids.add(file.id);
  return [...ids];
}

/**
 * Copy first, then remove. SQLite cannot commit two WAL files atomically, so
 * `movingTo` is saved on the original before the copy. A crash at any point
 * leaves the thread in one project or lets `resumeMoves` finish the removal.
 */
export function moveThreads(source: Store, family: Thread[], target: MoveTarget, at: number, noteId: string) {
  const name = basename(target.db);
  const destination = new Store(target.db);
  try {
    // Checked before marking the original, so finding a thread there later means it arrived.
    if (family.some((t) => destination.holds([t.id]))) throw Error('Already in that project');
    const moved = family.map((t) => arriving(t, target));
    moved[0].messages.push({
      id: noteId,
      at,
      role: 'system',
      text:
        `Moved from ${target.from} to ${target.to}. The next message starts a new session in ${target.to}.` +
        ' Files from earlier work stay where they were.',
    });
    source.write(
      family.map((t) => ({ ...t, movingTo: name })),
      'move',
    );
    const files = attachments(family);
    try {
      destination.receive(
        moved,
        files.map((id) => {
          const file = source.attachment(id);
          if (!file) throw Error('Missing attachment');
          return { id, ...file };
        }),
        source.schema,
        at,
      );
    } catch (error) {
      // Nothing arrived, so the original stays usable.
      if (!destination.holds(family.map((t) => t.id))) {
        source.write(family, 'move-cancelled');
        throw error;
      }
    }
    source.release(
      family.map((t) => t.id),
      files,
      at,
    );
  } finally {
    destination.close();
  }
}

/** Finish or undo moves that a crash interrupted, before anything can use the threads. */
export function resumeMoves(store: Store, file: string, now: number) {
  const pending = new Map<string, Thread[]>();
  for (const t of store.read())
    if (t.movingTo) pending.set(t.movingTo, [...(pending.get(t.movingTo) ?? []), t]);
  for (const [name, rows] of pending) {
    const path = join(dirname(file), basename(name));
    for (const t of rows) {
      let arrived = false;
      try {
        if (existsSync(path)) {
          const db = new DatabaseSync(path, { readOnly: true });
          try {
            arrived = !!db.prepare('SELECT 1 FROM threads WHERE id=?').get(t.id);
          } finally {
            db.close();
          }
        }
      } catch {
        // Keep the original when the copy cannot be confirmed.
      }
      if (arrived) store.release([t.id], attachments([t]), now);
      else {
        const { movingTo: _, ...kept } = t;
        store.write([kept], 'move-cancelled');
      }
    }
  }
}

import { lstatSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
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

// Recovery records only a sibling filename. Never follow a link into a
// different database, or open the same SQLite file through a second name.
export function moveFiles(source: string, destination: string) {
  const from = resolve(source);
  const to = resolve(destination);
  if (from === to || dirname(from) !== dirname(to)) throw Error('Invalid move destination');
  for (const path of [from, to]) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat && path === to) continue;
    if (!stat?.isFile() || stat.nlink !== 1) throw Error('Unavailable project database');
  }
}

export class MoveJournalFailure extends Error {}

function completeTeam(t: Thread, rows: Map<string, Thread>) {
  return (
    (!t.parent || (!t.children.length && rows.get(t.parent)?.children.includes(t.id))) &&
    new Set(t.children).size === t.children.length &&
    t.children.every((id) => rows.get(id)?.parent === t.id)
  );
}

/** Why this family has to stay, or null. Reads the saved state only. */
export function moveBlocker(family: Thread[]): string | null {
  const rows = new Map(family.map((t) => [t.id, t]));
  for (const t of family) {
    if (!completeTeam(t, rows)) return 'This team can’t move between projects.';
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
  moveFiles(source.file, target.db);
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
    try {
      source.write(
        family.map((t) => ({ ...t, movingTo: name })),
        'move',
      );
    } catch {
      throw new MoveJournalFailure('Could not save the move in this project.');
    }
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
      // If the destination holds any member despite a failed commit, keep the
      // journal. Only startup verification may release the source in that case.
      if (!family.some((t) => destination.holds([t.id]))) source.write(family, 'move-cancelled');
      throw error;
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
export function resumeMoves(store: Store, file: string, now: number, saved = store.read()) {
  const pending = new Map<string, Thread[]>();
  for (const t of saved) {
    if (!t.movingTo) continue;
    const group = pending.get(t.movingTo);
    if (group) group.push(t);
    else pending.set(t.movingTo, [t]);
  }
  for (const [name, rows] of pending) {
    if (basename(name) !== name || name === basename(file)) throw Error('Invalid move destination');
    const team = new Map(rows.map((t) => [t.id, t]));
    if (rows.some((t) => !completeTeam(t, team))) throw Error('Incomplete team move');
    const path = join(dirname(file), name);
    // A missing file is an aborted move. A locked or unreadable file might
    // already hold the only allowed copy. Leave the journal intact for retry.
    const stat = lstatSync(path, { throwIfNoEntry: false });
    const arrived = new Set<string>();
    if (stat) {
      if (!stat.isFile() || stat.nlink !== 1) throw Error('Unavailable move destination');
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const copy = db.prepare('SELECT data FROM threads WHERE id=?');
        const file = db.prepare('SELECT type, data FROM attachments WHERE id=?');
        for (const t of rows) {
          const row = copy.get(t.id);
          if (!row) continue;
          const found = JSON.parse(String(row.data)) as Thread;
          // The owner might already have continued in the other project.
          // A matching id alone doesn't establish that their old history survived.
          if (
            found.id !== t.id ||
            found.created !== t.created ||
            found.parent !== t.parent ||
            !Array.isArray(found.messages) ||
            !isDeepStrictEqual(found.messages.slice(0, t.messages.length), t.messages) ||
            !Array.isArray(found.children) ||
            !t.children.every((id) => found.children.includes(id))
          )
            throw Error('Unverified move destination');
          const contents = new Set(attachments([found]));
          for (const id of attachments([t])) {
            const original = store.attachment(id);
            const received = file.get(id);
            if (
              !contents.has(id) ||
              !original ||
              received?.type !== original.type ||
              !(received.data instanceof Uint8Array) ||
              !Buffer.from(original.data).equals(received.data)
            )
              throw Error('Unverified attachment in the destination project');
          }
          arrived.add(t.id);
        }
      } finally {
        db.close();
      }
    }
    // receive() commits the entire family. A split across projects cannot
    // be an ordinary interruption. Never remove one team member on its own.
    for (const t of rows) {
      if (t.parent && arrived.has(t.id) !== arrived.has(t.parent)) throw Error('Incomplete team move');
    }
    if (arrived.size) store.release([...arrived], attachments(rows.filter((t) => arrived.has(t.id))), now);
    const kept = rows.filter((t) => !arrived.has(t.id)).map(({ movingTo: _, ...t }) => t);
    if (kept.length) store.write(kept, 'move-cancelled');
  }
}

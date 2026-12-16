import { createHash } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  maxReviewPacketBytes,
  maxReviewPacketIndex,
  openReviewMailbox,
  ReviewMailboxError,
  type ReviewLane,
} from './review-mailbox.ts';

export type TaskCleanup = {
  /** Record a packet before it is published. Throws if it cannot be recorded. */
  remember(
    folder: string,
    transfer: string,
    lane: ReviewLane,
    index: number,
    packet: string,
    expiresAt: number,
  ): void;
  /** Drop a record, for example after the packet was removed or never published. Never throws. */
  forget(folder: string, transfer: string, lane: ReviewLane, index: number): void;
  /** Remove a bounded number of expired packets from one folder. Returns files removed. Never throws. */
  sweep(folder: string, privatePaths: string[], now: number): number;
};

/** Most entries one sweep examines. */
export const taskCleanupBatch = 12;
const retryBase = 60_000;
const retryCap = 24 * 60 * 60_000;
/** About ten days of retries, then the record is retired and the file left alone. */
const maxAttempts = 20;

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const time = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

// Only a digest of the configured folder is stored, never the path itself.
function folderKey(folder: unknown) {
  if (typeof folder !== 'string' || !isAbsolute(folder) || folder.length > 4096 || /\p{Cc}/u.test(folder))
    return undefined;
  return sha256(`hive-task-cleanup-v1\0${resolve(folder)}`);
}

const slotOk = (transfer: unknown, lane: unknown, index: unknown) =>
  typeof transfer === 'string' &&
  /^[0-9a-f]{32}$/.test(transfer) &&
  (lane === 'out' || lane === 'back') &&
  Number.isInteger(index) &&
  (index as number) >= 0 &&
  (index as number) <= maxReviewPacketIndex;

type Row = { transfer: string; lane: ReviewLane; idx: number; sha256: string; attempts: number };
type Statements = Record<'put' | 'drop' | 'due' | 'retry', StatementSync>;

/**
 * Remembers which encrypted task packets this device published, so expired ones can be removed
 * from the sync folder later, including after a restart. Stores slot names, a packet digest, a
 * folder digest and times. Never packet bytes, keys or prompts. The caller owns and closes `db`.
 * Times are milliseconds. Nothing here lists a folder or starts a timer.
 */
export function taskCleanup(db: DatabaseSync): TaskCleanup {
  let statements: Statements | undefined;
  // Storage trouble must not break the database's other users, so setup is retried on use.
  const ready = () => {
    if (statements) return statements;
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS task_cleanup(
          folder TEXT NOT NULL, transfer TEXT NOT NULL, lane TEXT NOT NULL,
          idx INTEGER NOT NULL, sha256 TEXT NOT NULL, expires_at INTEGER NOT NULL,
          due_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(folder, transfer, lane, idx)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS task_cleanup_due ON task_cleanup(folder, due_at)`);
      statements = {
        put: db.prepare(
          `INSERT INTO task_cleanup(folder, transfer, lane, idx, sha256, expires_at, due_at, attempts)
           VALUES(?,?,?,?,?,?,?,0)
           ON CONFLICT(folder, transfer, lane, idx) DO UPDATE SET
             sha256=excluded.sha256, expires_at=excluded.expires_at, due_at=excluded.due_at, attempts=0`,
        ),
        drop: db.prepare('DELETE FROM task_cleanup WHERE folder=? AND transfer=? AND lane=? AND idx=?'),
        due: db.prepare(
          `SELECT transfer, lane, idx, sha256, attempts FROM task_cleanup
           WHERE folder=? AND due_at<=? ORDER BY due_at LIMIT ${taskCleanupBatch}`,
        ),
        retry: db.prepare(
          'UPDATE task_cleanup SET attempts=?, due_at=? WHERE folder=? AND transfer=? AND lane=? AND idx=?',
        ),
      };
    } catch {
      statements = undefined;
    }
    return statements;
  };
  ready();

  return {
    remember(folder, transfer, lane, index, packet, expiresAt) {
      const key = folderKey(folder);
      if (
        !key ||
        !slotOk(transfer, lane, index) ||
        typeof packet !== 'string' ||
        !packet ||
        packet.length > maxReviewPacketBytes ||
        !time(expiresAt)
      )
        throw Error('This task packet cannot be tracked for cleanup.');
      const sql = ready();
      if (!sql) throw Error('Task packet cleanup storage is unavailable.');
      try {
        sql.put.run(key, transfer, lane, index, sha256(Buffer.from(packet, 'utf8')), expiresAt, expiresAt);
      } catch {
        throw Error('Task packet cleanup storage is unavailable.');
      }
    },

    forget(folder, transfer, lane, index) {
      const key = folderKey(folder);
      if (!key || !slotOk(transfer, lane, index)) return;
      try {
        ready()?.drop.run(key, transfer, lane, index);
      } catch {
        /* A leftover record is retired by a later sweep. */
      }
    },

    sweep(folder, privatePaths, now) {
      const key = folderKey(folder);
      if (!key || !time(now)) return 0;
      let removed = 0;
      try {
        const sql = ready();
        if (!sql) return 0;
        const rows = sql.due.all(key, now) as Row[];
        if (!rows.length) return 0;
        const retire = (row: Row) => sql.drop.run(key, row.transfer, row.lane, row.idx);
        const later = (row: Row) => {
          const attempts = row.attempts + 1;
          if (attempts >= maxAttempts) return void retire(row);
          const wait = Math.min(retryCap, retryBase * 2 ** row.attempts);
          sql.retry.run(attempts, now + wait, key, row.transfer, row.lane, row.idx);
        };
        let box: ReturnType<typeof openReviewMailbox>;
        try {
          box = openReviewMailbox(folder, privatePaths);
        } catch {
          // The folder may be offline or misconfigured for now. Nothing is touched.
          for (const row of rows) later(row);
          return 0;
        }
        for (const row of rows) {
          try {
            const packet = box.get(row.transfer, row.lane, row.idx);
            // Missing or different contents are no longer ours to delete.
            if (packet === null || sha256(Buffer.from(packet, 'utf8')) !== row.sha256) retire(row);
            else {
              // remove() deletes only if the file still holds exactly these bytes.
              if (box.remove(row.transfer, row.lane, row.idx, packet)) removed++;
              retire(row);
            }
          } catch (e) {
            if (e instanceof ReviewMailboxError && e.code !== 'unavailable') retire(row);
            else later(row);
          }
        }
      } catch {
        /* Storage trouble. The remaining records stay due for a later sweep. */
      }
      return removed;
    },
  };
}

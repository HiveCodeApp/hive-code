import type { DatabaseSync, StatementSync } from 'node:sqlite';

export type TaskCost = {
  /** Results counted, at most `taskCostSamples`. */
  samples: number;
  /** Median overhead of the successful results in whole milliseconds, 0 if none succeeded. */
  overheadMs: number;
  /** Successful results over all results, from 0 to 1. */
  successRate: number;
};

export type TaskCosts = {
  /** Remember one finished task for a peer. Invalid input is ignored. Never throws. */
  record(peer: string, overheadMs: number, success: boolean, now: number): void;
  /** Recent costs for the given peers. A peer with no usable results is left out. Never throws. */
  read(peers: string[], now: number): Record<string, TaskCost>;
  /** Drop everything known about a peer, for example when it is revoked. Never throws. */
  forget(peer: string): void;
};

/** Results kept per peer. */
export const taskCostSamples = 12;
/** A result older than this is neither reported nor kept. */
export const taskCostMaxAge = 7 * 24 * 60 * 60_000;
// Recover from a transient outage without requiring a successful manual job.
const failureAge = 30 * 60_000;
/** Largest overhead accepted. Anything above is a measuring fault, not a cost. */
export const taskCostMaxOverhead = 60 * 60_000;
/** Peers answered by one read, and the bound on peers stored. */
export const taskCostPeers = 64;
/** Rows kept over all peers. */
export const taskCostRows = taskCostSamples * taskCostPeers;

const time = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

// The same shape a TaskGrant accepts: a canonical base64url SHA-256, 43 characters.
const peerOk = (peer: unknown): peer is string =>
  typeof peer === 'string' &&
  /^[A-Za-z0-9_-]{43}$/.test(peer) &&
  Buffer.from(peer, 'base64url').toString('base64url') === peer;

type Row = { overhead_ms: number; ok: number };
type Statements = Record<
  'add' | 'clamp' | 'expire' | 'trimPeer' | 'trimAll' | 'recent' | 'drop',
  StatementSync
>;

/**
 * Remembers how much extra time recent tasks cost on each peer and how often they succeeded, so
 * a sender can prefer peers that are worth the trip. Stores a device id, a duration, an outcome
 * and a time. Never a prompt, name, account or path. The caller owns and closes `db`.
 * Times are milliseconds. Nothing here starts a timer.
 */
export function taskCosts(db: DatabaseSync): TaskCosts {
  let statements: Statements | undefined;
  // Storage trouble must not break the database's other users, so setup is retried on use
  // and again after any failure.
  const ready = () => {
    if (statements) return statements;
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS task_costs(
          id INTEGER PRIMARY KEY, peer TEXT NOT NULL, at INTEGER NOT NULL,
          overhead_ms INTEGER NOT NULL, ok INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS task_costs_peer ON task_costs(peer, id)`);
      statements = {
        add: db.prepare('INSERT INTO task_costs(peer, at, overhead_ms, ok) VALUES(?,?,?,?)'),
        // A time ahead of the clock was written before the clock was set back. Pulled to now,
        // it expires on schedule instead of outliving its week.
        clamp: db.prepare('UPDATE task_costs SET at=? WHERE at>?'),
        expire: db.prepare('DELETE FROM task_costs WHERE at<=? OR (ok=0 AND at<=?)'),
        trimPeer: db.prepare(
          `DELETE FROM task_costs WHERE peer=? AND id<=(
             SELECT id FROM task_costs WHERE peer=? ORDER BY id DESC LIMIT 1 OFFSET ${taskCostSamples})`,
        ),
        trimAll: db.prepare(
          `DELETE FROM task_costs WHERE id<=(
             SELECT id FROM task_costs ORDER BY id DESC LIMIT 1 OFFSET ${taskCostRows})`,
        ),
        recent: db.prepare(
          `SELECT overhead_ms, ok FROM task_costs WHERE peer=? AND at>? AND (ok=1 OR at>?)
           ORDER BY id DESC LIMIT ${taskCostSamples}`,
        ),
        drop: db.prepare('DELETE FROM task_costs WHERE peer=?'),
      };
    } catch {
      statements = undefined;
    }
    return statements;
  };
  ready();

  return {
    record(peer, overheadMs, success, now) {
      if (!peerOk(peer) || typeof success !== 'boolean' || !time(now)) return;
      // A failed task has no meaningful overhead, so only a success must carry a sane one.
      let overhead = 0;
      if (success) {
        if (!Number.isFinite(overheadMs) || overheadMs < 0 || overheadMs > taskCostMaxOverhead) return;
        overhead = Math.round(overheadMs);
      }
      try {
        const sql = ready();
        if (!sql) return;
        sql.clamp.run(now, now);
        sql.add.run(peer, now, overhead, success ? 1 : 0);
        sql.trimPeer.run(peer, peer);
        sql.expire.run(now - taskCostMaxAge, now - failureAge);
        sql.trimAll.run();
      } catch {
        /* A lost sample only makes the estimate a little older. */
        statements = undefined;
      }
    },

    read(peers, now) {
      const costs: Record<string, TaskCost> = {};
      if (!Array.isArray(peers) || !time(now)) return costs;
      try {
        const sql = ready();
        if (!sql) return costs;
        let asked = 0;
        for (const peer of peers) {
          if (!peerOk(peer) || Object.hasOwn(costs, peer)) continue;
          if (++asked > taskCostPeers) break;
          // Rows ahead of the clock still count: they are recent, just stamped by a faster clock.
          const rows = sql.recent.all(peer, now - taskCostMaxAge, now - failureAge) as Row[];
          if (!rows.length) continue;
          const good = rows
            .filter((row) => row.ok === 1)
            .map((row) => row.overhead_ms)
            .sort((a, b) => a - b);
          const mid = good.length >> 1;
          costs[peer] = {
            samples: rows.length,
            overheadMs: !good.length
              ? 0
              : good.length % 2
                ? good[mid]!
                : Math.round((good[mid - 1]! + good[mid]!) / 2),
            successRate: good.length / rows.length,
          };
        }
      } catch {
        /* Storage trouble. Whatever was read so far is still true. */
        statements = undefined;
      }
      return costs;
    },

    forget(peer) {
      if (!peerOk(peer)) return;
      try {
        ready()?.drop.run(peer);
      } catch {
        /* Leftover rows expire within a week. */
        statements = undefined;
      }
    },
  };
}

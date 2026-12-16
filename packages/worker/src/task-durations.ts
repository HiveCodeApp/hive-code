import type { DatabaseSync, StatementSync } from 'node:sqlite';

export type TaskDuration = {
  /** Successful runs counted, at most `taskDurationSamples`. */
  samples: number;
  /** Median of those runs in whole milliseconds. */
  medianMs: number;
  /** Shortest of those runs in whole milliseconds. */
  lowMs: number;
  /** Longest of those runs in whole milliseconds. */
  highMs: number;
};

export type TaskDurations = {
  /** Remember how long one successful task took. Invalid input is ignored. Never throws. */
  record(project: string, machine: string, key: string, ms: number, now: number): void;
  /**
   * Recent durations in one project, by machine and then by key. A machine or key with no
   * usable runs is left out. Never throws.
   */
  read(project: string, machines: string[], now: number): Record<string, Record<string, TaskDuration>>;
  /** Drop everything known about a machine in every project. Never throws. */
  forget(machine: string): void;
};

/** Runs kept per project, machine and key. */
export const taskDurationSamples = 9;
/** A run this old or older is neither reported nor kept. */
export const taskDurationMaxAge = 7 * 24 * 60 * 60_000;
/** Longest duration accepted. Anything above is a measuring fault, not a duration. */
export const taskDurationMaxMs = 60 * 60_000;
/** Machines answered by one read: this one and 64 peers. */
export const taskDurationMachines = 65;
/** Rows kept over all projects, machines and keys. */
export const taskDurationRows = 1024;

const time = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

// A folder digest: SHA-256 in lower-case hex. Never the folder's path.
const projectOk = (project: unknown): project is string =>
  typeof project === 'string' && /^[0-9a-f]{64}$/.test(project);

// This machine, or a peer's device id: a canonical base64url SHA-256, 43 characters.
const machineOk = (machine: unknown): machine is string =>
  machine === 'local' ||
  (typeof machine === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(machine) &&
    Buffer.from(machine, 'base64url').toString('base64url') === machine);

// provider:workload:use:backend:flag, every part from a fixed list, so a key cannot carry text.
const keyPattern =
  /^(?:demo|codex|claude):(?:general|build|test|ml|graphics|compute):(?:cpu|gpu):(?:cuda|rocm|metal|any):(?:torch|plain)$/;
const keyOk = (key: unknown): key is string => typeof key === 'string' && keyPattern.test(key);

const msOk = (ms: unknown): ms is number =>
  Number.isSafeInteger(ms) && (ms as number) >= 1 && (ms as number) <= taskDurationMaxMs;

type Row = { key: unknown; ms: unknown };
type Statements = Record<'add' | 'trimKey' | 'expire' | 'trimAll' | 'recent' | 'drop', StatementSync>;

/**
 * Remembers how long recent successful tasks of each kind took on each machine in a project, so
 * a caller can estimate the next one. Stores a folder digest, a machine id, a key made of fixed
 * words, a duration and a time. Never a prompt, name, account or path. The caller owns and
 * closes `db`. Times are milliseconds. Nothing here starts a timer.
 */
export function taskDurations(db: DatabaseSync): TaskDurations {
  let statements: Statements | undefined;
  // Storage trouble must not break the database's other users, so setup is retried on use
  // and again after any failure.
  const ready = () => {
    if (statements) return statements;
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS task_durations(
          id INTEGER PRIMARY KEY, project TEXT NOT NULL, machine TEXT NOT NULL,
          key TEXT NOT NULL, at INTEGER NOT NULL, ms INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS task_durations_scope
          ON task_durations(project, machine, key, id);
        CREATE INDEX IF NOT EXISTS task_durations_machine ON task_durations(machine)`);
      statements = {
        add: db.prepare('INSERT INTO task_durations(project, machine, key, at, ms) VALUES(?,?,?,?,?)'),
        trimKey: db.prepare(
          `DELETE FROM task_durations WHERE project=? AND machine=? AND key=? AND id<=(
             SELECT id FROM task_durations WHERE project=? AND machine=? AND key=?
             ORDER BY id DESC LIMIT 1 OFFSET ${taskDurationSamples})`,
        ),
        // A time far ahead of the clock was written before the clock was set back. It would
        // never age out on its own, so it goes with the old rows.
        expire: db.prepare('DELETE FROM task_durations WHERE at<=? OR at>?'),
        trimAll: db.prepare(
          `DELETE FROM task_durations WHERE id<=(
             SELECT id FROM task_durations ORDER BY id DESC LIMIT 1 OFFSET ${taskDurationRows})`,
        ),
        recent: db.prepare(
          `SELECT key, ms FROM task_durations WHERE project=? AND machine=? AND at>? AND at<=?
           ORDER BY id DESC LIMIT ${taskDurationRows}`,
        ),
        drop: db.prepare('DELETE FROM task_durations WHERE machine=?'),
      };
    } catch {
      statements = undefined;
    }
    return statements;
  };
  ready();

  return {
    record(project, machine, key, ms, now) {
      if (!projectOk(project) || !machineOk(machine) || !keyOk(key) || !time(now)) return;
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0 || ms > taskDurationMaxMs) return;
      // A run shorter than half a millisecond still happened.
      const whole = Math.max(1, Math.round(ms));
      try {
        const sql = ready();
        if (!sql) return;
        sql.add.run(project, machine, key, now, whole);
        sql.trimKey.run(project, machine, key, project, machine, key);
        sql.expire.run(now - taskDurationMaxAge, now + taskDurationMaxAge);
        sql.trimAll.run();
      } catch {
        /* A lost sample only makes the estimate a little older. */
        statements = undefined;
      }
    },

    read(project, machines, now) {
      const durations: Record<string, Record<string, TaskDuration>> = {};
      try {
        if (!projectOk(project) || !Array.isArray(machines) || !time(now)) return durations;
        const sql = ready();
        if (!sql) return durations;
        const seen = new Set<string>();
        for (const machine of machines) {
          if (!machineOk(machine) || seen.has(machine)) continue;
          if (seen.size >= taskDurationMachines) break;
          seen.add(machine);
          // Newest first. A row at the edge of the week or ahead of the clock does not count.
          const rows = sql.recent.all(project, machine, now - taskDurationMaxAge, now) as Row[];
          const byKey = new Map<string, number[]>();
          for (const row of rows) {
            // The file may have been edited by something else, so a stored row is checked again.
            if (!keyOk(row.key) || !msOk(row.ms)) continue;
            const kept = byKey.get(row.key);
            if (!kept) byKey.set(row.key, [row.ms]);
            else if (kept.length < taskDurationSamples) kept.push(row.ms);
          }
          if (!byKey.size) continue;
          const keys: Record<string, TaskDuration> = {};
          for (const [key, kept] of byKey) {
            kept.sort((a, b) => a - b);
            const mid = kept.length >> 1;
            keys[key] = {
              samples: kept.length,
              medianMs: kept.length % 2 ? kept[mid]! : Math.round((kept[mid - 1]! + kept[mid]!) / 2),
              lowMs: kept[0]!,
              highMs: kept[kept.length - 1]!,
            };
          }
          durations[machine] = keys;
        }
      } catch {
        /* Storage trouble. Whatever was read so far is still true. */
        statements = undefined;
      }
      return durations;
    },

    forget(machine) {
      if (!machineOk(machine)) return;
      try {
        ready()?.drop.run(machine);
      } catch {
        /* Leftover rows expire within a week. */
        statements = undefined;
      }
    },
  };
}

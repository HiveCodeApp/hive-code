import { chmodSync, lstatSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

/** Encoders a local H.264 test run may report. Anything else is rejected. */
export const RENDER_CODECS = ['libx264', 'h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_videotoolbox'] as const;
export const RENDER_RUNS_PER_CODEC = 3;
export const RENDER_MAX_MS = 120_000;
export const RENDER_MAX_BYTES = 64 * 1024 * 1024;
export const RENDER_HISTORY_LIMIT = 10;

const sampleSchema = z.strictObject({
  codec: z.string().refine((name) => RENDER_CODECS.some((value) => value === name), 'Unsupported encoder'),
  ms: z.array(z.number().positive().max(RENDER_MAX_MS)).length(RENDER_RUNS_PER_CODEC),
  bytes: z.number().int().min(1).max(RENDER_MAX_BYTES),
});

/**
 * Evidence from one 3-second 720p30 synthetic benchmark: three timings per
 * encoder that succeeded. Strict, so it is safe to embed in a signed report.
 */
export const renderEvidenceSchema = z.strictObject({
  v: z.literal(1),
  measuredAt: z.number().refine((n) => Number.isSafeInteger(n) && n > 0, 'Expected a positive safe integer'),
  samples: z
    .array(sampleSchema)
    .min(1)
    .max(3)
    .refine((samples) => new Set(samples.map((s) => s.codec)).size === samples.length, 'Duplicate codec'),
});

export type RenderEvidence = z.infer<typeof renderEvidenceSchema>;

const SCHEMA = `CREATE TABLE IF NOT EXISTS hive_render_history (
  measured_at INTEGER PRIMARY KEY, evidence TEXT NOT NULL
) STRICT`;

function prepare(db: DatabaseSync) {
  db.exec(`PRAGMA busy_timeout = 3000; ${SCHEMA}`);
  return {
    put: db.prepare(
      'INSERT INTO hive_render_history VALUES (?,?) ON CONFLICT(measured_at) DO UPDATE SET evidence=excluded.evidence',
    ),
    trim: db.prepare(
      `DELETE FROM hive_render_history WHERE measured_at NOT IN
        (SELECT measured_at FROM hive_render_history ORDER BY measured_at DESC LIMIT ${RENDER_HISTORY_LIMIT})`,
    ),
    // The key is read as text so a tampered out-of-range integer cannot throw.
    rows: db.prepare(
      'SELECT CAST(measured_at AS TEXT) AS k, evidence FROM hive_render_history ORDER BY measured_at DESC LIMIT 100',
    ),
    drop: db.prepare('DELETE FROM hive_render_history WHERE CAST(measured_at AS TEXT)=?'),
    clear: db.prepare('DELETE FROM hive_render_history'),
  };
}

function open(file: string) {
  let db: DatabaseSync | undefined;
  try {
    if (file !== ':memory:') {
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (info && (!info.isFile() || info.nlink !== 1)) throw Error('Unsafe history path');
    }
    db = new DatabaseSync(file);
    return { db, sql: prepare(db), persistent: file !== ':memory:' };
  } catch {
    // A locked or unknown schema must not cause data loss.
    db?.close();
    db = new DatabaseSync(':memory:');
    return { db, sql: prepare(db), persistent: false };
  }
}

/**
 * The last successful local H.264 test runs, newest first, at most
 * RENDER_HISTORY_LIMIT. `file` is ':memory:' or a private file under the Hive home.
 * A run with the same timestamp replaces the earlier one. Reads never throw:
 * unreadable rows are dropped. `save` throws on invalid evidence.
 */
export function openRenderHistory(file: string) {
  const { db, sql, persistent } = open(file);
  if (persistent) {
    try {
      chmodSync(file, 0o600);
    } catch {}
  }
  let closed = false;

  function list(): RenderEvidence[] {
    if (closed) return [];
    try {
      const out: RenderEvidence[] = [];
      for (const row of sql.rows.all()) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(row.evidence));
        } catch {}
        const result = renderEvidenceSchema.safeParse(parsed);
        if (
          result.success &&
          result.data.measuredAt <= Date.now() &&
          String(result.data.measuredAt) === row.k
        ) {
          if (out.length < RENDER_HISTORY_LIMIT) out.push(result.data);
        } else {
          try {
            sql.drop.run(String(row.k));
          } catch {
            /* A busy table can still be read. */
          }
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  return {
    save(evidence: RenderEvidence): void {
      const clean = renderEvidenceSchema.parse(evidence);
      if (closed) throw Error('Render history is closed');
      if (clean.measuredAt > Date.now()) throw Error('Future measurement');
      db.exec('BEGIN IMMEDIATE');
      try {
        sql.put.run(clean.measuredAt, JSON.stringify(clean));
        sql.trim.run();
        db.exec('COMMIT');
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    },
    latest: (): RenderEvidence | null => list()[0] ?? null,
    list,
    clear(): void {
      if (closed) return;
      sql.clear.run();
    },
    close(): void {
      if (closed) return;
      closed = true;
      try {
        db.close();
      } catch {}
    },
  };
}

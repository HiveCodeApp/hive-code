import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, lstatSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { TrialTiming } from '../../contracts/src/render-trial.ts';
import { RENDER_CODECS } from './render-history.ts';

export const BATCH_MAX_ITEMS = 5;
export const BATCH_MAX_BYTES = 10 * 1024 * 1024;
export const BATCH_LIFETIME_MS = 24 * 60 * 60 * 1000;

export type BatchDetails = {
  /** Device that encoded the stored output, or null when it was encoded locally. */
  peer: string | null;
  local: TrialTiming;
  remote?: TrialTiming;
  wireBytes?: number;
  maxFrameDifference?: number;
};
export type BatchRecord = {
  id: string;
  createdAt: number;
  expiresAt: number;
  /** `bytes` and `sha256` describe the input. `result` is set once the item is complete. */
  items: { bytes: number; sha256: string; result?: BatchDetails }[];
};

const duration = z.number().nonnegative().max(180_000);
const timing = z.strictObject({
  codec: z.enum(RENDER_CODECS),
  frames: z.number().int().positive().max(300),
  bytes: z.number().int().positive().max(BATCH_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  encodeMs: duration,
  verifyMs: duration,
  wallMs: duration,
  predictedEncodeMs: z.number().positive().max(400_000).optional(),
});
// Strict, so a path or file name cannot ride along in the metadata.
const detailsSchema = z.union([
  z.strictObject({ peer: z.null(), local: timing }),
  z.strictObject({
    peer: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    local: timing,
    remote: timing,
    wireBytes: z
      .number()
      .int()
      .positive()
      .max(64 * 1024 * 1024)
      .optional(),
    maxFrameDifference: z.number().min(0).max(255).optional(),
  }),
]);

type Header = Omit<BatchRecord, 'items'>;

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sized = (bytes: unknown): bytes is Buffer =>
  Buffer.isBuffer(bytes) && bytes.length >= 1 && bytes.length <= BATCH_MAX_BYTES;
/** The timing that describes the stored output. */
const chosen = (details: BatchDetails) => (details.peer === null ? details.local : details.remote!);

/**
 * Durable bytes for one render batch: up to five inputs and, per input, the one
 * verified output that was chosen. `file` is a private SQLite file that holds at
 * most one batch. Only bytes, sizes, digests and timings are kept, never a path
 * or a file name. An input is erased as soon as its output is stored, and the
 * whole batch 24 hours after it was created, checked on open and on every call.
 * Every method throws on an invalid argument, an unknown or expired batch id,
 * or stored bytes that no longer match their digest.
 */
export function openRenderBatchStore(file: string, now: () => number = Date.now) {
  if (typeof file !== 'string' || !file || file === ':memory:') throw Error('Unsafe batch path');
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.nlink !== 1)) throw Error('Unsafe batch path');
  // 'wx' never follows a link, so the file is created private or not at all.
  if (!info) closeSync(openSync(file, 'wx', 0o600));
  chmodSync(file, 0o600);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON');
    // Full auto-vacuum returns freed pages to the file system at each commit.
    // An older file takes the setting with one VACUUM.
    db.exec('PRAGMA auto_vacuum = FULL');
    if (db.prepare('PRAGMA auto_vacuum').get()?.auto_vacuum !== 1) db.exec('VACUUM');
    db.exec(`CREATE TABLE IF NOT EXISTS hive_render_batch (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS hive_render_batch_item (
        idx INTEGER PRIMARY KEY, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
        input BLOB, details TEXT, output BLOB
      ) STRICT`);
  } catch (error) {
    db.close();
    throw error;
  }
  const sql = {
    batch: db.prepare('SELECT id, created_at, expires_at FROM hive_render_batch'),
    begin: db.prepare('INSERT INTO hive_render_batch VALUES (1,?,?,?)'),
    add: db.prepare('INSERT INTO hive_render_batch_item (idx, bytes, sha256, input) VALUES (?,?,?,?)'),
    items: db.prepare('SELECT bytes, sha256, details FROM hive_render_batch_item ORDER BY idx'),
    item: db.prepare('SELECT bytes, sha256, input, details, output FROM hive_render_batch_item WHERE idx=?'),
    finish: db.prepare('UPDATE hive_render_batch_item SET input=NULL, details=?, output=? WHERE idx=?'),
    wipe: ['DELETE FROM hive_render_batch_item', 'DELETE FROM hive_render_batch'].map((s) => db.prepare(s)),
  };
  let closed = false;

  const wipe = () => sql.wipe.forEach((statement) => statement.run());
  const parse = (text: unknown): BatchDetails => detailsSchema.parse(JSON.parse(String(text)));

  function transaction<T>(body: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = body();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Runs `body` in one transaction with the active batch, less its items, and the time. */
  function run<T>(body: (batch: Header | null, time: number) => T): T {
    if (closed) throw Error('Render batch store is closed');
    const time = now();
    if (!Number.isSafeInteger(time)) throw Error('Invalid clock');
    // Expiry commits on its own, so a call that then fails cannot undo it.
    transaction(() => {
      const row = sql.batch.get();
      if (row && Number(row.expires_at) <= time) wipe();
    });
    return transaction(() => {
      const row = sql.batch.get();
      const batch = row && {
        id: String(row.id),
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
      };
      return body(batch ?? null, time);
    });
  }

  /** The stored row of one item, for the active batch only. */
  function item(batch: Header | null, id: string, index: number) {
    if (!batch || typeof id !== 'string' || id !== batch.id) throw Error('Unknown render batch');
    const row = Number.isInteger(index) ? sql.item.get(index) : undefined;
    if (!row) throw Error('Unknown batch item');
    return row;
  }

  function verified(blob: unknown, bytes: number, digest: string): Buffer {
    if (!(blob instanceof Uint8Array) || blob.length !== bytes || sha256(blob) !== digest)
      throw Error('Stored batch bytes are damaged');
    return Buffer.from(blob);
  }

  try {
    run(() => {});
  } catch (error) {
    db.close();
    throw error;
  }

  return {
    create(inputs: Buffer[]): BatchRecord {
      if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > BATCH_MAX_ITEMS)
        throw Error(`A batch takes 1 to ${BATCH_MAX_ITEMS} inputs`);
      if (!inputs.every(sized)) throw Error('Each input must be 1 byte to 10 MiB');
      const items = inputs.map((input) => ({ bytes: input.length, sha256: sha256(input) }));
      return run((active, createdAt) => {
        if (active) throw Error('A render batch is already active');
        const record = { id: randomUUID(), createdAt, expiresAt: createdAt + BATCH_LIFETIME_MS, items };
        sql.begin.run(record.id, record.createdAt, record.expiresAt);
        items.forEach((entry, index) => sql.add.run(index, entry.bytes, entry.sha256, inputs[index]));
        return record;
      });
    },
    current: (): BatchRecord | null =>
      run((batch) => {
        if (!batch) return null;
        const items = sql.items.all().map((row) => ({
          bytes: Number(row.bytes),
          sha256: String(row.sha256),
          ...(row.details === null ? {} : { result: parse(row.details) }),
        }));
        return { ...batch, items };
      }),
    /** The original bytes of an item that is not complete yet. */
    input: (id: string, index: number): Buffer =>
      run((batch) => {
        const row = item(batch, id, index);
        if (row.details !== null) throw Error('Batch item is complete and its input is erased');
        return verified(row.input, Number(row.bytes), String(row.sha256));
      }),
    /** Stores the output for an item, once, and erases its input. */
    complete(id: string, index: number, output: Buffer, details: BatchDetails): void {
      const clean: BatchDetails = detailsSchema.parse(details);
      if (!sized(output)) throw Error('An output must be 1 byte to 10 MiB');
      const expected = chosen(clean);
      if (output.length !== expected.bytes || sha256(output) !== expected.sha256)
        throw Error('Output does not match its timing');
      run((batch) => {
        if (item(batch, id, index).details !== null) throw Error('Batch item is already complete');
        sql.finish.run(JSON.stringify(clean), output, index);
      });
    },
    output: (id: string, index: number): Buffer =>
      run((batch) => {
        const row = item(batch, id, index);
        if (row.details === null) throw Error('Batch item is not complete');
        const expected = chosen(parse(row.details));
        return verified(row.output, expected.bytes, expected.sha256);
      }),
    /** Erases the batch. A stale id throws and erases nothing. */
    clear: (id: string): void =>
      run((batch) => {
        if (!batch || id !== batch.id) throw Error('Unknown render batch');
        wipe();
      }),
    close(): void {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}

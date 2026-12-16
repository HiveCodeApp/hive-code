import { lstatSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { agentLibrarySchema, type AgentLibrary } from '../../contracts/src/agent-library.ts';
import type { AccountUsage, Thread } from '../../contracts/src/index.ts';
import type { ProjectContext } from '../../contracts/src/project-context.ts';
import type { Specialist } from '../../contracts/src/specialist.ts';
import { recentUsage } from './usage.ts';
import type { StoredFile } from './attachments.ts';
import { personalBytes, validatePersonal } from './personal.ts';
import { safeInstruction } from './redact.ts';

const personalKinds = ['memory', 'specialists', 'models', 'dictionary'] as const;
export type PersonalKind = (typeof personalKinds)[number];
const invalidPersonal = () => new Error('Invalid personalization data.');

function checkKind(kind: unknown): asserts kind is PersonalKind {
  if (!personalKinds.some((key) => key === kind)) throw invalidPersonal();
}

function checkedPersonal(kind: unknown, version: unknown, value: unknown) {
  checkKind(kind);
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) throw invalidPersonal();
  const document = validatePersonal(kind, value);
  if (document.version !== version) throw invalidPersonal();
  const data = JSON.stringify(document);
  if (Buffer.byteLength(data) > personalBytes) throw invalidPersonal();
  return { document, data };
}

// With no kind, verify every document in an offline backup without opening a writable Store.
export function readPersonal(db: DatabaseSync, kind?: PersonalKind): unknown | undefined {
  try {
    const sql = `SELECT kind, version,
      CASE WHEN length(CAST(data AS BLOB)) <= ${personalBytes} AND instr(data,char(0)) = 0 THEN data END AS data
      FROM project_personal`;
    const rows =
      kind === undefined ? db.prepare(sql).iterate() : db.prepare(sql + ' WHERE kind = ?').iterate(kind);
    for (const row of rows) {
      if (typeof row.data !== 'string') throw invalidPersonal();
      const checked = checkedPersonal(row.kind, row.version, JSON.parse(row.data));
      if (checked.data !== row.data) throw invalidPersonal();
      if (kind !== undefined) return checked.document;
    }
  } catch {
    // Neither JSON parser errors nor validation errors may include private text.
    throw invalidPersonal();
  }
}

// Checkpoints and retries may restore a grant even after the queue is empty.
export function hasPersonalGrant(t: Thread) {
  return (
    t.personal !== undefined ||
    t.active?.recall !== undefined ||
    t.preparing?.recall !== undefined ||
    t.lastFailed?.recall !== undefined ||
    t.queue?.some((job) => job.recall !== undefined)
  );
}

function needsAskSupport(t: Thread) {
  return (
    t.continueAsk || t.active?.requireAsk || t.lastFailed?.requireAsk || t.queue.some((job) => job.requireAsk)
  );
}

function checkedLibrary(value: unknown): AgentLibrary {
  const parsed = agentLibrarySchema.safeParse(value);
  if (!parsed.success) throw new Error('Invalid agent library.');
  for (const { name, focus } of parsed.data.roles)
    if (!safeInstruction(name) || !safeInstruction(focus))
      throw new Error('Remove secrets from agent roles before saving.');
  return parsed.data;
}

// Backup verification reads the same row without opening a writable Store.
export function readAgentLibrary(db: DatabaseSync): AgentLibrary {
  const row = db.prepare('SELECT version, roles FROM project_agent_library WHERE id = 1').get();
  if (!row) return { version: 0, roles: [] };
  try {
    const library = checkedLibrary({ version: row.version, roles: JSON.parse(String(row.roles)) });
    // Only accept the normalized JSON we write, including no duplicate keys.
    if (library.version > 0 && JSON.stringify(library.roles) === row.roles) return library;
  } catch {
    // JSON parser errors can include excerpts of the saved text.
  }
  throw new Error('Invalid agent library.');
}

export class AttachmentMismatch extends Error {
  constructor() {
    super('Attachment differs in the destination project');
  }
}

export class Store {
  private db: DatabaseSync;
  revision = 0;
  constructor(readonly file: string) {
    this.db = new DatabaseSync(file);
    try {
      this.initialize();
    } catch (error) {
      // Failed initialization can leave a transaction open and lock out
      // the repair or retry, especially when a move opens a second store.
      this.db.close();
      throw error;
    }
  }
  private initialize() {
    this.db.exec('PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    const version = this.db.prepare('PRAGMA user_version').get()!.user_version;
    if (version === 0)
      this.db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE threads(id TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE receipts(id TEXT PRIMARY KEY,command TEXT NOT NULL,result TEXT NOT NULL);
    CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,thread TEXT,kind TEXT,at INTEGER);
    PRAGMA user_version=1; COMMIT;`);
    else if (typeof version !== 'number' || version < 1 || version > 11)
      throw new Error('Unknown Hive schema. Refusing to open.');
    // Optional additive table keeps the previous desktop build rollback-compatible.
    this.db.exec(`CREATE TABLE IF NOT EXISTS project_usage (
      account TEXT NOT NULL, provider TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL,
      PRIMARY KEY(account, provider)
    ) STRICT`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS project_context (
      id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL, notes TEXT NOT NULL, version INTEGER NOT NULL
    ) STRICT`);
    // One current profile per project. Forgetting keeps the row as an empty
    // tombstone, so its version still rejects a save made from the old profile.
    this.db.exec(`CREATE TABLE IF NOT EXISTS project_specialist (
      id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL, name TEXT NOT NULL,
      instructions TEXT NOT NULL, decision TEXT NOT NULL, version INTEGER NOT NULL,
      updated INTEGER NOT NULL
    ) STRICT`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS project_agent_library (
      id INTEGER PRIMARY KEY CHECK(id = 1), version INTEGER NOT NULL, roles TEXT NOT NULL
    ) STRICT`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS project_personal (
      kind TEXT PRIMARY KEY CHECK(kind IN ('${personalKinds.join("','")}')),
      version INTEGER NOT NULL CHECK(version BETWEEN 1 AND ${Number.MAX_SAFE_INTEGER}),
      data TEXT NOT NULL CHECK(length(CAST(data AS BLOB)) <= ${personalBytes} AND instr(data,char(0)) = 0)
    ) STRICT`);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL) STRICT',
    );
    this.revision = Number(this.db.prepare('SELECT coalesce(max(seq),0) AS n FROM events').get()!.n);
  }
  context(): ProjectContext {
    const row = this.db.prepare('SELECT enabled, notes, version FROM project_context WHERE id = 1').get();
    return row
      ? { enabled: !!row.enabled, notes: String(row.notes), version: Number(row.version) }
      : { enabled: true, notes: '', version: 0 };
  }
  saveContext(settings: ProjectContext) {
    this.db
      .prepare('INSERT OR REPLACE INTO project_context VALUES(1, ?, ?, ?)')
      .run(Number(settings.enabled), settings.notes, settings.version + 1);
  }
  personal(kind: PersonalKind): unknown | undefined {
    checkKind(kind);
    return readPersonal(this.db, kind);
  }
  personalVersions(): Record<PersonalKind, number> {
    const versions = { specialists: 0, models: 0, memory: 0, dictionary: 0 };
    for (const row of this.db.prepare('SELECT kind,version FROM project_personal').iterate()) {
      checkKind(row.kind);
      versions[row.kind] = Number(row.version);
    }
    return versions;
  }
  private rollback() {
    // SQLite may already have rolled back on a full disk or I/O failure.
    // A second ROLLBACK would replace the original error.
    if (this.db.isTransaction) this.db.exec('ROLLBACK');
  }
  // A specialist and its saved notes must be forgotten together.
  personalTransaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.rollback();
      throw error;
    }
  }
  savePersonal(kind: PersonalKind, expectedVersion: number, next: unknown): void {
    let data: string;
    try {
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw invalidPersonal();
      data = checkedPersonal(kind, expectedVersion + 1, next).data;
    } catch {
      throw invalidPersonal();
    }
    // An absent row is the only version zero. Compare and write in a single statement.
    const saved =
      expectedVersion === 0
        ? this.db
            .prepare('INSERT INTO project_personal VALUES(?, 1, ?) ON CONFLICT(kind) DO NOTHING')
            .run(kind, data)
        : this.db
            .prepare(
              'UPDATE project_personal SET version = version + 1, data = ? WHERE kind = ? AND version = ?',
            )
            .run(data, kind, expectedVersion);
    if (Number(saved.changes) !== 1) throw new Error('Personalization changed. Reload before saving.');
  }
  agentLibrary(): AgentLibrary {
    return readAgentLibrary(this.db);
  }
  saveAgentLibrary(value: AgentLibrary): AgentLibrary {
    const { version, roles } = checkedLibrary(value);
    if (!Number.isSafeInteger(version + 1)) throw new Error('Invalid agent library.');
    // Keep the version even for an empty list, so stale windows cannot undo a deletion.
    const saved = this.db
      .prepare(
        `INSERT INTO project_agent_library(id, version, roles)
         SELECT 1, ?, ?
         WHERE coalesce((SELECT version FROM project_agent_library WHERE id = 1), 0) = ?
         ON CONFLICT(id) DO UPDATE SET version = excluded.version, roles = excluded.roles`,
      )
      .run(version + 1, JSON.stringify(roles), version);
    if (Number(saved.changes) !== 1) throw new Error('Agent library changed. Reload before saving.');
    return { version: version + 1, roles };
  }
  specialist(): Specialist {
    const row = this.db
      .prepare(
        'SELECT enabled, name, instructions, decision, version, updated FROM project_specialist WHERE id = 1',
      )
      .get();
    return row
      ? {
          version: Number(row.version),
          enabled: !!row.enabled,
          name: String(row.name),
          instructions: String(row.instructions),
          decision: String(row.decision),
          updatedAt: Number(row.updated),
        }
      : { version: 0, enabled: false, name: '', instructions: '', decision: '', updatedAt: 0 };
  }
  // The version check and the write are one statement, so two windows holding
  // the same version cannot both win. The caller validates the value.
  saveSpecialist(value: Omit<Specialist, 'updatedAt'>, now: number): Specialist {
    const version = value.version + 1;
    const saved = this.db
      .prepare(
        `INSERT INTO project_specialist(id, enabled, name, instructions, decision, version, updated)
         SELECT 1, ?, ?, ?, ?, ?, ?
         WHERE coalesce((SELECT version FROM project_specialist WHERE id = 1), 0) = ?
         ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, name = excluded.name,
           instructions = excluded.instructions, decision = excluded.decision,
           version = excluded.version, updated = excluded.updated`,
      )
      .run(
        Number(value.enabled),
        value.name,
        value.instructions,
        value.decision,
        version,
        now,
        value.version,
      );
    if (Number(saved.changes) !== 1) throw new Error('Specialist changed. Reload before saving.');
    return {
      version,
      enabled: value.enabled,
      name: value.name,
      instructions: value.instructions,
      decision: value.decision,
      updatedAt: now,
    };
  }
  read() {
    return this.db
      .prepare('SELECT data FROM threads')
      .all()
      .map((row) => JSON.parse(String(row.data)) as Thread);
  }
  storage() {
    // SQLite knows BLOB lengths without loading the attachment bodies.
    const row = this.db
      .prepare(
        `SELECT (SELECT count(*) FROM threads) AS threads,
                count(*) AS attachmentCount, coalesce(sum(length(data)), 0) AS attachmentBytes
         FROM attachments`,
      )
      .get()!;
    // Free pages can be reused by this database. They are still part of its file size.
    let reusableBytes: number | null = null;
    try {
      const pages = Number(this.db.prepare('PRAGMA freelist_count').get()?.freelist_count);
      const size = Number(this.db.prepare('PRAGMA page_size').get()?.page_size);
      if (pages >= 0 && size > 0 && Number.isSafeInteger(pages * size)) reusableBytes = pages * size;
    } catch {
      // An unavailable page count is different from an empty freelist.
    }
    const databaseBytes = () => {
      try {
        const file = this.db.location();
        if (!file) return null;
        let bytes = 0;
        for (const suffix of ['', '-wal', '-shm']) {
          const stat = lstatSync(file + suffix, { throwIfNoEntry: false });
          if (!stat && suffix) continue;
          if (!stat?.isFile() || stat.nlink !== 1) return null;
          bytes += stat.size;
        }
        return Number.isSafeInteger(bytes) ? bytes : null;
      } catch {
        return null;
      }
    };
    return {
      databaseBytes: databaseBytes(),
      reusableBytes,
      attachmentBytes: Number(row.attachmentBytes),
      attachmentCount: Number(row.attachmentCount),
      threads: Number(row.threads),
    };
  }
  usage(now: number): AccountUsage[] {
    return this.db
      .prepare('SELECT data FROM project_usage ORDER BY account,provider')
      .all()
      .map((row) => recentUsage(JSON.parse(String(row.data)) as AccountUsage, now))
      .filter((record) => record.days.length || record.windows.length);
  }
  accountUsage(account: string, provider: string): AccountUsage | undefined {
    const row = this.db
      .prepare('SELECT data FROM project_usage WHERE account=? AND provider=?')
      .get(account, provider);
    if (row) return JSON.parse(String(row.data)) as AccountUsage;
  }
  receipt(id: string) {
    return this.db.prepare('SELECT command,result FROM receipts WHERE id=?').get(id);
  }
  attachment(id: string) {
    return this.db.prepare('SELECT type, data FROM attachments WHERE id=?').get(id) as
      { type: string; data: Uint8Array } | undefined;
  }
  write(
    changes: Thread[],
    kind: string,
    receipt?: [string, string, string],
    usage?: AccountUsage,
    files?: StoredFile[],
    replaced?: Thread[],
  ) {
    this.db.exec('BEGIN IMMEDIATE');
    let revision = this.revision;
    try {
      // Older clients could put isolated jobs in the shared checkout, or
      // synthesize a multi-review batch after just the last child. Only upgrade
      // projects on first use, atomically with the new work. Never downgrade.
      // Personal grants must be honored even on queued work and later checkpoints.
      const personal = changes.some(hasPersonalGrant);
      if (
        personal ||
        kind === 'create' ||
        kind === 'handoff-start' ||
        kind === 'send' ||
        kind === 'changeSchedule' ||
        kind === 'schedule' ||
        kind === 'sleepUntilReset' ||
        // Worker restrictions can originate outside a schedule, including
        // team broadcasts, manual permission changes and update checkpoints.
        ((kind === 'recovery' ||
          kind === 'error' ||
          kind === 'broadcast' ||
          kind === 'steerWaiting' ||
          kind === 'wake' ||
          kind === 'resume' ||
          kind === 'completed' ||
          kind === 'permissions' ||
          kind === 'dispatch' ||
          kind === 'retry' ||
          kind === 'update') &&
          changes.some(needsAskSupport))
      ) {
        // A client that knows only single prerequisites cannot safely dispatch a join.
        let required = personal ? 11 : files?.length ? 4 : 1;
        for (const t of changes) {
          if (t.isolated) required = Math.max(required, 2);
          if (t.reviewers) required = Math.max(required, 3);
          if (t.reviewers?.some((r) => r.after !== undefined)) required = Math.max(required, 5);
          if (t.delegate) required = Math.max(required, 6);
          if (t.reviewers?.some((r) => Array.isArray(r.after))) required = Math.max(required, 7);
          if (t.separateWorkers) required = Math.max(required, 8);
          // Older schedulers would ignore a pause, run limit or Ask restriction.
          const s = t.schedule;
          // A final occurrence no longer has a schedule. Its queued Ask rule
          // still needs a reader that understands the restriction.
          if (
            t.resetItem ||
            needsAskSupport(t) ||
            (s && (s.paused || s.remaining || s.timeZone || s.requireAsk))
          )
            required = Math.max(required, 9);
          // Older clients might broadcast to the receipt as if it could run locally.
          if (t.pairedRound) required = Math.max(required, 10);
        }
        if (Number(this.db.prepare('PRAGMA user_version').get()!.user_version) < required)
          this.db.exec('PRAGMA user_version=' + required);
      }
      const upsert = this.db.prepare('INSERT OR REPLACE INTO threads VALUES(?,?)');
      const append = this.db.prepare('INSERT INTO events(thread,kind,at) VALUES(?,?,?)');
      // Only unsent queue items can lose their last reference. Bound cleanup to
      // those files so stopping a turn does not scan the entire attachment library.
      const queued = ['deleteQueued', 'stop', 'stopAll', 'skip-dependent'].includes(kind)
        ? this.db.prepare(
            "SELECT json_extract(f.value,'$.id') AS id FROM threads t, json_each(t.data,'$.queue') q, json_each(q.value,'$.attachments') f WHERE t.id=?",
          )
        : undefined;
      const candidates = new Set<string>();
      for (const t of changes) {
        if (queued) for (const row of queued.all(t.id)) candidates.add(String(row.id));
        upsert.run(t.id, JSON.stringify(t));
        revision = Number(append.run(t.id, kind, t.updated).lastInsertRowid);
      }
      if (usage) {
        const at = changes[0].updated;
        this.db.prepare('DELETE FROM project_usage WHERE updated < ?').run(at - 30 * 86400000);
        this.db
          .prepare('INSERT OR REPLACE INTO project_usage VALUES(?,?,?,?)')
          .run(usage.accountId, usage.provider, JSON.stringify(usage), at);
      }
      if (candidates.size) {
        const discard = this.db.prepare(
          'DELETE FROM attachments WHERE id=? AND NOT EXISTS (SELECT 1 FROM threads WHERE instr(threads.data, attachments.id)>0)',
        );
        for (const id of candidates) discard.run(id);
      }
      if (replaced) {
        // A transferred family and the rows it supersedes share one commit.
        // Never let a failed deletion leave two runnable versions on disk.
        for (const { ref, data } of files ?? []) {
          if (data.byteLength !== ref.size) throw new AttachmentMismatch();
          this.supply({ id: ref.id, type: ref.type, data });
        }
        if (replaced.length) {
          const discard = new Set<string>();
          for (const t of replaced)
            for (const item of [...t.messages, ...t.queue, t.active, t.preparing, t.schedule])
              for (const file of item?.attachments ?? []) discard.add(file.id);
          revision = this.remove(
            replaced.map((t) => t.id),
            [...discard],
            changes[0].updated,
          );
        }
      } else if (files?.length) {
        const insert = this.db.prepare('INSERT INTO attachments VALUES(?,?,?)');
        for (const { ref, data } of files) insert.run(ref.id, ref.type, data);
      }
      if (receipt) this.db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(...receipt);
      this.db.exec('COMMIT');
      this.revision = revision;
    } catch (error) {
      this.rollback();
      throw error;
    }
  }
  get schema() {
    return Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
  }
  holds(ids: string[]) {
    const row = this.db.prepare('SELECT 1 FROM threads WHERE id=?');
    return ids.every((id) => row.get(id));
  }
  /** Repeated delivery is safe only if the same ID still identifies the same bytes. */
  supply({ id, type, data }: { id: string; type: string; data: Uint8Array }) {
    if (this.db.prepare('INSERT OR IGNORE INTO attachments VALUES(?,?,?)').run(id, type, data).changes)
      return;
    const prior = this.attachment(id);
    if (!prior || prior.type !== type || !Buffer.from(data).equals(prior.data))
      throw new AttachmentMismatch();
  }
  /** Add a family from another project. Keep the newest schema either side needed. */
  receive(
    threads: Thread[],
    files: { id: string; type: string; data: Uint8Array }[],
    schema: number,
    at: number,
  ) {
    this.change(() => {
      if (this.schema < schema) this.db.exec('PRAGMA user_version=' + Number(schema));
      for (const file of files) this.supply(file);
      const insert = this.db.prepare('INSERT INTO threads VALUES(?,?)');
      for (const t of threads) insert.run(t.id, JSON.stringify(t));
      return this.mark(threads, 'moved-in', at);
    });
  }
  /** Remove a family that another project now holds, with files nothing else uses. */
  release(ids: string[], files: string[], at: number) {
    this.change(() => this.remove(ids, files, at));
  }
  private remove(ids: string[], files: string[], at: number) {
    const remove = this.db.prepare('DELETE FROM threads WHERE id=?');
    for (const id of ids) remove.run(id);
    const discard = this.db.prepare(
      'DELETE FROM attachments WHERE id=? AND NOT EXISTS (SELECT 1 FROM threads WHERE instr(threads.data, attachments.id)>0)',
    );
    for (const id of files) discard.run(id);
    return this.mark(
      ids.map((id) => ({ id })),
      'moved-out',
      at,
    );
  }
  private mark(threads: { id: string }[], kind: string, at: number) {
    const append = this.db.prepare('INSERT INTO events(thread,kind,at) VALUES(?,?,?)');
    let revision = this.revision;
    for (const t of threads) revision = Number(append.run(t.id, kind, at).lastInsertRowid);
    return revision;
  }
  private change(action: () => number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const revision = action();
      this.db.exec('COMMIT');
      this.revision = revision;
    } catch (error) {
      this.rollback();
      throw error;
    }
  }
  close() {
    this.db.close();
  }
}

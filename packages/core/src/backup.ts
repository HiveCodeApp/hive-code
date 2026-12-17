import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { Thread } from '../../contracts/src/index.ts';
import { hasPersonalGrant, readAgentLibrary, readPersonal } from './store.ts';

// Offline backup and restore of one project's Hive database. Nothing here
// opens an Engine, so no queued, scheduled or interrupted work can start.
// Messages name paths and counts only. Never put row contents in an error.

export class BackupError extends Error {}

export type BackupSummary = {
  file: string;
  created: string;
  sha256: string;
  bytes: number;
  schema: number;
  threads: number;
  receipts: number;
  events: number;
};

type Manifest = Omit<BackupSummary, 'file'> & { format: typeof format; version: 1 };
type Counts = Pick<BackupSummary, 'schema' | 'threads' | 'receipts' | 'events'>;

export const manifestSuffix = '.json';
const format = 'hive-project-backup';
const schemas = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const sidecars = ['-wal', '-shm', '-journal'];
// Column name and primary key rank, as the store creates them.
const tables: Record<string, string[]> = {
  attachments: ['id:1', 'type:0', 'data:0'],
  threads: ['id:1', 'data:0'],
  receipts: ['id:1', 'command:0', 'result:0'],
  events: ['seq:1', 'thread:0', 'kind:0', 'at:0'],
  project_usage: ['account:1', 'provider:2', 'data:0', 'updated:0'],
  project_context: ['id:1', 'enabled:0', 'notes:0', 'version:0'],
  project_agent_library: ['id:1', 'version:0', 'roles:0'],
  project_personal: ['kind:1', 'version:0', 'data:0'],
  project_specialist: [
    'id:1',
    'enabled:0',
    'name:0',
    'instructions:0',
    'decision:0',
    'version:0',
    'updated:0',
  ],
};
const required = ['threads', 'receipts', 'events'];
const wrongTypes: Record<string, string> = {
  attachments: "typeof(id)<>'text' OR typeof(type)<>'text' OR typeof(data)<>'blob'",
  threads: "typeof(id)<>'text' OR typeof(data)<>'text'",
  receipts: "typeof(id)<>'text' OR typeof(command)<>'text' OR typeof(result)<>'text'",
  events: "typeof(seq)<>'integer'",
  project_usage:
    "typeof(account)<>'text' OR typeof(provider)<>'text' OR typeof(data)<>'text' OR typeof(updated)<>'integer'",
  project_context:
    "id<>1 OR typeof(enabled)<>'integer' OR typeof(notes)<>'text' OR typeof(version)<>'integer'",
  project_agent_library:
    "typeof(id)<>'integer' OR id<>1 OR typeof(version)<>'integer' OR version<1 OR typeof(roles)<>'text' OR instr(roles,char(0))<>0",
  project_personal:
    "typeof(kind)<>'text' OR typeof(version)<>'integer' OR typeof(data)<>'text' OR instr(kind,char(0))<>0 OR instr(data,char(0))<>0",
  project_specialist:
    "id<>1 OR typeof(enabled)<>'integer' OR enabled NOT IN (0,1) OR typeof(name)<>'text' OR typeof(instructions)<>'text' OR typeof(decision)<>'text' OR typeof(version)<>'integer' OR version<1 OR typeof(updated)<>'integer'",
};

const code = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

function stat(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (code(error) === 'ENOENT' || code(error) === 'ENOTDIR') return undefined;
    throw new BackupError(`Cannot read ${path} (${code(error) ?? 'error'})`);
  }
}

// A real file, never a link, so the bytes checked are the bytes named.
function existing(path: string, label: string) {
  const file = resolve(path);
  const info = stat(file);
  if (!info) throw new BackupError(`${label} not found: ${file}`);
  if (!info.isFile()) throw new BackupError(`${label} must be a regular file, not a link or folder: ${file}`);
  return realpathSync(file);
}

// A name that does not exist yet, inside a folder that does. Leftover SQLite
// journals beside the name would be replayed into the new file, so they count.
function fresh(path: string, label: string) {
  const wanted = resolve(path);
  const parent = stat(dirname(wanted));
  if (dirname(wanted) === wanted || !parent)
    throw new BackupError(`${label} folder does not exist: ${dirname(wanted)}`);
  let folder: string;
  try {
    folder = realpathSync(dirname(wanted));
  } catch {
    throw new BackupError(`${label} folder does not exist: ${dirname(wanted)}`);
  }
  if (!lstatSync(folder).isDirectory()) throw new BackupError(`${label} folder is not a folder: ${folder}`);
  const file = join(folder, basename(wanted));
  for (const suffix of ['', ...sidecars])
    if (stat(file + suffix)) throw new BackupError(`${label} already exists: ${file + suffix}`);
  return file;
}

function scratch(target: string) {
  const file = `${target}.${randomBytes(6).toString('hex')}.partial`;
  try {
    writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    throw new BackupError(`Cannot write in ${dirname(target)} (${code(error) ?? 'error'})`);
  }
  return file;
}

function sync(path: string) {
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function flushDirectory(path: string) {
  if (process.platform === 'win32') return;
  try {
    const fd = openSync(path, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Some filesystems refuse to sync a folder. The file itself is synced.
  }
}

// Hash a file, copying it on the way when a destination is given.
function digest(source: string, copyTo?: string) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1 << 20);
  const input = openSync(source, 'r');
  let output: number | undefined;
  let bytes = 0;
  try {
    if (copyTo) output = openSync(copyTo, 'r+');
    for (;;) {
      const read = readSync(input, buffer, 0, buffer.length, null);
      if (!read) break;
      hash.update(buffer.subarray(0, read));
      if (output !== undefined) {
        let written = 0;
        while (written < read) written += writeSync(output, buffer, written, read - written);
      }
      bytes += read;
    }
    if (output !== undefined) fsyncSync(output);
  } finally {
    closeSync(input);
    if (output !== undefined) closeSync(output);
  }
  return { sha256: hash.digest('hex'), bytes };
}

// Publish a finished file under its final name without replacing anything.
function place(temp: string, target: string, sha256: string, label: string) {
  try {
    linkSync(temp, target);
    return;
  } catch (error) {
    if (code(error) === 'EEXIST') throw new BackupError(`${label} already exists: ${target}`);
  }
  // Filesystems without hard links (exFAT, some network shares).
  try {
    copyFileSync(temp, target, constants.COPYFILE_EXCL);
  } catch (error) {
    if (code(error) === 'EEXIST') throw new BackupError(`${label} already exists: ${target}`);
    throw new BackupError(`Could not write ${target} (${code(error) ?? 'error'})`);
  }
  sync(target);
  if (digest(target).sha256 !== sha256) {
    rmSync(target, { force: true });
    throw new BackupError(`Could not write ${target} (copy did not match)`);
  }
}

function header(file: string, label: string) {
  const bytes = Buffer.alloc(100);
  const fd = openSync(file, 'r');
  let read: number;
  try {
    read = readSync(fd, bytes, 0, 100, 0);
  } finally {
    closeSync(fd);
  }
  if (read < 100 || bytes.toString('latin1', 0, 16) !== 'SQLite format 3\0')
    throw new BackupError(`${label} is not a SQLite database`);
  // A raw copy of a live database says WAL here and is missing whatever was
  // still in the log. Backups made by this tool are always self-contained.
  if (bytes[18] !== 1 || bytes[19] !== 1)
    throw new BackupError(
      `${label} is a raw copy of a live database, not a Hive backup. Its write-ahead log is missing.`,
    );
}

function inspect(file: string, label: string): Counts {
  header(file, label);
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA cell_size_check=ON;');
    const bad = (why: string) => new BackupError(`${label} failed verification: ${why}`);
    const schema = Number(db.prepare('PRAGMA user_version').get()!.user_version);
    if (!schemas.includes(schema)) throw bad(`unknown Hive schema version ${schema}`);
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') throw bad('SQLite integrity check');
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw bad('foreign key check');

    const found = new Set<string>();
    for (const row of db.prepare('SELECT type,name FROM sqlite_schema').all()) {
      const name = String(row.name);
      if (row.type === 'table' && Object.hasOwn(tables, name)) found.add(name);
      else if (row.type === 'table' && name === 'sqlite_sequence') continue;
      else if (row.type === 'index' && name.startsWith('sqlite_autoindex_')) continue;
      else throw bad(`unexpected ${String(row.type)} in schema`);
    }
    if (schema >= 4 && !found.has('attachments')) throw bad('missing attachment table');
    for (const name of required) if (!found.has(name)) throw bad(`missing table ${name}`);
    const count = (sql: string) => Number(db!.prepare(sql).get()!.n);
    for (const name of found) {
      const columns = db
        .prepare(`SELECT name, pk FROM pragma_table_info('${name}')`)
        .all()
        .map((row) => `${String(row.name)}:${Number(row.pk)}`);
      if (columns.join() !== tables[name].join()) throw bad(`unexpected columns in ${name}`);
      if (count(`SELECT count(*) AS n FROM ${name} WHERE ${wrongTypes[name]}`))
        throw bad(`unexpected values in ${name}`);
    }

    let threads = 0;
    for (const row of db.prepare('SELECT id,data FROM threads').iterate()) {
      threads++;
      let thread: unknown;
      try {
        thread = JSON.parse(String(row.data));
      } catch {
        throw bad('unreadable thread record');
      }
      if (!thread || typeof thread !== 'object' || (thread as { id?: unknown }).id !== row.id)
        throw bad('mismatched thread record');
      if (schema < 11 && hasPersonalGrant(thread as Thread)) throw bad('thread grants require schema 11');
    }
    if (found.has('project_usage'))
      for (const row of db.prepare('SELECT data FROM project_usage').iterate()) {
        try {
          JSON.parse(String(row.data));
        } catch {
          throw bad('unreadable usage record');
        }
      }
    if (found.has('project_agent_library')) {
      try {
        readAgentLibrary(db);
      } catch {
        throw bad('invalid agent library');
      }
    }
    if (found.has('project_personal')) {
      const table = db.prepare("SELECT strict FROM pragma_table_list WHERE name='project_personal'").get();
      if (table?.strict !== 1) throw bad('invalid personalization table');
      try {
        readPersonal(db);
      } catch {
        throw bad('invalid personalization data');
      }
    }
    return {
      schema,
      threads,
      receipts: count('SELECT count(*) AS n FROM receipts'),
      events: count('SELECT count(*) AS n FROM events'),
    };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(`${label} failed verification: not a readable SQLite database`);
  } finally {
    db?.close();
  }
}

function readManifest(file: string): Manifest {
  const info = stat(file);
  if (!info) throw new BackupError(`Backup manifest not found: ${file}`);
  if (!info.isFile() || info.size > 65536) throw new BackupError(`Backup manifest is not valid: ${file}`);
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new BackupError(`Backup manifest is not valid: ${file}`);
  }
  const whole = (key: string) => Number.isSafeInteger(value[key]) && (value[key] as number) >= 0;
  if (
    !value ||
    typeof value !== 'object' ||
    value.format !== format ||
    typeof value.created !== 'string' ||
    typeof value.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(String(value.sha256)) ||
    !['bytes', 'schema', 'threads', 'receipts', 'events'].every(whole)
  )
    throw new BackupError(`Backup manifest is not valid: ${file}`);
  if (value.version !== 1) throw new BackupError('Backup was made by a newer Hive. Update Hive to read it.');
  return value as unknown as Manifest;
}

function backupFile(path: string) {
  const file = existing(path, 'Backup');
  for (const suffix of sidecars)
    if (stat(file + suffix))
      throw new BackupError(`Backup has a SQLite journal beside it and cannot be trusted: ${file + suffix}`);
  return { file, manifest: readManifest(file + manifestSuffix) };
}

function matches(manifest: Manifest, sum: { sha256: string; bytes: number }) {
  if (sum.bytes !== manifest.bytes || sum.sha256 !== manifest.sha256)
    throw new BackupError('Backup does not match its manifest. It was changed, truncated or damaged.');
}

function agrees(manifest: Manifest, found: Counts) {
  for (const key of ['schema', 'threads', 'receipts', 'events'] as const)
    if (found[key] !== manifest[key])
      throw new BackupError(`Backup does not match its manifest (${key} differs).`);
}

function summary(file: string, manifest: Manifest): BackupSummary {
  const { created, sha256, bytes, schema, threads, receipts, events } = manifest;
  return { file, created, sha256, bytes, schema, threads, receipts, events };
}

/**
 * Take a consistent snapshot of a project database, including anything still
 * in its write-ahead log, into a new self-contained file plus a manifest.
 * Neither file may exist. The source is opened read-only.
 */
export function createBackup(source: string, destination: string): BackupSummary {
  const from = existing(source, 'Project database');
  const to = fresh(destination, 'Backup destination');
  const manifestFile = fresh(to + manifestSuffix, 'Backup manifest');
  const temp = scratch(to);
  try {
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(from, { readOnly: true });
      db.exec('PRAGMA busy_timeout=5000;');
      const schema = Number(db.prepare('PRAGMA user_version').get()!.user_version);
      if (!schemas.includes(schema))
        throw new BackupError(
          schema === 0
            ? 'Project database is empty or is not a Hive project database.'
            : 'Project database uses a schema this Hive does not know. Update Hive first.',
        );
      // One read transaction: a point-in-time copy with no journal of its own.
      db.prepare('VACUUM INTO ?').run(temp);
    } catch (error) {
      if (error instanceof BackupError) throw error;
      throw new BackupError('Could not read the project database. It may be damaged or locked.');
    } finally {
      db?.close();
    }
    sync(temp);
    const found = inspect(temp, 'New backup');
    const manifest: Manifest = {
      format,
      version: 1,
      created: new Date().toISOString(),
      ...digest(temp),
      ...found,
    };
    place(temp, to, manifest.sha256, 'Backup destination');
    try {
      writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      sync(manifestFile);
    } catch (error) {
      rmSync(to, { force: true });
      if (code(error) === 'EEXIST') throw new BackupError(`Backup manifest already exists: ${manifestFile}`);
      throw new BackupError(`Could not write ${manifestFile} (${code(error) ?? 'error'})`);
    }
    flushDirectory(dirname(to));
    return summary(to, manifest);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Check a backup against its manifest, SQLite's integrity check and the Hive schema. */
export function verifyBackup(path: string): BackupSummary {
  const { file, manifest } = backupFile(path);
  matches(manifest, digest(file));
  agrees(manifest, inspect(file, 'Backup'));
  return summary(file, manifest);
}

/**
 * Copy a verified backup to a new database file. The destination and its
 * SQLite journal names must not exist. Checks run on the private copy, so the
 * bytes verified are the bytes restored.
 */
export function restoreBackup(path: string, destination: string): BackupSummary {
  const { file, manifest } = backupFile(path);
  const to = fresh(destination, 'Restore destination');
  const temp = scratch(to);
  try {
    matches(manifest, digest(file, temp));
    agrees(manifest, inspect(temp, 'Backup'));
    place(temp, to, manifest.sha256, 'Restore destination');
    flushDirectory(dirname(to));
    return summary(to, manifest);
  } finally {
    rmSync(temp, { force: true });
  }
}

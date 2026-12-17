import { createHash } from 'node:crypto';
import { chmodSync, closeSync, lstatSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { gameManifest, parseManifest, type Capability, type Manifest } from './manifest.ts';
import { verifyManifest } from './verification.ts';

export type ExtensionEntry = {
  manifest: Manifest;
  enabled: boolean;
  grants: Capability[];
  bundled: boolean;
  previous?: Manifest;
};
export type ExtensionBook = { revision: number; entries: ExtensionEntry[] };

const maxCustom = 24;
const maxBundled = 64;
const maxBytes = 256 * 1024;
const revision = z.number().int().nonnegative();
const grants = z.array(z.enum(['activity', 'hardware'])).max(2);
const manifest = z.unknown().transform((value) => {
  const parsed = parseManifest(value);
  if (!parsed.id.startsWith('hive.') && verifyManifest(parsed) !== true)
    throw new RegistryError('The extension signature could not be verified.');
  return parsed;
});
const id = z.string().min(1);
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['install', 'update']), revision, manifest }),
  z.strictObject({ kind: z.literal('enable'), revision, id, grants }),
  z.strictObject({ kind: z.enum(['disable', 'uninstall', 'rollback']), revision, id }),
]);
export type ExtensionAction = z.output<typeof action>;

// Older snapshots include the full bundled catalog. Recognize retired players
// only when reading that catalog, never as installable or launchable games.
const retiredIds = {
  stratos: 'hive.stratos',
  midway: 'hive.midway-magic',
  tokenwild: 'hive.tokenwild',
  survival: 'hive.swarm-survival',
} as const;
const retiredGame = gameManifest
  .extend({
    game: z.strictObject({
      template: z.literal('bundled'),
      game: z.enum(Object.keys(retiredIds) as (keyof typeof retiredIds)[]),
    }),
  })
  .refine((m) => m.id === retiredIds[m.game.game]);

const document = z.strictObject({
  revision,
  entries: z
    .array(
      z.strictObject({
        manifest: z.union([retiredGame, manifest]),
        enabled: z.boolean(),
        grants,
        bundled: z.boolean(),
        previous: manifest.optional(),
      }),
    )
    .max(maxCustom + maxBundled),
});

function isCurrentEntry(item: z.infer<typeof document>['entries'][number]): item is ExtensionEntry {
  const m = item.manifest;
  return m.kind !== 'game' || m.game.template !== 'bundled' || !Object.hasOwn(retiredIds, m.game.game);
}

class RegistryError extends Error {}
const stale = 'Extensions changed. Reload before saving.';
const unavailable = 'The local extension library is unavailable.';

function protect<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof RegistryError) throw error;
    throw new RegistryError(unavailable);
  }
}

function parseAction(request: unknown): ExtensionAction {
  try {
    return action.parse(request);
  } catch (error) {
    if (error instanceof RegistryError) throw error;
    throw new RegistryError('Check the extension request and manifest.');
  }
}

function entry(manifest: Manifest, bundled: boolean, enabled: boolean, previous?: Manifest): ExtensionEntry {
  return {
    manifest,
    enabled,
    grants: enabled ? [...manifest.permissions] : [],
    bundled,
    ...(previous && { previous }),
  };
}

function sameExtension(a: Manifest, b: Manifest) {
  return (
    a.id === b.id && a.kind === b.kind && a.author === b.author && a.proof?.publisher === b.proof?.publisher
  );
}

function isUpdate(before: Manifest, after: Manifest) {
  if (!sameExtension(before, after)) return false;
  const prior = before.version.split('.');
  for (const [index, part] of after.version.split('.').entries()) {
    if (part !== prior[index]) return BigInt(part) > BigInt(prior[index]);
  }
  return false;
}

// Only grants still in force can carry over. History stores manifests alone.
function retainsConsent(old: ExtensionEntry, next: Manifest) {
  return (
    old.enabled && sameExtension(old.manifest, next) && next.permissions.every((p) => old.grants.includes(p))
  );
}

function change(book: ExtensionBook, op: ExtensionAction) {
  if (op.revision !== book.revision) throw new RegistryError(stale);
  const { entries } = book;
  const target = 'manifest' in op ? op.manifest.id : op.id;
  const index = entries.findIndex((e) => e.manifest.id === target);
  if (op.kind === 'install') {
    if (target.startsWith('hive.')) throw new RegistryError('This ID is reserved for bundled extensions.');
    if (index >= 0) throw new RegistryError('An extension with this ID is already installed.');
    if (entries.filter((e) => !e.bundled).length >= maxCustom)
      throw new RegistryError('Remove a custom extension before adding another. The limit is 24.');
    entries.push(entry(op.manifest, false, false));
    return;
  }
  const current = entries[index];
  if (!current) throw new RegistryError('The extension is no longer installed.');
  const { manifest, bundled, previous } = current;
  if (op.kind === 'enable' || op.kind === 'disable') {
    if (
      op.kind === 'enable' &&
      (op.grants.length !== manifest.permissions.length ||
        !manifest.permissions.every((p) => op.grants.includes(p)))
    )
      throw new RegistryError('Grant exactly the permissions requested by this extension.');
    entries[index] = entry(manifest, bundled, op.kind === 'enable', previous);
    return;
  }
  if (bundled) throw new RegistryError('Bundled extensions can only be enabled or disabled.');
  if (op.kind === 'uninstall') {
    entries.splice(index, 1);
  } else if (op.kind === 'update') {
    if (!isUpdate(manifest, op.manifest))
      throw new RegistryError('Choose a newer version with the same ID, author, publisher and kind.');
    entries[index] = entry(op.manifest, false, retainsConsent(current, op.manifest), manifest);
  } else {
    if (!previous) throw new RegistryError('There is no previous version to restore.');
    entries[index] = entry(previous, false, retainsConsent(current, previous));
  }
}

const schema = `CREATE TABLE extension_registry (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}),
  body TEXT NOT NULL CHECK (length(CAST(body AS BLOB)) BETWEEN 1 AND ${maxBytes}),
  digest TEXT NOT NULL CHECK (length(digest) = 64)
) STRICT`;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

function load(db: DatabaseSync) {
  const objects = db.prepare('SELECT sql = ? AS known FROM sqlite_schema LIMIT 2').all(schema);
  if (
    objects.length !== 1 ||
    objects[0].known !== 1 ||
    db.prepare('PRAGMA user_version').get()?.user_version !== 1
  )
    throw new RegistryError(unavailable);
  const rows = db
    .prepare(
      `SELECT id, revision,
      CASE WHEN length(CAST(body AS BLOB)) <= ${maxBytes} AND instr(body, char(0)) = 0 THEN body END AS body,
      CASE WHEN length(CAST(digest AS BLOB)) = 64 THEN digest END AS digest
      FROM extension_registry LIMIT 2`,
    )
    .all();
  const row = rows[0];
  if (rows.length !== 1 || row.id !== 1 || typeof row.body !== 'string' || digest(row.body) !== row.digest)
    throw new RegistryError(unavailable);
  const book = document.parse(JSON.parse(row.body));
  if (book.revision !== row.revision || JSON.stringify(book) !== row.body)
    throw new RegistryError(unavailable);
  const ids = new Set<string>();
  const entries: ExtensionEntry[] = [];
  let custom = 0;
  for (const item of book.entries) {
    const { manifest, bundled, enabled, previous } = item;
    if (
      ids.has(manifest.id) ||
      bundled !== manifest.id.startsWith('hive.') ||
      (previous && (bundled || !isCurrentEntry(item) || !isUpdate(previous, item.manifest))) ||
      JSON.stringify(item.grants) !== JSON.stringify(enabled ? manifest.permissions : [])
    )
      throw new RegistryError(unavailable);
    ids.add(manifest.id);
    if (!bundled) custom++;
    if (isCurrentEntry(item)) entries.push(item);
  }
  if (custom > maxCustom || ids.size - custom > maxBundled) throw new RegistryError(unavailable);
  return { revision: book.revision, entries, retired: entries.length !== book.entries.length };
}

function save(db: DatabaseSync, book: ExtensionBook, initial = false) {
  if (!initial) book.revision++;
  const body = JSON.stringify(book);
  if (Buffer.byteLength(body) > maxBytes) throw new RegistryError('The local extension library is full.');
  const result = initial
    ? db.prepare('INSERT INTO extension_registry VALUES (1, ?, ?, ?)').run(book.revision, body, digest(body))
    : db
        .prepare('UPDATE extension_registry SET revision=?, body=?, digest=? WHERE id=1 AND revision=?')
        .run(book.revision, body, digest(body), book.revision - 1);
  if (result.changes !== 1) throw new RegistryError(stale);
}

function openFile(file: string) {
  if (file === ':memory:') return { db: new DatabaseSync(file), empty: true };
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.nlink !== 1)) throw new RegistryError(unavailable);
  if (!info) closeSync(openSync(file, 'wx', 0o600));
  chmodSync(file, 0o600);
  return { db: new DatabaseSync(file), empty: !info?.size };
}

/** One durable snapshot per private file. Every read checks the current grants and bundled catalog. */
export function openRegistry(file: string, builtins: Manifest[], disabledByDefault: readonly string[] = []) {
  const trusted = protect(() => z.array(manifest).max(maxBundled).parse(builtins));
  const ids = new Set(trusted.map((m) => m.id));
  if (ids.size !== trusted.length || trusted.some((m) => !m.id.startsWith('hive.')))
    throw new RegistryError(unavailable);
  const { db, empty } = protect(() => openFile(file));
  let closed = false;

  function transaction<T>(write: boolean, work: () => T): T {
    return protect(() => {
      if (closed) throw new RegistryError('The extension library is closed.');
      db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
      try {
        const result = work();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    });
  }

  function current(): ExtensionBook {
    const { retired, ...book } = load(db);
    if (retired) throw new RegistryError(stale);
    const catalog = book.entries.filter((item) => item.bundled).map((item) => item.manifest);
    if (JSON.stringify(catalog) !== JSON.stringify(trusted)) throw new RegistryError(stale);
    return book;
  }

  function close() {
    if (closed) return;
    protect(() => db.close());
    closed = true;
  }

  try {
    protect(() =>
      db.exec(
        'PRAGMA busy_timeout=50; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF',
      ),
    );
    transaction(true, () => {
      const initial =
        empty &&
        db.prepare('PRAGMA user_version').get()?.user_version === 0 &&
        db.prepare('PRAGMA schema_version').get()?.schema_version === 0 &&
        !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
      if (initial) db.exec(`${schema}; PRAGMA user_version=1`);
      const book = initial ? { revision: 0, entries: [], retired: false } : load(db);
      const old = new Map(book.entries.map((item) => [item.manifest.id, item]));
      const bundled = trusted.map((m) => {
        const prior = old.get(m.id);
        return entry(m, true, prior ? retainsConsent(prior, m) : !disabledByDefault.includes(m.id));
      });
      const entries = [...bundled, ...book.entries.filter((item) => !item.bundled)];
      if (initial || book.retired || JSON.stringify(entries) !== JSON.stringify(book.entries))
        save(db, { revision: book.revision, entries }, initial);
    });
  } catch (error) {
    close();
    throw error;
  }

  return {
    read: () => transaction(false, current),
    /** Compare only on this connection. Commits by other connections invalidate cached permissions. */
    dataVersion(): number {
      return protect(() => {
        if (closed) throw new RegistryError('The extension library is closed.');
        const version = db.prepare('PRAGMA data_version').get()?.data_version;
        if (typeof version !== 'number' || !Number.isSafeInteger(version))
          throw new RegistryError(unavailable);
        return version;
      });
    },
    apply(request: unknown): ExtensionBook {
      const op = parseAction(request);
      return transaction(true, () => {
        const book = current();
        change(book, op);
        save(db, book);
        return book;
      });
    },
    close,
  };
}

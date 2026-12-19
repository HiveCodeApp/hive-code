import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { ProjectThread } from '../../../packages/contracts/src/projects.ts';
import { redact } from '../../../packages/core/src/redact.ts';

type Row = Omit<ProjectThread, 'project'>;
const limit = 200;
const fields = [
  'title',
  'provider',
  'status',
  'settled',
  'pinned',
  'snoozedUntil',
  'created',
  'activityAt',
  'chatMode',
  'peer',
];

// Titles and states only. Message text, accounts and sessions stay in the database.
function load(file: string): Row[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=500; PRAGMA trusted_schema=OFF;');
    const rows = db
      .prepare(
        `SELECT id, json_extract(data, ${fields.map((name) => `'$.${name}'`).join(', ')}) AS fields
         FROM threads
         WHERE json_extract(data, '$.parent') IS NULL AND json_extract(data, '$.movingTo') IS NULL
         ORDER BY coalesce(json_extract(data, '$.activityAt'), json_extract(data, '$.updated')) DESC
         LIMIT ${limit}`,
      )
      .all();
    return rows.map((row) => {
      const [title, provider, status, settled, pinned, snoozedUntil, created, activityAt, chatMode, peer] =
        JSON.parse(String(row.fields));
      return {
        id: String(row.id),
        title: redact(String(title)),
        provider,
        ...(chatMode ? { chatMode } : peer ? { chatMode: 'swarm' } : {}),
        // Nothing runs while a project is closed.
        status: ['running', 'approval'].includes(status) ? 'interrupted' : status,
        created: Number(created),
        ...(settled != null && { settled: settled === true }),
        ...(pinned && { pinned: true as const }),
        ...(snoozedUntil != null && { snoozedUntil: Number(snoozedUntil) }),
        ...(activityAt != null && { activityAt: Number(activityAt) }),
      };
    });
  } finally {
    db.close();
  }
}

/** Reads closed projects. A file that hasn't changed is never read twice. */
export function threadReader(read = load) {
  const cache = new Map<string, { stamp: string; rows: Row[] }>();
  return (file: string, project: string): ProjectThread[] => {
    try {
      const { mtimeMs, size, ino } = statSync(file);
      const stamp = [mtimeMs, size, ino].join('/');
      let entry = cache.get(file);
      if (entry?.stamp !== stamp) {
        entry = { stamp, rows: read(file) };
        cache.set(file, entry);
      }
      return entry.rows.map((row) => ({ ...row, project }));
    } catch {
      // Never opened, missing or unreadable. The project itself stays listed.
      return [];
    }
  };
}

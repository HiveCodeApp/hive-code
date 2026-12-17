import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Thread } from '../../contracts/src/index.ts';
import { mixedSession, threadRepositories } from './recent-projects.ts';
import { moveFiles } from './move-thread.ts';
import { Store } from './store.ts';
import { legacyThread } from './legacy-thread.ts';

function movable(t: Thread) {
  return (
    t.provider !== 'demo' &&
    !!t.accountId &&
    !t.movingTo &&
    !t.retired &&
    !t.isolated &&
    !t.active &&
    !t.queue.length &&
    !t.schedule &&
    !t.approval &&
    !t.secretRequest &&
    !t.wakeAt &&
    !t.reviewBatch?.length &&
    ['idle', 'stopped', 'failed'].includes(t.status) &&
    !mixedSession(t)
  );
}

// Called with the home lock held and both engines closed. Use rollback journals
// for SQLite's atomic commit across attached files. Store reopens in WAL mode.
export function moveProjectChats(scratch: string, destination: string, repo: string) {
  if (!existsSync(scratch) || destination === scratch) return 0;
  moveFiles(scratch, destination);
  for (const path of [scratch, destination]) {
    const store = new Store(path);
    try {
      if (!store.context().enabled) return 0;
    } finally {
      store.close();
    }
  }
  const db = new DatabaseSync(destination);
  try {
    db.prepare('ATTACH DATABASE ? AS source').run(scratch);
    for (const schema of ['main', 'source']) {
      if (db.prepare('PRAGMA ' + schema + '.journal_mode=DELETE').get()?.journal_mode !== 'delete')
        throw Error('Could not lock project history');
      db.exec('PRAGMA ' + schema + '.synchronous=FULL');
    }
    db.exec('BEGIN IMMEDIATE');
    const threads = new Map<string, Thread>();
    for (const row of db.prepare('SELECT id,data FROM source.threads').iterate()) {
      const t = legacyThread(JSON.parse(String(row.data)) as Thread);
      if (t.id !== row.id) throw Error('Invalid scratch record');
      threads.set(t.id, t);
    }
    const taken = db.prepare('SELECT 1 FROM main.threads WHERE id=?');
    const insert = db.prepare('INSERT INTO main.threads VALUES(?,?)');
    const remove = db.prepare('DELETE FROM source.threads WHERE id=?');
    const files = new Set<string>();
    let moved = 0;
    for (const lead of threads.values()) {
      if (lead.parent || !movable(lead)) continue;
      const family = [lead];
      for (const id of lead.children) {
        const child = threads.get(id);
        if (!child || child.parent !== lead.id || child.children.length) break;
        family.push(child);
      }
      if (family.length !== lead.children.length + 1 || family.some((t) => !movable(t) || taken.get(t.id)))
        continue;
      const repos = new Set(family.flatMap(threadRepositories));
      if (repos.size !== 1 || !repos.has(repo.toLowerCase())) continue;
      for (const t of family) {
        for (const message of [...t.messages, t.lastFailed]) {
          for (const file of message?.attachments ?? []) files.add(file.id);
        }
        // A provider session is tied to its old working directory.
        delete t.scratch;
        delete t.session;
        if (!t.parent) {
          t.contextPending = true;
          t.scratchHistory = { accountId: t.accountId!, provider: t.provider, count: t.messages.length };
        }
        insert.run(t.id, JSON.stringify(t));
        remove.run(t.id);
        db.prepare("INSERT INTO main.events(thread,kind,at) VALUES(?,'from-scratch',?)").run(
          t.id,
          Date.now(),
        );
        db.prepare("INSERT INTO source.events(thread,kind,at) VALUES(?,'to-project',?)").run(
          t.id,
          Date.now(),
        );
      }
      moved++;
    }
    if (moved) {
      const version = (schema: string) =>
        Number(db.prepare('PRAGMA ' + schema + '.user_version').get()?.user_version);
      db.exec('PRAGMA main.user_version=' + Math.max(version('source'), version('main')));
      const copy = db.prepare('INSERT INTO main.attachments SELECT * FROM source.attachments WHERE id=?');
      const discard = db.prepare(
        'DELETE FROM source.attachments WHERE id=? AND NOT EXISTS (SELECT 1 FROM source.threads WHERE instr(data,?)>0)',
      );
      for (const id of files) {
        if (copy.run(id).changes !== 1) throw Error('Missing attachment');
        discard.run(id, id);
      }
    }
    db.exec('COMMIT');
    return moved;
  } finally {
    // Closing an unfinished transaction rolls both databases back.
    db.close();
  }
}

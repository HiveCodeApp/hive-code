import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, realpathSync, rmSync, statSync } from 'node:fs';
import { mkdir, rm, stat, statfs } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setImmediate } from 'node:timers/promises';
import { z } from 'zod';
import { scratchProject, type ProjectThread } from '../../../packages/contracts/src/projects.ts';
import { hostProjectId } from '../../../packages/contracts/src/host-projects.ts';
import {
  hostId,
  libraryLimits,
  libraryManifest,
  libraryPrefix,
  shareRequest,
  supersededReport,
  threadCopy,
  type LibraryEntry,
  type LibraryManifest,
  type LibraryWants,
  type SharedProject,
  type ThreadCopy,
} from '../../../packages/contracts/src/library.ts';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import { imageType } from '../../../packages/core/src/attachments.ts';
import { api, build } from './host-info.ts';
import {
  closedChats,
  copyFiles,
  copyHash,
  families,
  makeCopy,
  working,
  type Outline,
} from './library-copies.ts';
import {
  bareRepository,
  checkpointRef,
  copyRef,
  dropRef,
  exportBundle,
  fetchCopy,
  leftOut,
  importBundle,
  knownCommits,
  prune,
  takeCheckpoint,
  TooLarge,
} from './library-git.ts';
import { Overflow, readAll, type LibrarySide, type SideBody, type SideReply } from './library-side.ts';
import { privatePhoneFile } from './phone-trust.ts';
import { origin, sameRepository, savedProjects } from './saved-projects.ts';

/** A running project, as the service sees it. */
export type OpenProject = {
  id: string;
  cwd: string;
  db: string;
  engine: {
    readonly list: Thread[];
    readonly revision: number;
    attachment(id: string): { data: Uint8Array } | undefined;
  };
  /** The folder of an isolated thread, or null while it has none. */
  folder(thread: string): string | null;
};

type Source = SharedProject & { cwd: string; db: string; open?: OpenProject };
/** One of this host's chats, from its last reading. */
type Own = {
  id: string;
  project: string;
  key: string;
  /** Absent while it can't be offered, such as during a move between projects or when it is too large. */
  hash?: string;
  made: number;
  members: string[];
  activity: number;
  /** Read during a turn. Only such a copy waits before the next one. */
  busy?: boolean;
};
type Owner = {
  epoch: number;
  released: string | null;
  /**
   * How another host got the chat. After a move it has everything. When it was taken
   * over, this host can have something newer. When only another computer claims it,
   * this host's own version is never removed.
   */
  how: 'moved' | 'taken' | 'claimed';
  at: number;
  /** The copy this host made itself ready to take over. Null when it isn't. */
  ready: string | null;
};
/** Who owns a chat. */
type Claim = { host: string; epoch: number };
/**
 * The higher epoch wins. Two computers that each took the same chat over have the same
 * one, and every host has to reach the same answer about them. Nothing was taken over at 0.
 */
const beats = (a: Claim, b: Claim) =>
  a.epoch > b.epoch || (a.epoch === b.epoch && a.epoch > 0 && a.host > b.host);
type Held = {
  id: string;
  host: string;
  epoch: number;
  hash: string;
  checkpoint: string | null;
  /** The project on this host whose repository has the checkpoint, or null for a private one. */
  place: string | null;
  /** When it stopped being current, or null while it is. */
  behind: number | null;
  project: string;
};

type Options = {
  root: string;
  host: string;
  open: () => OpenProject[];
  /** The owner is installing an update. Finish admitted requests but refuse new writes. */
  draining?: () => boolean;
  /** The sidebar's copies or what this host shares changed. */
  changed?: () => void;
  /** Stops a turn of a chat that another host now owns. */
  stop?: (thread: string) => void;
  /** A copy of a chat arrived, after it was stored. */
  arrived?: (thread: string) => void;
  /** This host's accounts with their marks, for `threadCopy`. One without is still signing in. */
  accounts?: () => { id: string; mark?: string }[];
  /** Gives one of this host's own chats a file that only its last computer had. False while it can't. */
  supply?: (thread: string, file: { id: string; type: string; data: Uint8Array }) => Promise<boolean>;
  now?: () => number;
  /** How often a chat with a turn in progress gets a new copy. Its end is never delayed. */
  busyMs?: number;
  /** Quiet time after a turn before its files are recorded. */
  settleMs?: number;
};

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const routes = {
  thread: new RegExp(`^(copy|checkpoint)/(${uuid})/(${uuid})$`),
  attachment: new RegExp(`^attachment/(${uuid})/(${uuid})/(${uuid})$`),
  share: /^share\/([a-z0-9]{1,64})$/,
};
/** Room that must stay free on the disk after storing something from another host. */
const spare = 1024 * 1024 * 1024;

/** Runs one job at a time, in order. */
function lane() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const next = last.then(job);
    last = next.catch(() => {});
    return next;
  };
}

function openDatabase(root: string) {
  const db = new DatabaseSync(privatePhoneFile(root, 'library.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > 1) throw Error('Unknown version');
    if (version === 0)
      db.exec(`
        BEGIN IMMEDIATE;
        -- Who may run a chat. A row with another host in released is final until a higher epoch.
        CREATE TABLE owners(
          thread TEXT PRIMARY KEY, epoch INTEGER NOT NULL, released TEXT, at INTEGER NOT NULL,
          ready TEXT, how TEXT NOT NULL) STRICT;
        -- The last known mark of each account, because a sign-in takes a moment to check after a start.
        -- Keeps the IDs of chats that were split off here unknown to other hosts.
        CREATE TABLE secret(value TEXT NOT NULL) STRICT;
        CREATE TABLE marks(account TEXT PRIMARY KEY, mark TEXT NOT NULL) STRICT;
        CREATE TABLE kept(project TEXT PRIMARY KEY) STRICT;
        -- What this host last read of its own chats, so a restart doesn't read them again.
        CREATE TABLE sources(project TEXT PRIMARY KEY, stamp TEXT NOT NULL) STRICT;
        CREATE TABLE chats(
          id TEXT PRIMARY KEY, project TEXT NOT NULL, key TEXT NOT NULL, hash TEXT, made INTEGER NOT NULL,
          members TEXT NOT NULL, activity INTEGER NOT NULL) STRICT;
        CREATE TABLE checkpoints(
          id TEXT PRIMARY KEY, project TEXT NOT NULL, turn TEXT NOT NULL, hash TEXT) STRICT;
        -- Copies from other hosts.
        CREATE TABLE hosts(id TEXT PRIMARY KEY, name TEXT NOT NULL, seen INTEGER NOT NULL) STRICT;
        CREATE TABLE copies(
          id TEXT PRIMARY KEY, host TEXT NOT NULL, epoch INTEGER NOT NULL, hash TEXT NOT NULL,
          checkpoint TEXT, place TEXT, behind INTEGER, project TEXT NOT NULL, activity INTEGER NOT NULL,
          row TEXT NOT NULL, data TEXT NOT NULL) STRICT;
        CREATE TABLE files(
          thread TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, type TEXT NOT NULL, data BLOB,
          PRIMARY KEY(thread, id)) STRICT;
        PRAGMA user_version=1; COMMIT;`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * Opens the library, or returns undefined where a private one can't exist.
 * An unreadable library stops Hive. It records which chats moved to another
 * computer, and without it two of them could run the same chat.
 */
export function openLibrary(options: Options) {
  const { root, host, now = Date.now, busyMs = 15000, settleMs = 1500 } = options;
  const existed = existsSync(join(root, 'library.sqlite'));
  let db: DatabaseSync;
  let saved: ReturnType<typeof savedProjects>;
  try {
    db = openDatabase(root);
  } catch {
    if (!existed) return;
    throw Error(
      'Hive can’t read library.sqlite, which records the chats that moved to another computer. Restore it from a backup, or update Hive if a newer version wrote it.',
    );
  }
  try {
    saved = savedProjects(root);
  } catch (error) {
    db.close();
    throw error;
  }
  const folder = join(root, 'library');
  const temporary = join(folder, 'tmp');
  // A host that was killed can leave half a bundle.
  rmSync(temporary, { recursive: true, force: true });

  const abort = new AbortController();
  const { signal } = abort;
  const version = [build, api, 1].join('/');
  const scratchDb =
    createHash('sha256')
      .update(realpath(join(root, 'scratch')))
      .digest('hex') + '.sqlite';

  const owners = new Map<string, Owner>();
  for (const row of db.prepare('SELECT * FROM owners').all())
    owners.set(String(row.thread), {
      epoch: Number(row.epoch),
      released: row.released === null ? null : String(row.released),
      ready: row.ready === null ? null : String(row.ready),
      how: String(row.how) as Owner['how'],
      at: Number(row.at),
    });
  const kept = new Set(
    db
      .prepare('SELECT project FROM kept')
      .all()
      .map((row) => String(row.project)),
  );
  const held = new Map<string, Held>();
  for (const row of db
    .prepare('SELECT id, host, epoch, hash, checkpoint, place, behind, project FROM copies')
    .all())
    held.set(String(row.id), { ...row } as unknown as Held);
  const hosts = new Map<string, { name: string; seen: number }>();
  for (const row of db.prepare('SELECT * FROM hosts').all())
    hosts.set(String(row.id), { name: String(row.name), seen: Number(row.seen) });
  const chats = new Map<string, Own>();
  for (const row of db.prepare('SELECT * FROM chats').all())
    chats.set(String(row.id), {
      id: String(row.id),
      project: String(row.project),
      key: String(row.key),
      hash: row.hash === null ? undefined : String(row.hash),
      made: Number(row.made),
      members: JSON.parse(String(row.members)),
      activity: Number(row.activity),
    });
  const stamps = new Map<string, string>();
  for (const row of db.prepare('SELECT * FROM sources').all())
    stamps.set(String(row.project), String(row.stamp));
  /** Every thread stored on this host, with its lead. */
  const leads = new Map<string, string>();
  for (const chat of chats.values()) for (const id of chat.members) leads.set(id, chat.id);
  const checkpoints = new Map<string, { project: string; turn: string; commit: string | null }>();
  for (const row of db.prepare('SELECT * FROM checkpoints').all())
    checkpoints.set(String(row.id), {
      project: String(row.project),
      turn: String(row.turn),
      commit: row.hash === null ? null : String(row.hash),
    });
  /** What each host offered last. A copy has to be one of these. */
  const offers = new Map<string, Map<string, LibraryEntry>>();

  function transaction<T>(action: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // Who may run a chat

  /** The other host that owns this chat, or undefined while this one does. */
  function away(thread: string): Claim | undefined {
    const owner = owners.get(thread);
    const copy = held.get(thread);
    if (copy && (!owner || beats(copy, { host: owner.released ?? host, epoch: owner.epoch })))
      return { host: copy.host, epoch: copy.epoch };
    if (owner?.released) return { host: owner.released, epoch: owner.epoch };
  }
  const ownerOf = (thread: string): Claim => away(thread) ?? { host, epoch: owners.get(thread)?.epoch ?? 0 };
  const epochOf = (thread: string) => away(thread)?.epoch ?? owners.get(thread)?.epoch ?? 0;
  const threadOf = z.uuid().lowercase();
  function record(thread: string, next: Omit<Owner, 'at'>) {
    const owner = { ...next, at: now() };
    threadOf.parse(thread);
    if (!Number.isSafeInteger(owner.epoch) || owner.epoch < 0) throw Error('Invalid epoch');
    db.prepare('INSERT OR REPLACE INTO owners VALUES(?, ?, ?, ?, ?, ?)').run(
      thread,
      owner.epoch,
      owner.released,
      owner.at,
      owner.ready,
      owner.how,
    );
    owners.set(thread, owner);
  }
  /** From here only `toHost` may run the chat, also after a restart. Repeating it is harmless. */
  function release(thread: string, toHost: string, epoch: number, how: Owner['how'] = 'moved') {
    if (hostId.parse(toHost) === host) throw Error('Release a chat to another host');
    const other = away(thread);
    if (other?.host === toHost && other.epoch === epoch && owners.get(thread)?.released) {
      if (how === 'claimed' || owners.get(thread)!.how !== 'claimed') return;
    } else if (how === 'moved' ? epoch <= epochOf(thread) : !beats({ host: toHost, epoch }, ownerOf(thread)))
      throw Error('A chat only moves to a higher epoch');
    record(thread, { epoch, released: toHost, ready: null, how });
    options.stop?.(thread);
    options.changed?.();
  }
  /** This host owns the chat from here. Repeating it is harmless. */
  function claim(thread: string, epoch: number) {
    if (!away(thread) && owners.get(thread)?.epoch === epoch) return;
    if (epoch <= epochOf(thread)) throw Error('A chat only moves to a higher epoch');
    record(thread, { epoch, released: null, ready: null, how: 'moved' });
    touch();
    options.changed?.();
  }

  /**
   * This host is about to take the chat over from `from`, which still owns it. It
   * stays that way when the copy goes, which happens as soon as `from` lets go.
   */
  function expect(thread: string, from: string, epoch: number, hash: string | null) {
    if (epoch < epochOf(thread)) throw Error('A newer computer owns this chat');
    record(thread, { epoch, released: hostId.parse(from), ready: hash, how: 'moved' });
  }
  /** How the host that owns this chat now got it. */
  function handover(thread: string): Owner['how'] {
    const other = away(thread);
    const owner = owners.get(thread);
    return owner && owner.released === other?.host && owner.epoch === other?.epoch ? owner.how : 'claimed';
  }

  // ---------------------------------------------------------------------------
  // This host's own chats

  function sources(): Source[] {
    const open = new Map(options.open().map((project) => [project.id, project]));
    const found = new Map<string, Source>();
    for (const { id, cwd, repo } of saved.entries()) {
      const project = /^([a-f0-9]{64})\.sqlite$/.exec(id)?.[1];
      if (project && id !== scratchDb)
        found.set(project, {
          id: project,
          name: basename(cwd) || 'Project',
          ...(repo && { repo }),
          cwd,
          db: join(root, id),
          open: open.get(project),
        });
    }
    for (const project of open.values())
      if (
        project.id !== scratchProject &&
        !found.has(project.id) &&
        hostProjectId.safeParse(project.id).success
      )
        found.set(project.id, { ...project, name: basename(project.cwd) || 'Project', open: project });
    const scratch = open.get(scratchProject);
    found.set(scratchProject, {
      id: scratchProject,
      name: 'Scratch',
      cwd: join(root, 'scratch'),
      db: scratch?.db ?? join(root, scratchDb),
      open: scratch,
    });
    return [...found.values()];
  }

  const save = db.prepare('INSERT OR REPLACE INTO chats VALUES(?, ?, ?, ?, ?, ?, ?)');
  const forget = db.prepare('DELETE FROM chats WHERE id = ?');
  function keep(chat: Own) {
    save.run(
      chat.id,
      chat.project,
      chat.key,
      chat.hash ?? null,
      chat.made,
      JSON.stringify(chat.members),
      chat.activity,
    );
    for (const id of chats.get(chat.id)?.members ?? []) if (leads.get(id) === chat.id) leads.delete(id);
    chats.set(chat.id, chat);
    for (const id of chat.members) leads.set(id, chat.id);
  }
  function lose(chat: Own) {
    forget.run(chat.id);
    for (const id of chat.members) if (leads.get(id) === chat.id) leads.delete(id);
    chats.delete(chat.id);
  }

  const outline = (t: Thread): Outline => ({ ...t, messages: t.messages.length });
  function copyOf(source: Source, family: Thread[], epoch = epochOf(family[0].id)) {
    const { id, name, repo } = source;
    return makeCopy(family, {
      host,
      epoch,
      at: now(),
      project: { id, name, ...(repo && { repo }) },
      open: !!source.open,
      paths: [source.cwd, root],
      account: (id) => marks.get(id),
    });
  }
  function keyOf(source: Source, family: Outline[]) {
    const id = family[0].id;
    return createHash('sha256')
      .update(
        JSON.stringify([
          basis(),
          epochOf(id),
          source.name,
          source.repo,
          // Open and closed only differ for a turn in progress.
          family.some((t) => working(t.status)) && !!source.open,
          family.map((t) => [t.id, t.updated, t.status, t.messages, !!t.movingTo]),
        ]),
      )
      .digest('base64url');
  }

  let counter = 0;
  /** Something other than a chat's text changed, such as an owner or a shared project. */
  const touch = () => void counter++;
  db.prepare('INSERT INTO secret SELECT ? WHERE NOT EXISTS (SELECT 1 FROM secret)').run(
    randomBytes(32).toString('hex'),
  );
  const secret = String(db.prepare('SELECT value FROM secret').get()!.value);
  const marks = new Map<string, string>();
  for (const row of db.prepare('SELECT * FROM marks').all()) marks.set(String(row.account), String(row.mark));
  function learnMarks() {
    for (const { id, mark } of options.accounts?.() ?? [])
      if (mark && marks.get(id) !== mark) {
        db.prepare('INSERT OR REPLACE INTO marks VALUES(?, ?)').run(id, mark);
        marks.set(id, mark);
      }
  }
  /** What every copy depends on besides its chat. */
  const basis = () =>
    version +
    '/' +
    createHash('sha256')
      .update(JSON.stringify([...marks].sort(([a], [b]) => (a < b ? -1 : 1))))
      .digest('hex')
      .slice(0, 16);
  async function readChats() {
    learnMarks();
    let rested = performance.now();
    const rest = async () => {
      if (performance.now() - rested < 15) return;
      await setImmediate();
      signal.throwIfAborted();
      rested = performance.now();
    };
    const all = sources();
    const present = new Set(all.map((source) => source.id));
    const abandoned = [...chats.values()].filter((chat) => !present.has(chat.project));
    if (abandoned.length) transaction(() => abandoned.forEach(lose));
    for (const source of all) {
      const live = source.open;
      let stamp: string;
      try {
        const part = (file: string) => {
          const info = statSync(file, { throwIfNoEntry: false });
          return info ? [info.mtimeMs, info.size, info.ino].join(':') : '';
        };
        const content = live
          ? 'open/' + live.engine.revision
          : part(source.db) + '/' + part(source.db + '-wal');
        // Never opened, or missing. Copies of a lost project are worth more than ever, so nothing is forgotten.
        if (!live && content === '/') continue;
        stamp = [basis(), counter, source.name, source.repo, content].join('|');
      } catch {
        continue;
      }
      // The counter starts again with the service, so it isn't part of what is stored.
      const durable = [basis(), source.name, source.repo, stamp.split('|').at(-1)].join('|');
      if (seen.get(source.id) === stamp) continue;
      if (!live && !seen.has(source.id) && stamps.get(source.id) === durable) {
        seen.set(source.id, stamp);
        continue;
      }
      const update = async (outlines: Outline[], load: (ids: string[]) => Thread[]) => {
        const grouped = families(outlines);
        const ids = new Set(grouped.map(([lead]) => lead.id));
        let waiting = false;
        for (const family of grouped) {
          const [lead] = family;
          if (!threadOf.safeParse(lead.id).success) continue;
          const key = keyOf(source, family);
          const known = chats.get(lead.id);
          const updated = Math.max(...family.map((t) => t.updated));
          // Two saves in one millisecond look the same, so a copy made then isn't trusted.
          if (known && known.project === source.id && known.key === key && known.made > updated) continue;
          const busy = !!live && family.some((t) => working(t.status));
          const made = now();
          if (
            busy &&
            known?.busy &&
            known.hash &&
            known.project === source.id &&
            made - known.made < busyMs
          ) {
            waiting = true;
            continue;
          }
          let hash: string | undefined;
          if (!family.some((t) => t.movingTo))
            try {
              const copy = copyOf(source, load(family.map((t) => t.id)));
              if (Buffer.byteLength(JSON.stringify(copy)) <= libraryLimits.copy) hash = copyHash(copy);
            } catch {
              // A chat in a form this version can't read stays where it is.
            }
          keep({
            id: lead.id,
            project: source.id,
            key,
            hash,
            made,
            members: family.map((t) => t.id),
            activity: lead.activityAt ?? lead.updated,
            busy,
          });
          await rest();
        }
        for (const chat of [...chats.values()])
          if (chat.project === source.id && !ids.has(chat.id)) lose(chat);
        return waiting;
      };
      try {
        if (live) {
          const threads = new Map(live.engine.list.map((t) => [t.id, t]));
          if (
            await update([...threads.values()].map(outline), (wanted) => wanted.map((id) => threads.get(id)!))
          )
            continue;
        } else {
          const outlines = closedChats(source.db, (file) => file.outlines());
          await update(outlines, (wanted) => closedChats(source.db, (file) => file.threads(wanted)));
        }
      } catch {
        signal.throwIfAborted();
        // Locked or damaged. What was known stays offered, and the next reading tries again.
        continue;
      }
      seen.set(source.id, stamp);
      if (!live) db.prepare('INSERT OR REPLACE INTO sources VALUES(?, ?)').run(source.id, durable);
    }
  }
  const seen = new Map<string, string>();
  let reading: Promise<void> | undefined;
  const refresh = () => (reading ??= readChats().finally(() => (reading = undefined)));

  let manifest: { tag: string; body: string } | undefined;
  async function offerOwn() {
    await refresh();
    const entries: LibraryEntry[] = [...chats.values()]
      .filter((chat) => chat.hash && !kept.has(chat.project) && !away(chat.id))
      .sort((a, b) => b.activity - a.activity || (a.id < b.id ? -1 : 1))
      .slice(0, libraryLimits.entries)
      .map((chat) => {
        const commit = checkpoints.get(chat.id);
        return {
          id: chat.id,
          epoch: epochOf(chat.id),
          hash: chat.hash!,
          ...(commit?.commit && commit.project === chat.project && { checkpoint: commit.commit }),
        };
      });
    const body = JSON.stringify({
      host,
      name: hostname().slice(0, 255) || 'Hive',
      entries,
    } satisfies LibraryManifest);
    const tag = createHash('sha256').update(body).digest('hex').slice(0, 32);
    if (manifest?.tag !== tag) manifest = { tag, body };
    return manifest;
  }

  /** One of this host's shared chats, read now. `left` also finds what is still here of one that went on elsewhere. */
  function ownChat(thread: string, left = false) {
    const chat = chats.get(thread);
    const source = chat && sources().find((item) => item.id === chat.project);
    if (!chat || !source || kept.has(chat.project) || (away(thread) && !left))
      throw new Refusal(404, 'Chat not shared.');
    try {
      if (source.open) {
        const all = new Map(source.open.engine.list.map((t) => [t.id, t]));
        const family = families([...all.values()]).find(([lead]) => lead.id === thread);
        if (family && !family.some((t) => t.movingTo)) return { chat, source, family };
      } else {
        const family = closedChats(source.db, (file) => {
          const found = families(file.outlines()).find(([lead]) => lead.id === thread);
          return found && !found.some((t) => t.movingTo) ? file.threads(found.map((t) => t.id)) : undefined;
        });
        if (family) return { chat, source, family };
      }
    } catch {
      throw new Refusal(503, 'This project can’t be read now.');
    }
    throw new Refusal(404, 'Chat not shared.');
  }

  // ---------------------------------------------------------------------------
  // Checkpoints

  const turns = lane();
  const imports = lane();
  const exports = lane();
  const tried = new Map<string, string>();
  const turnOf = (family: Thread[]) => family.map((t) => t.id + ':' + t.messages.length).join(' ');
  const quiet = (family: Thread[]) => !family.some((t) => t.active || t.preparing || working(t.status));
  const repository = (cwd: string) => existsSync(join(cwd, '.git'));
  const saveCheckpoint = (id: string, row: { project: string; turn: string; commit: string | null }) => {
    db.prepare('INSERT OR REPLACE INTO checkpoints VALUES(?, ?, ?, ?)').run(
      id,
      row.project,
      row.turn,
      row.commit,
    );
    checkpoints.set(id, row);
  };

  async function recordFiles(project: OpenProject, lead: Thread, turn: string) {
    const cwd = lead.isolated ? project.folder(lead.id) : project.cwd;
    if (!cwd || lead.scratch || project.id === scratchProject || away(lead.id)) return;
    const commit = await takeCheckpoint(cwd, lead.id, temporary, signal);
    if (!commit) return;
    const previous = checkpoints.get(lead.id);
    saveCheckpoint(lead.id, { project: project.id, turn, commit });
    // The thread moved here from another project on this host.
    const old =
      previous && previous.project !== project.id && sources().find((s) => s.id === previous.project);
    if (old && repository(old.cwd)) await dropRef(old.cwd, checkpointRef(lead.id), signal);
    return commit;
  }
  function look(project: OpenProject) {
    if (kept.has(project.id) || !repository(project.cwd)) return false;
    let later = false;
    for (const family of families(project.engine.list)) {
      const [lead] = family;
      const turn = turnOf(family);
      if (lead.retired || lead.scratch || !lead.messages.length) continue;
      if (checkpoints.get(lead.id)?.turn === turn || tried.get(lead.id) === turn) continue;
      if (!quiet(family)) continue;
      if (now() - Math.max(...family.map((t) => t.updated)) < settleMs) {
        later = true;
        continue;
      }
      tried.set(lead.id, turn);
      void turns(async () => {
        signal.throwIfAborted();
        // Another turn began while this waited. Its end records both.
        const current = options.open().find((item) => item.id === project.id);
        if (!current) return tried.delete(lead.id);
        const now = families(current.engine.list).find(([item]) => item.id === lead.id);
        if (!now || !quiet(now) || kept.has(project.id)) return tried.delete(lead.id);
        await recordFiles(current, now[0], turnOf(now));
      }).catch(() => {
        // Left for the next turn. A failed checkpoint never disturbs the chat.
      });
    }
    return later;
  }
  const timers = new Map<string, NodeJS.Timeout>();
  /** Call when a project may have changed. It costs nothing until things are quiet. */
  function observe(project: string) {
    if (signal.aborted || timers.has(project)) return;
    const timer = setTimeout(() => {
      timers.delete(project);
      const found = options.open().find((item) => item.id === project);
      try {
        if (found && look(found)) observe(project);
      } catch {
        // The project is closing.
      }
    }, settleMs);
    timer.unref();
    timers.set(project, timer);
  }
  /** Chats from before this project was first opened have no turn of their own to record. */
  function opened(project: OpenProject) {
    if (repository(project.cwd))
      transaction(() => {
        for (const family of families(project.engine.list))
          if (!checkpoints.has(family[0].id) && quiet(family) && !family[0].queue.length)
            saveCheckpoint(family[0].id, { project: project.id, turn: turnOf(family), commit: null });
      });
    observe(project.id);
  }
  /** Records an open chat's files now, such as before a move. Undefined when it has no Git folder. */
  async function checkpoint(thread: string): Promise<string | undefined> {
    for (const project of options.open()) {
      const family = families(project.engine.list).find(([lead]) => lead.id === thread);
      if (family) return turns(() => recordFiles(project, family[0], turnOf(family)));
    }
  }

  // ---------------------------------------------------------------------------
  // Copies from other hosts

  const bare = (copy: Pick<Held, 'host' | 'project'>) => join(folder, copy.host, copy.project + '.git');
  const placeOf = (copy: Held) =>
    copy.place ? sources().find((source) => source.id === copy.place)?.cwd : bare(copy);

  function dropCopies(list: Held[]) {
    if (!list.length) return;
    transaction(() => {
      for (const { id } of list) {
        db.prepare('DELETE FROM copies WHERE id = ?').run(id);
        db.prepare('DELETE FROM files WHERE thread = ?').run(id);
      }
    });
    for (const { id } of list) held.delete(id);
    rows = undefined;
    void clearFiles(list);
    options.changed?.();
  }
  /** The database forgets first. What Git still has is removed behind it. */
  const clearFiles = (list: Held[]) =>
    imports(async () => {
      const shrunk = new Set<string>();
      for (const copy of list) {
        const now = held.get(copy.id);
        // Stored again in the meantime, in the same place.
        if (!copy.checkpoint || (now?.host === copy.host && now.checkpoint && now.place === copy.place))
          continue;
        const cwd = placeOf(copy);
        if (cwd && existsSync(cwd)) await dropRef(cwd, copyRef(copy.host, copy.id), signal);
        if (!copy.place) shrunk.add(bare(copy));
      }
      const needed = new Set([...held.values()].filter((copy) => !copy.place).map(bare));
      for (const path of shrunk)
        if (needed.has(path)) await prune(path, signal);
        else await rm(path, { recursive: true, force: true }).catch(() => {});
    }).catch(() => {});

  const lacking = (thread: string) =>
    !!db.prepare('SELECT 1 FROM files WHERE thread = ? AND data IS NULL LIMIT 1').get(thread);
  async function offer(input: LibraryManifest): Promise<LibraryWants> {
    if (input.host === host) throw new Refusal(409, 'Both computers have the same Hive home.');
    await refresh();
    const at = now();
    const wants: LibraryWants = { copies: [], attachments: [], checkpoints: [], superseded: [], dropped: 0 };
    const from = input.host;
    const offered = new Map(input.entries.map((entry) => [entry.id, entry]));
    offers.set(from, offered);
    const last = hosts.get(from);
    const fresh: { copy: Held; commit: string }[] = [];
    transaction(() => {
      db.prepare('INSERT OR REPLACE INTO hosts VALUES(?, ?, ?)').run(from, input.name, at);
      for (const entry of input.entries) {
        const other = away(entry.id);
        if (leads.has(entry.id) && (leads.get(entry.id) !== entry.id || !other)) {
          // This host's own chat. A copy never replaces it, whatever epoch it claims.
          const own = ownerOf(entry.id);
          if (leads.get(entry.id) === entry.id && beats(own, { host: from, epoch: entry.epoch }))
            wants.superseded.push({ id: entry.id, ...own });
          continue;
        }
        if (!other && owners.has(entry.id) && owners.get(entry.id)!.epoch >= entry.epoch) {
          if (beats(ownerOf(entry.id), { host: from, epoch: entry.epoch }))
            wants.superseded.push({ id: entry.id, ...ownerOf(entry.id) });
          continue;
        }
        const claim = { host: from, epoch: entry.epoch };
        if (other && other.host !== from && !beats(claim, other)) {
          if (beats(other, claim)) wants.superseded.push({ id: entry.id, ...other });
          continue;
        }
        // It hasn't taken the chat over yet.
        if ((owners.get(entry.id)?.epoch ?? 0) > entry.epoch) continue;
        const copy = held.get(entry.id);
        if (copy?.host !== from || copy.epoch !== entry.epoch || copy.hash !== entry.hash) {
          wants.copies.push(entry.id);
          if (copy?.host === from && copy.behind === null) {
            copy.behind = last?.seen ?? at;
            db.prepare('UPDATE copies SET behind = ? WHERE id = ?').run(copy.behind, copy.id);
          }
        } else if (copy.behind !== null) {
          copy.behind = null;
          db.prepare('UPDATE copies SET behind = NULL WHERE id = ?').run(copy.id);
        }
        if (copy?.host === from && entry.checkpoint && entry.checkpoint !== copy.checkpoint)
          fresh.push({ copy, commit: entry.checkpoint });
      }
    });
    hosts.set(from, { name: input.name, seen: at });
    rows = undefined;
    const gone = [...held.values()].filter(
      (copy) =>
        copy.host === from &&
        !offered.has(copy.id) &&
        // This host took the chat over before all of its files had arrived. It still asks for them.
        !(!away(copy.id) && leads.has(copy.id) && lacking(copy.id)),
    );
    dropCopies(gone);
    wants.dropped = gone.length;
    wants.attachments = db
      .prepare(
        `SELECT files.thread, files.id FROM files JOIN copies ON copies.id = files.thread
         WHERE files.data IS NULL AND copies.host = ? LIMIT 1000`,
      )
      .all(from)
      .map((row) => ({ thread: String(row.thread), id: String(row.id) }));
    // Some at a time, starting somewhere else each time, so one that can't be sent never holds up the rest.
    const start = fresh.length > 20 ? Math.floor(Math.random() * fresh.length) : 0;
    const common = new Map<string, Promise<string[]>>();
    for (const { copy, commit } of [...fresh.slice(start), ...fresh.slice(0, start)].slice(0, 20)) {
      const place = (await matching(copy))?.cwd ?? bare(copy);
      if (!common.has(place))
        common.set(
          place,
          existsSync(place)
            ? knownCommits(place, ['refs/heads', 'refs/remotes', 'refs/hive/copies/' + from], signal)
            : Promise.resolve([]),
        );
      wants.checkpoints.push({
        id: copy.id,
        commit,
        have: (await common.get(place)!).filter((id) => id !== commit),
      });
    }
    return wants;
  }

  const origins = new Map<string, { at: number; repo?: string }>();
  /** This host's checkout of the copy's project, if its folder still has that repository. */
  async function matching(copy: Pick<Held, 'id'>): Promise<Source | undefined> {
    const row = db
      .prepare("SELECT json_extract(row, '$.copy.repo') AS repo FROM copies WHERE id = ?")
      .get(copy.id);
    const repo = row?.repo ? String(row.repo) : undefined;
    if (!repo) return;
    for (const source of sources()) {
      if (!sameRepository(source.repo, repo) || !repository(source.cwd)) continue;
      let known = origins.get(source.cwd);
      if (!known || now() - known.at > 60000) {
        known = { at: now(), repo: await origin(source.cwd) };
        origins.set(source.cwd, known);
      }
      if (sameRepository(known.repo, repo)) return source;
    }
  }

  async function room(bytes: number) {
    const disk = await statfs(root);
    if (disk.bavail * disk.bsize - bytes < spare)
      throw new Refusal(507, 'This computer is almost out of disk space.');
  }

  async function store(from: string, body: AsyncIterable<Uint8Array>) {
    const bytes = await readAll(body, libraryLimits.copy);
    const parsed = threadCopy.safeParse(json(bytes));
    if (!parsed.success) throw new Refusal(400, 'Invalid copy.');
    const copy: ThreadCopy = parsed.data;
    const [lead] = copy.family;
    await refresh();
    await room(bytes.length * 2);
    const entry = offers.get(from)?.get(lead.id);
    if (copy.host !== from || !entry || entry.epoch !== copy.epoch)
      throw new Refusal(409, 'Offer this chat first.');
    const other = away(lead.id);
    if (
      copy.family.some((t) => leads.has(t.id) && (leads.get(t.id) !== lead.id || !other)) ||
      (!other && owners.has(lead.id) && owners.get(lead.id)!.epoch >= copy.epoch) ||
      (other && other.host !== from && !beats({ host: from, epoch: copy.epoch }, other)) ||
      (owners.get(lead.id)?.epoch ?? 0) > copy.epoch
    )
      throw new Refusal(409, 'This chat belongs to another computer.');
    const previous = held.get(lead.id);
    const same = previous?.host === from && previous.project === copy.project.id;
    const next: Held = {
      id: lead.id,
      host: from,
      epoch: copy.epoch,
      hash: copyHash(copy),
      checkpoint: same ? previous.checkpoint : null,
      place: same ? previous.place : null,
      behind: null,
      project: copy.project.id,
    };
    const { name, repo } = copy.project;
    const row = {
      id: lead.id,
      project: copy.project.id,
      title: lead.title,
      provider: lead.provider,
      ...(lead.chatMode ? { chatMode: lead.chatMode } : lead.peer ? { chatMode: 'swarm' } : {}),
      status: lead.status,
      created: lead.created,
      activityAt: lead.activityAt ?? lead.updated,
      ...(lead.settled !== undefined && { settled: lead.settled }),
      ...(lead.pinned && { pinned: lead.pinned }),
      ...(lead.snoozedUntil !== undefined && { snoozedUntil: lead.snoozedUntil }),
      copy: { host: from, projectName: name, ...(repo && { repo }) },
    };
    const files = copyFiles(copy);
    transaction(() => {
      db.prepare('INSERT OR REPLACE INTO copies VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        next.id,
        next.host,
        next.epoch,
        next.hash,
        next.checkpoint,
        next.place,
        null,
        next.project,
        row.activityAt,
        JSON.stringify(row),
        JSON.stringify(copy),
      );
      const ids = new Set(files.map((file) => file.id));
      for (const { id } of db.prepare('SELECT id FROM files WHERE thread = ?').all(lead.id))
        if (previous?.host !== from || !ids.has(String(id)))
          db.prepare('DELETE FROM files WHERE thread = ? AND id = ?').run(lead.id, String(id));
      const add = db.prepare('INSERT OR IGNORE INTO files VALUES(?, ?, ?, ?, NULL)');
      for (const file of files) add.run(lead.id, file.id, file.size, file.type);
    });
    held.set(next.id, next);
    if (previous && !same) void clearFiles([previous]);
    rows = undefined;
    options.changed?.();
    options.arrived?.(next.id);
    return {
      attachments: db
        .prepare('SELECT thread, id FROM files WHERE thread = ? AND data IS NULL LIMIT 1000')
        .all(lead.id)
        .map((item) => ({ thread: String(item.thread), id: String(item.id) })),
    };
  }

  function heldCopy(from: string, thread: string) {
    const copy = held.get(thread);
    if (copy?.host !== from) throw new Refusal(404, 'No copy here.');
    return copy;
  }

  /** A stored copy with its files, or why it isn't complete. */
  function complete(thread: string) {
    const copy = held.get(thread);
    if (!copy) return;
    const data = threadCopy.parse(
      JSON.parse(String(db.prepare('SELECT data FROM copies WHERE id = ?').get(thread)!.data)),
    ) as ThreadCopy;
    const refs = new Map(copyFiles(data).map((file) => [file.id, file]));
    const files = db
      .prepare('SELECT id, data FROM files WHERE thread = ? AND data IS NOT NULL')
      .all(thread)
      .flatMap((row) => {
        const ref = refs.get(String(row.id));
        return ref ? [{ ref, data: row.data as Uint8Array }] : [];
      });
    return {
      host: copy.host,
      epoch: copy.epoch,
      hash: copy.hash,
      checkpoint: copy.checkpoint ?? undefined,
      copy: data,
      files,
      missing: refs.size - files.length,
    };
  }
  /** Puts the copy's files within reach of a project here. Returns what the checkpoint left out. */
  function bring(thread: string, project: { id: string; cwd: string }, stop: AbortSignal) {
    return imports(async () => {
      const copy = held.get(thread);
      const from = copy && placeOf(copy);
      if (!copy?.checkpoint || !from) throw Error('No checkpoint');
      const both = AbortSignal.any([signal, stop]);
      await fetchCopy(project.cwd, from, copyRef(copy.host, thread), both);
      return leftOut(project.cwd, copy.checkpoint, both);
    });
  }

  async function storeFile(from: string, thread: string, id: string, body: AsyncIterable<Uint8Array>) {
    heldCopy(from, thread);
    const find = () => db.prepare('SELECT size, type FROM files WHERE thread = ? AND id = ?').get(thread, id);
    if (!find()) throw new Refusal(404, 'The copy doesn’t mention this file.');
    const data = await readAll(body, libraryLimits.attachment);
    await room(data.length);
    // The copy can change while the bytes arrive.
    heldCopy(from, thread);
    const row = find();
    if (!row || Number(row.size) !== data.length)
      throw new Refusal(400, 'This isn’t the file the chat mentions.');
    if (String(row.type).startsWith('image/') && imageType(data) !== row.type)
      throw new Refusal(400, 'This isn’t the file the chat mentions.');
    // This host took the chat over without this file, so the chat itself needs it.
    if (!away(thread) && !(await options.supply?.(thread, { id, type: String(row.type), data })))
      throw new Refusal(409, 'Open this chat’s project first.');
    db.prepare('UPDATE files SET data = ? WHERE thread = ? AND id = ?').run(data, thread, id);
    if (!lacking(thread)) options.arrived?.(thread);
    return true;
  }

  async function* capped(body: AsyncIterable<Uint8Array>, limit: number) {
    let size = 0;
    for await (const chunk of body) {
      size += chunk.length;
      if (size > limit) throw new Overflow();
      yield chunk;
    }
  }

  async function storeBundle(
    from: string,
    thread: string,
    body: AsyncIterable<Uint8Array>,
    stop: AbortSignal,
  ) {
    if (!heldCopy(from, thread)) return;
    await room(0);
    await mkdir(temporary, { recursive: true, mode: 0o700 });
    const file = join(temporary, randomUUID() + '.bundle');
    try {
      await pipeline(
        capped(body, libraryLimits.bundle),
        createWriteStream(file, { flags: 'wx', mode: 0o600 }),
        {
          signal: stop,
        },
      );
      await room((await stat(file)).size);
      return await imports(async () => {
        const copy = heldCopy(from, thread);
        const project = await matching(copy);
        const cwd = project?.cwd ?? bare(copy);
        try {
          if (!project) {
            const commit = offers.get(from)?.get(thread)?.checkpoint;
            await bareRepository(cwd, commit?.length === 64 ? 'sha256' : 'sha1', signal);
          }
          const commit = await importBundle(cwd, file, checkpointRef(thread), copyRef(from, thread), signal);
          const now = held.get(thread);
          if (now?.host !== from || now.project !== copy.project) {
            // Dropped while it was being checked.
            await dropRef(cwd, copyRef(from, thread), signal);
            throw new Refusal(404, 'No copy here.');
          }
          const before = { ...now };
          now.checkpoint = commit;
          now.place = project?.id ?? null;
          db.prepare('UPDATE copies SET checkpoint = ?, place = ? WHERE id = ?').run(
            commit,
            now.place,
            thread,
          );
          if (before.checkpoint && before.place !== now.place) void clearFiles([before]);
          return true;
        } catch (error) {
          if (error instanceof Refusal) throw error;
          signal.throwIfAborted();
          throw new Refusal(422, 'Git refused this checkpoint.');
        }
      });
    } finally {
      await rm(file, { force: true });
    }
  }

  async function sendBundle(thread: string, have: string[], stop: AbortSignal) {
    const row = checkpoints.get(thread);
    const { source } = ownChat(thread);
    const commit = row?.commit;
    if (!commit || row.project !== source.id || !repository(source.cwd))
      throw new Refusal(404, 'This chat has no checkpoint.');
    await mkdir(temporary, { recursive: true, mode: 0o700 });
    const file = join(temporary, randomUUID() + '.bundle');
    try {
      await exports(() =>
        exportBundle(source.cwd, checkpointRef(thread), commit, have, file, AbortSignal.any([signal, stop])),
      );
      const { size } = await stat(file);
      const stream = createReadStream(file);
      stream.once('close', () => void rm(file, { force: true }).catch(() => {}));
      return { size, stream };
    } catch (error) {
      await rm(file, { force: true });
      if (error instanceof TooLarge) throw new Refusal(413, 'This project is too large to copy.');
      signal.throwIfAborted();
      throw new Refusal(404, 'This checkpoint isn’t available.');
    }
  }

  // ---------------------------------------------------------------------------
  // The sidebar

  let rows:
    | (Omit<ProjectThread, 'copy'> & { copy: { host: string; projectName: string; repo?: string } })[]
    | undefined;
  /** Chats on the owner's other computers, newest first, without any that this host owns. */
  function threads(): ProjectThread[] {
    // The desktop can still ask while it switches to another project.
    if (signal.aborted) return [];
    rows ??= db
      .prepare(
        `SELECT row FROM (SELECT row, activity, row_number() OVER (PARTITION BY host, project ORDER BY activity DESC) AS n
         FROM copies) WHERE n <= 200 ORDER BY activity DESC LIMIT 2000`,
      )
      .all()
      .map((row) => JSON.parse(String(row.row)));
    return rows!.flatMap((row) => {
      const from = hosts.get(row.copy.host);
      if (!from || !away(row.id)) return [];
      const seen = held.get(row.id)?.behind ?? from.seen;
      return [{ ...row, copy: { ...row.copy, computer: from.name, seen } }];
    });
  }

  function share(project: string, value: boolean) {
    const known = sources().some((source) => source.id === project);
    if (!known) throw new Refusal(404, 'This project is not saved on this computer.');
    if (value === !kept.has(project)) return;
    if (value) db.prepare('DELETE FROM kept WHERE project = ?').run(project);
    else db.prepare('INSERT OR IGNORE INTO kept VALUES(?)').run(project);
    if (value) kept.delete(project);
    else kept.add(project);
    if (value) observe(project);
    options.changed?.();
  }

  // ---------------------------------------------------------------------------
  // Requests

  type Answer = {
    status?: number;
    type?: string;
    size?: number;
    headers?: Record<string, string>;
    body: SideBody | Uint8Array;
  };
  const answer = (value: unknown): Answer => ({ body: JSON.stringify(value) });

  async function route(
    method: string,
    url: URL,
    body: { read: AsyncIterable<Uint8Array>; json: boolean } | undefined,
    stop: AbortSignal,
  ): Promise<Answer> {
    const path = url.pathname.slice(libraryPrefix.length);
    const get = method === 'GET';
    const fixed = { manifest: 'GET', offer: 'POST', superseded: 'POST', copy: 'POST' } as Record<
      string,
      string
    >;
    const thread = routes.thread.exec(path);
    const file = routes.attachment.exec(path);
    const project = routes.share.exec(path);
    if (!(path in fixed) && !thread && !file && !project) throw new Refusal(404, 'Not found');
    if (fixed[path] && fixed[path] !== method) throw new Refusal(405, 'Use ' + fixed[path] + '.');
    if (!get && method !== 'POST') throw new Refusal(405, 'Read or send a copy.');
    const binary = !!file || thread?.[1] === 'checkpoint';
    if (thread?.[1] === 'copy' && !get) throw new Refusal(405, 'Send copies to /api/library/copy.');
    if (!get && (!body || body.json === binary)) throw new Refusal(415, 'Invalid request');
    const list = async () => json(await readAll(body!.read, libraryLimits.list));

    if (path === 'manifest') {
      const current = await offerOwn();
      const headers = { etag: current.tag };
      if (url.searchParams.get('not') === current.tag) return { status: 304, headers, body: '' };
      return { headers, body: current.body };
    }
    if (path === 'offer') {
      const parsed = libraryManifest.safeParse(await list());
      if (!parsed.success) throw new Refusal(400, 'Invalid offer.');
      return answer(await offering(() => offer(parsed.data)));
    }
    if (path === 'superseded') {
      const parsed = supersededReport.safeParse(await list());
      if (!parsed.success) throw new Refusal(400, 'Invalid list.');
      await refresh();
      for (const { id, confirmed: sure, ...next } of parsed.data) {
        // What a move prepared here belongs to that move until it ends.
        if (!chats.has(id) || next.host === host || owners.get(id)?.ready) continue;
        const last = ownerOf(id);
        const known = last.host === next.host && last.epoch === next.epoch;
        if (known ? sure && handover(id) === 'claimed' : beats(next, last))
          release(id, next.host, next.epoch, sure ? 'taken' : 'claimed');
      }
      return answer(true);
    }
    if (path === 'copy') {
      const from = hostId.safeParse(url.searchParams.get('host'));
      if (!from.success) throw new Refusal(400, 'Name the host.');
      return answer(await store(from.data, body!.read));
    }
    if (project) {
      const id = hostProjectId.safeParse(project[1]);
      if (!id.success) throw new Refusal(404, 'Not found');
      if (!get) {
        const parsed = shareRequest.safeParse(await list());
        if (!parsed.success) throw new Refusal(400, 'Choose whether to share this project.');
        share(id.data, parsed.data.shared);
      } else if (!sources().some((source) => source.id === id.data)) throw new Refusal(404, 'Not found');
      return answer({ shared: !kept.has(id.data) });
    }
    // Right after a start nothing has been read yet.
    if (get && (thread ?? file)?.includes(host)) await refresh();
    if (thread) {
      const [, kind, from, id] = thread;
      if (kind === 'copy') {
        if (from !== host) {
          heldCopy(from, id);
          return { body: String(db.prepare('SELECT data FROM copies WHERE id = ?').get(id)!.data) };
        }
        const { chat, source, family } = ownChat(id);
        let copy: ThreadCopy;
        try {
          copy = copyOf(source, family);
        } catch {
          throw new Refusal(404, 'Chat not shared.');
        }
        const text = JSON.stringify(copy);
        if (Buffer.byteLength(text) > libraryLimits.copy)
          throw new Refusal(413, 'This chat is too large to copy.');
        // The next list names exactly what was sent. Otherwise it would be asked for again.
        const hash = copyHash(copy);
        if (chat.hash !== hash)
          keep({
            ...chat,
            hash,
            made: copy.at,
            key: keyOf(source, family.map(outline)),
            busy: !!source.open && family.some((t) => working(t.status)),
          });
        return { body: text };
      }
      if (get) {
        if (from !== host) throw new Refusal(404, 'Not found');
        const have = (url.searchParams.get('have') ?? '').split(',').slice(0, libraryLimits.have);
        const { size, stream } = await sendBundle(id, have, stop);
        return { type: 'application/octet-stream', size, body: stream };
      }
      return answer(await storeBundle(from, id, body!.read, AbortSignal.any([signal, stop])));
    }
    const [, from, id, name] = file!;
    if (!get) return answer(await storeFile(from, id, name, body!.read));
    let data: Uint8Array | undefined;
    if (from === host) {
      // After a takeover this can be the only computer that has a file.
      const { source, family } = ownChat(id, true);
      if (!copyFiles({ family } as ThreadCopy).some((item) => item.id === name))
        throw new Refusal(404, 'Attachment not found');
      data = source.open
        ? source.open.engine.attachment(name)?.data
        : closedChats(source.db, (chat) => chat.attachment(name));
    } else {
      heldCopy(from, id);
      data = db.prepare('SELECT data FROM files WHERE thread = ? AND id = ?').get(id, name)?.data as
        Uint8Array | undefined;
    }
    if (!data) throw new Refusal(404, 'Attachment not found');
    // Only a real picture is shown in a page. Everything else is a download.
    const image = imageType(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    return {
      type: image ?? 'application/octet-stream',
      size: data.length,
      headers: image ? undefined : { 'content-disposition': 'attachment' },
      body: data,
    };
  }
  const offering = lane();
  let writes = 0;

  async function respond(
    method: string,
    path: string,
    body: { read: AsyncIterable<Uint8Array>; json: boolean } | undefined,
    stop: AbortSignal,
  ): Promise<SideReply> {
    let reply: Answer;
    const writing = method === 'POST' && !options.draining?.();
    if (writing) writes++;
    try {
      if (signal.aborted) throw new Refusal(503, 'Service stopped.');
      if (method === 'POST' && !writing) throw new Refusal(503, 'Update pending');
      reply = await route(method, new URL(path, 'http://library'), body, stop);
    } catch (error) {
      if (signal.aborted) reply = { status: 503, ...answer('Service stopped.') };
      else if (error instanceof Refusal) reply = { status: error.status, ...answer(error.message) };
      else if (error instanceof Overflow) reply = { status: 413, ...answer('Request too large') };
      else reply = { status: 500, ...answer('Operation failed. Check service health.') };
    } finally {
      if (writing && --writes === 0 && options.draining?.()) options.changed?.();
    }
    const data = typeof reply.body === 'string' ? Buffer.from(reply.body) : reply.body;
    const size = reply.size ?? (data instanceof Uint8Array ? data.length : undefined);
    return {
      status: reply.status ?? 200,
      headers: new Headers({
        ...(reply.status !== 304 && { 'content-type': reply.type ?? 'application/json' }),
        ...(size !== undefined && { 'content-length': String(size) }),
        ...reply.headers,
      }),
      body: data instanceof Uint8Array ? Readable.from(data.length ? [data] : []) : data,
    };
  }

  return {
    respond,
    writing: () => writes > 0,
    /** The same routes without HTTP or a session, for code in this process. */
    side: {
      request: (method, path, body, stop = signal) =>
        respond(
          method,
          path,
          body === undefined
            ? undefined
            : typeof body === 'string'
              ? { read: Readable.from([Buffer.from(body)]), json: true }
              : { read: body, json: false },
          stop,
        ),
    } satisfies LibrarySide as LibrarySide,
    threads,
    epochOf,
    release,
    claim,
    /** Another host owns this chat, so it must not run here. */
    released: (thread: string) => !!away(thread),
    /** The other host that owns this chat, if one does. */
    away,
    expect,
    /** The copy this host is ready to take over, if it is. */
    ready: (thread: string) => owners.get(thread)?.ready ?? undefined,
    /** When this host last learned who owns the chat, or got ready for it. */
    since: (thread: string) => owners.get(thread)?.at ?? 0,
    handover,
    /** The highest epoch at which this host itself had or gave away the chat. */
    ownEpoch: (thread: string) => owners.get(thread)?.epoch ?? 0,
    secret,
    complete,
    bring,
    /** The project of one of this host's chats, also while that is closed. */
    projectOf: async (thread: string) => {
      await refresh();
      return chats.get(thread)?.project;
    },
    /** A project as other computers see it. */
    describe: (project: string): SharedProject | undefined =>
      sources().find((source) => source.id === project),
    nameOf: (other: string) => hosts.get(other)?.name,
    shared: (project: string) => !kept.has(project),
    checkpoint,
    observe,
    opened,
    async close() {
      abort.abort(new Error('Service stopped'));
      for (const timer of timers.values()) clearTimeout(timer);
      await Promise.allSettled([
        reading,
        turns(async () => {}),
        imports(async () => {}),
        exports(async () => {}),
        offering(async () => {}),
      ]);
      saved.close();
      db.close();
    },
  };
}
export type Library = NonNullable<ReturnType<typeof openLibrary>>;

function realpath(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function json(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Refusal(400, 'Invalid JSON');
  }
}

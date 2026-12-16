// Ownership is keyed by the project and immutable thread ID. Never adopt a directory
// by name, even after a crash. Only Git may remove a registered worktree.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir, statfs } from 'node:fs/promises';
import { DEFAULT_ADMISSION_POLICY } from './admission.ts';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const run = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const stat = (path: string) => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const same = (a: string, b: string) => relative(a, b) === '';
const contains = (a: string, b: string) => {
  const part = relative(a, b);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
};

function identity(path: string, file = false) {
  const s = stat(path);
  if (
    !s ||
    !s.ino ||
    (file ? !s.isFile() || s.nlink !== 1n : !s.isDirectory()) ||
    !same(realpathSync.native(path), path)
  )
    throw Error('Workspace path is missing or unsafe.');
  return [s.dev, s.ino, s.birthtimeNs].join('/');
}
function small(path: string) {
  identity(path, true);
  if (stat(path)!.size > 8192n) throw Error('Invalid Git metadata.');
  return readFileSync(path, 'utf8').replace(/\r?\n$/, '');
}
function privateDir(path: string) {
  if (!stat(path)) mkdirSync(path, { mode: 0o700 });
  identity(path);
  const s = stat(path)!;
  if (process.platform !== 'win32' && (s.uid !== BigInt(process.getuid!()) || (s.mode & 0o077n) !== 0n))
    throw Error('Hive workspaces require a private directory.');
}

async function git(cwd: string, args: string[], signal?: AbortSignal) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  try {
    const { stdout } = await run(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.untrackedCache=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'submodule.recurse=false',
        '-c',
        'worktree.useRelativePaths=false',
        '-c',
        'core.sparseCheckout=false',
        '-c',
        'core.ignoreStat=false',
        ...args,
      ],
      {
        cwd,
        windowsHide: true,
        timeout: 60000,
        signal,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
        env: {
          ...env,
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_NO_REPLACE_OBJECTS: '1',
          GIT_NO_LAZY_FETCH: '1',
          GIT_LFS_SKIP_SMUDGE: '1',
        },
      },
    );
    return stdout;
  } catch {
    signal?.throwIfAborted();
    throw Error('Git could not verify or update this worktree.');
  }
}

async function tree(
  project: string,
  base: string,
  signal?: AbortSignal,
  reserve?: (bytes: number) => Promise<void>,
) {
  let bytes = 0;
  const entries = (
    await git(project, ['ls-tree', reserve ? '-rlz' : '-rz', '--full-tree', base], signal)
  ).split('\0');
  const files = new Map<string, string>();
  for (const entry of entries) {
    if (!entry) continue;
    const match = /^100(?:644|755) blob ([0-9a-f]+)(?: +([0-9]+))?\t(.+)$/s.exec(entry);
    if (
      !match ||
      !oid.test(match[1]) ||
      /[\\\uFFFD]/.test(match[3]) ||
      match[3].split('/').some((p) => !p || /^(?:\.|\.\.|\.git)$/i.test(p))
    )
      throw Error('Workspaces require ordinary tracked files, without links or submodules.');
    if (reserve) {
      // Estimate space for directory entries, allocation rounding and Git metadata.
      bytes += Number(match[2]) + 8192;
      if (!Number.isSafeInteger(bytes)) throw Error('Unknown worktree size.');
    }
    files.set(match[3], match[1]);
  }
  await reserve?.(bytes);
  return files;
}

// Git status alone misses empty directories, ignored paths and some index hints.
// Walk only known tracked directories, never descend into unexpected content.
async function pristine(path: string, files: Map<string, string>) {
  const directories = new Set<string>();
  for (const name of files.keys()) {
    for (let slash = name.indexOf('/'); slash >= 0; slash = name.indexOf('/', slash + 1))
      directories.add(name.slice(0, slash));
  }
  let budget = 512 * 1024 * 1024;
  async function walk(prefix: string): Promise<boolean> {
    for (const entry of await readdir(join(path, prefix), { withFileTypes: true })) {
      if (!prefix && entry.name === '.git') continue;
      const name = prefix + entry.name;
      const full = join(path, name);
      if (entry.isDirectory() && directories.has(name)) {
        identity(full);
        if (!(await walk(name + '/'))) return false;
        continue;
      }
      const expected = files.get(name);
      if (!expected || !entry.isFile()) return false;
      const meta = await lstat(full);
      if (!meta.isFile() || meta.nlink !== 1 || (budget -= meta.size) < 0) return false;
      const hash = createHash(expected.length === 40 ? 'sha1' : 'sha256').update('blob ' + meta.size + '\0');
      for await (const chunk of createReadStream(full)) hash.update(chunk);
      if (hash.digest('hex') !== expected) return false;
      files.delete(name);
    }
    return true;
  }
  return (await walk('')) && !files.size;
}

// Never replace or adopt an unverifiable checkout. Only pass fixed reason codes
// across the provider boundary, since Git errors may contain private paths.
export const workspaceUnusable = 'HIVE_WORKSPACE_UNUSABLE';
export class WorkspaceUnusableError extends Error {
  readonly code = workspaceUnusable;
  constructor(
    message: string,
    readonly reason?: 'registration' | 'branch',
  ) {
    super(message);
    this.name = 'WorkspaceUnusableError';
  }
}

interface Row {
  id: string;
  base: string;
  created: number;
  pin: number;
  state: string;
  owner: string | null;
  /** The folder and Git registration, when they don't carry the thread's own ID. */
  folder: string | null;
}

export const workspaceSpace = 'HIVE_WORKSPACE_SPACE';
type Space = (path: string) => Promise<{ bavail: number; blocks: number; bsize: number }>;
export function openWorkspaces(root: string, project: string, space: Space = statfs) {
  if (
    !isAbsolute(root) ||
    !isAbsolute(project) ||
    !stat(root)?.isDirectory() ||
    !stat(project)?.isDirectory()
  )
    throw Error('Choose an existing local project and Hive directory.');
  root = realpathSync.native(root);
  project = realpathSync.native(project);
  if (contains(project, root) || contains(root, project))
    throw Error('Keep the Git project and Hive data separate.');
  privateDir(root);
  const dot = join(project, '.git');
  identity(dot);
  const parent = join(root, 'workspaces');
  privateDir(parent);
  const scope = join(parent, createHash('sha256').update(project).digest('hex').slice(0, 24));
  privateDir(scope);
  const ledger = join(parent, 'ownership.sqlite');
  for (const suffix of ['', '-journal', '-wal', '-shm'])
    if (stat(ledger + suffix)) identity(ledger + suffix, true);
  const db = new DatabaseSync(ledger);
  db.exec(`
    PRAGMA busy_timeout=2500;
    CREATE TABLE IF NOT EXISTS workspaces(
      project TEXT,id TEXT,base TEXT,created INTEGER,pin INTEGER DEFAULT 0,state TEXT,owner TEXT,
      PRIMARY KEY(project,id));
    CREATE TABLE IF NOT EXISTS workspace_audit(
      project TEXT,id TEXT,at INTEGER,event TEXT);`);
  // A chat can leave for another computer and come back, or leave work behind here.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('workspaces') WHERE name='folder'").get())
    db.exec('ALTER TABLE workspaces ADD COLUMN folder TEXT');
  function anchors() {
    return [root, parent, scope, project, dot]
      .map((p) => identity(p))
      .concat(identity(ledger, true))
      .join(':');
  }
  const initial = anchors();
  function guard() {
    if (anchors() !== initial) throw Error('Workspace location changed.');
    const admin = join(dot, 'worktrees');
    if (stat(admin)) identity(admin);
  }
  function known(id: string) {
    if (typeof id !== 'string' || !uuid.test(id)) throw Error('Invalid workspace ID.');
    return id;
  }
  const folderOf = (id: string) => known(row(id)?.folder ?? id);
  const location = (id: string) => join(scope, folderOf(id));
  const registration = (id: string) => join(dot, 'worktrees', folderOf(id));
  function row(id: string) {
    known(id);
    return db.prepare('SELECT * FROM workspaces WHERE project=? AND id=?').get(project, id) as unknown as
      Row | undefined;
  }
  function audit(id: string, event: string) {
    db.prepare('INSERT INTO workspace_audit VALUES(?,?,?,?)').run(project, id, Date.now(), event);
  }
  function owner(id: string, expectedBase?: string) {
    guard();
    const path = location(id);
    const admin = registration(id);
    const link = join(path, '.git');
    const back = join(admin, 'gitdir');
    const common = join(admin, 'commondir');
    const key = [
      initial,
      identity(path),
      identity(admin),
      identity(link, true),
      identity(back, true),
      identity(common, true),
    ].join(':');
    const forward = small(link);
    const head = small(join(admin, 'HEAD'));
    if (
      !forward.startsWith('gitdir: ') ||
      !same(resolve(path, forward.slice(8)), admin) ||
      !same(resolve(admin, small(back)), link) ||
      !same(resolve(admin, small(common)), dot) ||
      (!oid.test(head) && !/^ref: refs\/heads\/[^\x00-\x20\x7f\\\uFFFD]+$/.test(head)) ||
      (expectedBase !== undefined && head !== expectedBase)
    )
      throw Error('Workspace registration or HEAD changed.');
    return { key, head };
  }
  function registeredHead(id: string, expectedBase?: string) {
    try {
      const r = row(id);
      if (r?.state === 'ready' && (expectedBase === undefined || r.base === expectedBase)) {
        const { key, head } = owner(id, expectedBase);
        if (r.owner === key) return head;
      }
    } catch {
      /* Missing, replaced or unverifiable worktree. */
    }
    return null;
  }
  function path(id: string, expectedBase?: string) {
    return registeredHead(id, expectedBase) ? location(id) : null;
  }
  // A turn can create a branch in its own checkout. Before dispatch, have Git
  // confirm the exact local ref, commit and sole checkout, including the main
  // worktree. Never switch branches or reset files to make a resume succeed.
  async function verifyBranch(dir: string, head: string, commit: string, signal: AbortSignal) {
    const branch = 'branch ' + head.slice('ref: '.length);
    const refKey = (name: string) => (process.platform === 'win32' ? name.toLowerCase() : name);
    const key = refKey(branch);
    const list = await git(project, ['worktree', 'list', '--porcelain', '-z'], signal);
    const matches = list
      .split('\0\0')
      .map((record) => record.split('\0'))
      .filter((fields) => fields.some((field) => refKey(field) === key));
    const [entry] = matches;
    if (
      matches.length !== 1 ||
      !entry[0].startsWith('worktree ') ||
      !same(entry[0].slice('worktree '.length), dir) ||
      !entry.includes(branch) ||
      !entry.includes('HEAD ' + commit)
    )
      throw new WorkspaceUnusableError('Workspace branch is not exclusive.', 'branch');
  }
  async function verify(dir: string, signal?: AbortSignal, expectedBase?: string) {
    const top = (await git(dir, ['rev-parse', '--show-toplevel'], signal)).trimEnd();
    if (!isAbsolute(top) || !same(top, dir)) throw Error('Expected a Git project root.');
    const config = await git(dir, ['config', '--name-only', '--list'], signal);
    if (/^(?:filter\..*\.(?:process|clean|smudge)|core\.worktree|extensions\.worktreeconfig)$/im.test(config))
      throw Error('Custom Git worktree settings or filters require manual isolation.');
    const head = (await git(dir, ['rev-parse', '--verify', 'HEAD^{commit}'], signal)).trim();
    if (!oid.test(head)) throw Error('A committed HEAD is required.');
    if (expectedBase !== undefined && head !== expectedBase)
      throw Error('Git HEAD does not match the paired task revision.');
    return head;
  }
  function leadBase(id: string, existingWorker: boolean) {
    const lead = row(id);
    // Successful cleanup retains the original commit. It can validate a worker
    // we already own, but must never authorize provisioning a new one.
    const cleaned = existingWorker && lead?.state === 'removed';
    if (!lead || !oid.test(lead.base) || (!cleaned && !path(id)))
      throw new WorkspaceUnusableError('Lead workspace is unavailable. Start a new thread.');
    return lead.base;
  }
  // The workspace volume can be different from the project volume. Check
  // each extra checkout inside the serialized queue, before reserving its ID.
  async function reserve(bytes: number) {
    const disk = await space(scope).catch(() => null);
    const { minDiskBytes, minDiskFraction } = DEFAULT_ADMISSION_POLICY;
    if (
      !disk ||
      ![disk.bavail, disk.blocks, disk.bsize].every((n) => Number.isSafeInteger(n) && n > 0) ||
      disk.bavail > disk.blocks ||
      disk.bavail * disk.bsize - bytes < Math.max(minDiskBytes, disk.blocks * disk.bsize * minDiskFraction)
    )
      throw Object.assign(Error('Insufficient or unknown worktree space.'), { code: workspaceSpace });
  }
  async function acquire(
    id: string,
    signal: AbortSignal,
    fromLead?: string,
    expectedBase?: string,
  ): Promise<string> {
    signal.throwIfAborted();
    guard();
    const dir = location(id);
    if (expectedBase !== undefined) {
      if (typeof expectedBase !== 'string' || !oid.test(expectedBase))
        throw Error('Invalid paired task revision.');
      if (fromLead !== undefined) throw Error('A paired task cannot inherit a lead workspace.');
    }
    if (fromLead !== undefined) {
      location(fromLead);
      if (fromLead === id) throw Error('Worker and lead workspace IDs must differ.');
    }
    const r = row(id);
    if (r) {
      const head = registeredHead(id, expectedBase);
      if (!head)
        throw new WorkspaceUnusableError(
          'Workspace was removed, interrupted or replaced. Start a new thread.',
          r.state === 'ready' && expectedBase === undefined ? 'registration' : undefined,
        );
      if (expectedBase !== undefined) await verify(project, signal, expectedBase);
      const commit = await verify(dir, signal, expectedBase);
      if (!oid.test(head)) await verifyBranch(dir, head, commit, signal);
      if (registeredHead(id, expectedBase) !== head)
        throw new WorkspaceUnusableError(
          'Workspace registration changed. Start a new thread.',
          'registration',
        );
      signal.throwIfAborted();
      if (fromLead !== undefined && r.base !== leadBase(fromLead, true))
        throw new WorkspaceUnusableError('Worker and lead workspace bases differ. Start a new thread.');
      return dir;
    }
    if (fromLead !== undefined) await acquire(fromLead, signal);
    const head = await verify(project, signal, expectedBase);
    const base = fromLead === undefined ? head : leadBase(fromLead, false);
    const extra = fromLead !== undefined || expectedBase !== undefined;
    await tree(project, base, signal, extra ? reserve : undefined);
    // The paired project's HEAD may have moved during the tree and volume checks.
    if (expectedBase !== undefined) await verify(project, signal, expectedBase);
    signal.throwIfAborted();
    guard();
    if (fromLead !== undefined && base !== leadBase(fromLead, false))
      throw new WorkspaceUnusableError('Lead workspace base changed. Start a new thread.');
    if (stat(dir) || stat(registration(id)))
      throw new WorkspaceUnusableError('Workspace already exists outside the ledger. Start a new thread.');
    db.prepare("INSERT INTO workspaces(project,id,base,created,state) VALUES(?,?,?,?,'creating')").run(
      project,
      id,
      base,
      Date.now(),
    );
    audit(id, 'creating');
    // The ID is now reserved for good. A stop from here on must not kill Git halfway:
    // a row left in 'creating' can never be adopted, so the thread would be unusable.
    // Finish the bounded creation, record ownership, and only then honor the stop.
    try {
      mkdirSync(dir, { mode: 0o700 });
      const created = identity(dir);
      await git(project, ['worktree', 'add', '--detach', dir, base]);
      if ((await verify(dir)) !== base || created !== identity(dir))
        throw Error('Workspace creation changed unexpectedly.');
      const { key } = owner(id, base);
      db.prepare("UPDATE workspaces SET state='ready',owner=? WHERE project=? AND id=?").run(
        key,
        project,
        id,
      );
      audit(id, 'ready');
    } catch {
      // Whatever exists on disk is partial or unverified. Leave it and the row alone.
      try {
        audit(id, 'creation interrupted');
      } catch {
        /* The typed failure below matters more than the audit line. */
      }
      throw new WorkspaceUnusableError('Workspace creation did not finish. Start a new thread.');
    }
    signal.throwIfAborted();
    return dir;
  }
  /** Hands a worktree to another ID. Its folder stays where it is. */
  function rename(id: string, to: string) {
    const r = row(id);
    if (!r || row(to)) return;
    db.prepare('UPDATE workspaces SET id=?,folder=? WHERE project=? AND id=?').run(
      known(to),
      folderOf(id),
      project,
      id,
    );
    audit(to, 'renamed from ' + id);
  }
  /**
   * A worktree with the files of `snapshot`, for a thread that comes from another
   * computer. The snapshot's parent is what was committed there, and the rest shows
   * up as uncommitted changes. An older worktree of the same thread is kept under an
   * ID of its own.
   */
  async function adopt(id: string, snapshot: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    guard();
    if (!oid.test(snapshot)) throw Error('Invalid snapshot.');
    const main = await verify(project, signal);
    const head = (await git(project, ['rev-parse', '--verify', snapshot + '^1^{commit}'], signal)).trim();
    if (!oid.test(head)) throw Error('Invalid snapshot.');
    await tree(project, snapshot, signal, reserve);
    // What the chat committed itself counts as its changes too.
    const shared = await git(project, ['merge-base', main, head], signal).then(
      (text) => text.trim(),
      () => '',
    );
    const base = oid.test(shared) ? shared : head;
    const folder = randomUUID();
    if (row(id)) rename(id, randomUUID());
    db.prepare(
      "INSERT INTO workspaces(project,id,base,created,state,folder) VALUES(?,?,?,?,'creating',?)",
    ).run(project, id, base, Date.now(), folder);
    audit(id, 'creating from a snapshot');
    const dir = location(id);
    try {
      mkdirSync(dir, { mode: 0o700 });
      const created = identity(dir);
      await git(project, ['worktree', 'add', '--detach', dir, snapshot]);
      await git(dir, ['reset', '--quiet', '--mixed', head]);
      if ((await verify(dir)) !== head || created !== identity(dir))
        throw Error('Workspace creation changed unexpectedly.');
      const { key } = owner(id, head);
      db.prepare("UPDATE workspaces SET state='ready',owner=? WHERE project=? AND id=?").run(
        key,
        project,
        id,
      );
      audit(id, 'ready');
    } catch {
      try {
        audit(id, 'creation interrupted');
      } catch {
        /* The typed failure below matters more than the audit line. */
      }
      throw new WorkspaceUnusableError('Workspace creation did not finish.');
    }
    return dir;
  }
  // The checks a first acquire would make, without reserving anything.
  async function supported(signal?: AbortSignal) {
    try {
      guard();
      await tree(project, await verify(project, signal), signal);
      return true;
    } catch {
      return false;
    }
  }
  async function inspect(id: string): Promise<string | null> {
    try {
      const r = row(id);
      if (!r || r.state !== 'ready') return 'Workspace unavailable or interrupted.';
      if (r.pin) return 'Workspace is pinned.';
      const dir = path(id);
      if (!dir) return 'Workspace identity or registration changed.';
      const admin = registration(id);
      if (!oid.test(small(join(admin, 'HEAD')))) return 'Workspace is on a local branch.';
      if (
        [
          'locked',
          'index.lock',
          'HEAD.lock',
          'MERGE_HEAD',
          'REBASE_HEAD',
          'rebase-merge',
          'rebase-apply',
          'CHERRY_PICK_HEAD',
          'BISECT_START',
          'sequencer',
          'REVERT_HEAD',
        ].some((k) => stat(join(admin, k)))
      )
        return 'Workspace is locked or a Git operation is unfinished.';
      if (!oid.test(r.base) || (await verify(project)) !== r.base || (await verify(dir)) !== r.base)
        return 'Project or workspace HEAD has moved.';
      const history = await git(dir, ['reflog', 'show', '--format=%H', 'HEAD']);
      if (
        history
          .trim()
          .split(/\s+/)
          .some((h) => h && h !== r.base)
      )
        return 'Workspace history contains other commits.';
      const index = await git(dir, ['ls-files', '-v', '--stage', '-z']);
      if (index.split('\0').some((i) => i && !/^H 100(?:644|755) [a-f0-9]+ 0\t/.test(i)))
        return 'Workspace index contains hidden or unmerged changes.';
      if (
        await git(dir, [
          'status',
          '--porcelain=v1',
          '--ignored=matching',
          '--untracked-files=all',
          '--ignore-submodules=none',
          '-z',
        ])
      )
        return 'Workspace contains changes, ignored or untracked files.';
      if (!(await pristine(dir, await tree(project, r.base))))
        return 'Workspace contains additional or unverifiable data.';
      if (
        (await verify(project)) !== r.base ||
        path(id) !== dir ||
        row(id)?.pin ||
        small(join(admin, 'HEAD')) !== r.base
      )
        return 'Workspace changed during inspection.';
      return null;
    } catch {
      return 'Cannot safely verify this workspace.';
    }
  }
  async function clean(id: string) {
    if (typeof id !== 'string' || !uuid.test(id)) return false;
    if ((await inspect(id)) !== null) {
      if (row(id)) audit(id, 'blocked');
      return false;
    }
    const base = row(id)?.base;
    const dir = base && path(id, base);
    if (!dir) return false;
    const claim = db
      .prepare("UPDATE workspaces SET state='removing' WHERE project=? AND id=? AND state='ready' AND pin=0")
      .run(project, id);
    if (!claim.changes) return false;
    audit(id, 'removing');
    try {
      await git(project, ['worktree', 'remove', dir]);
      if (stat(dir) || stat(registration(id))) throw Error();
      db.prepare("UPDATE workspaces SET state='removed' WHERE project=? AND id=?").run(project, id);
      audit(id, 'removed');
      return true;
    } catch {
      audit(id, 'removal interrupted');
      return false;
    }
  }
  function list() {
    const rows = db
      .prepare("SELECT * FROM workspaces WHERE project=? AND state!='removed' ORDER BY created")
      .all(project) as unknown as Row[];
    return rows.map(({ id, base, pin, created }) => ({ id, path: location(id), base, pin: !!pin, created }));
  }
  function pin(id: string, value: boolean) {
    if (!row(id) || typeof value !== 'boolean') throw Error('Invalid workspace.');
    const changed = db
      .prepare("UPDATE workspaces SET pin=? WHERE project=? AND id=? AND state!='removed'")
      .run(+value, project, id);
    if (!changed.changes) throw Error('Workspace was removed.');
    audit(id, value ? 'pinned' : 'unpinned');
  }
  // IDs stay reserved after cleanup, so a thread cannot get a second worktree here.
  const used = (id: string) => !!row(id);
  return {
    acquire,
    adopt,
    rename,
    supported,
    used,
    path,
    list,
    pin,
    inspect,
    clean,
    close: () => db.close(),
  };
}

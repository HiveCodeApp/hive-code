import { spawn } from 'node:child_process';
import { access, constants, copyFile, lstat, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { libraryLimits } from '../../../packages/contracts/src/library.ts';
import { keepsKeys } from '../../../packages/core/src/secrets.ts';

// The files of a chat as Git commits, and the bundles that carry them. Every
// command here leaves the index, HEAD, the branches and the files as they are.

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export const checkpointRef = (thread: string) => 'refs/hive/checkpoints/' + thread;
export const copyRef = (host: string, thread: string) => `refs/hive/copies/${host}/${thread}`;

export class GitError extends Error {}
/** It can't be sent or stored, and trying again won't help until the chat changes. */
export class TooLarge extends Error {}

type Options = {
  signal: AbortSignal;
  env?: Record<string, string>;
  input?: string;
  /** Milliseconds. A large repository can take a while, at low priority. */
  timeout?: number;
  ok?: number[];
};

// Settings a repository or its owner can have that would run a program, change
// what is stored or write somewhere else.
const settings = [
  // A private copy nests the project, host and thread IDs under the user's home.
  ['core.longpaths', 'true'],
  ['core.fsmonitor', 'false'],
  ['core.untrackedCache', 'false'],
  ['core.splitIndex', 'false'],
  ['core.logAllRefUpdates', 'false'],
  ['core.safecrlf', 'false'],
  ['commit.gpgSign', 'false'],
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
  ['pack.threads', '2'],
  ['protocol.allow', 'never'],
  ['protocol.file.allow', 'always'],
];

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
  GIT_NO_LAZY_FETCH: '1',
  GIT_NO_REPLACE_OBJECTS: '1',
  LC_ALL: 'C',
};

/** Runs Git at low priority, so agents never wait for it. Its messages can name paths and are dropped. */
function git(cwd: string, args: string[], options: Options, extra: string[][] = []): Promise<string> {
  const config = [...settings, ['core.hooksPath', join(cwd, '.git', 'hive-no-hooks')], ...extra];
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['--no-pager', ...args], {
      cwd,
      windowsHide: true,
      signal: options.signal,
      timeout: options.timeout ?? 120000,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...env,
        GIT_CONFIG_COUNT: String(config.length),
        ...Object.fromEntries(
          config.flatMap(([key, value], i) => [
            ['GIT_CONFIG_KEY_' + i, key],
            ['GIT_CONFIG_VALUE_' + i, value],
          ]),
        ),
        ...options.env,
      },
    });
    if (child.pid)
      try {
        setPriority(child.pid, 10);
      } catch {
        // It already ended, or this system doesn't allow it.
      }
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 64 * 1024 * 1024) child.kill();
      else chunks.push(chunk);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(options.input ?? '');
    child.once('error', () => reject(new GitError('Git ' + args[0])));
    child.once('close', (code) =>
      code !== null && (code === 0 || options.ok?.includes(code))
        ? resolve(Buffer.concat(chunks).toString())
        : reject(new GitError('Git ' + args[0])),
    );
  });
}

const list = (text: string) => text.split('\0').filter(Boolean);

// A clean or process filter is a program named in the configuration, such as Git LFS.
// An empty one is the same as none, and the file is stored as it is on disk.
async function withoutFilters(cwd: string, options: Options) {
  const names = list(
    await git(cwd, ['config', '-z', '--name-only', '--get-regexp', '^filter\\.'], { ...options, ok: [1] }),
  );
  const drivers = new Set(names.map((name) => name.slice(0, name.lastIndexOf('.'))));
  return [...drivers].flatMap((driver) => [
    [driver + '.clean', ''],
    [driver + '.smudge', ''],
    [driver + '.process', ''],
    [driver + '.required', 'false'],
  ]);
}

async function isFile(path: string) {
  return stat(path).then(
    (info) => info.isFile(),
    () => false,
  );
}

const untrackedFiles = 20000;
const untrackedBytes = 512 * 1024 * 1024;

/**
 * Records the files in `cwd` under the thread's checkpoint ref: what is committed,
 * changed and new, without what Git ignores. Returns the commit, the previous one
 * when nothing changed, or undefined when this folder isn't a Git repository.
 */
export async function takeCheckpoint(
  cwd: string,
  thread: string,
  temporary: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  const options: Options = { signal };
  const where = await git(cwd, ['rev-parse', '--is-inside-work-tree', '--show-prefix'], options).catch(
    (error) => {
      signal.throwIfAborted();
      if (error instanceof GitError) return '';
      throw error;
    },
  );
  // A project inside a larger repository would carry files from outside its folder.
  if (!/^true\r?\n\r?\n$/.test(where)) return;
  await mkdir(temporary, { recursive: true, mode: 0o700 });
  const scratch = await mkdtemp(join(temporary, 'index-'));
  try {
    const index = join(scratch, 'index');
    const own: Options = { ...options, env: { GIT_INDEX_FILE: index } };
    const extra = await withoutFilters(cwd, options);
    const run = (args: string[], input?: string) => git(cwd, args, { ...own, input }, extra);
    const head = (
      await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { ...options, ok: [1] })
    ).trim();
    // Starting from the real index lets Git skip every file it already knows is unchanged.
    const real = (await git(cwd, ['rev-parse', '--git-path', 'index'], options)).replace(/\r?\n$/, '');
    const source = real.startsWith('/') || /^[a-z]:/i.test(real) ? real : join(cwd, real);
    if (await isFile(source)) await copyFile(source, index);
    else if (head) await run(['read-tree', head]);

    const leftOut: string[] = [];
    const excluded = new Set<string>();
    const readable = async (path: string) => {
      const full = join(cwd, path);
      const info = await lstat(full).catch(() => undefined);
      if (!info || info.isSymbolicLink() || info.isDirectory()) return { size: 0 };
      if (!info.isFile()) return;
      const open = await access(full, constants.R_OK).then(
        () => true,
        () => false,
      );
      return open ? { size: info.size } : undefined;
    };
    const leaveOut = (path: string, why: string) => {
      if (!excluded.has(path)) leftOut.push(`${path} (${why})`);
      excluded.add(path);
    };
    for (const path of new Set(list(await run(['ls-files', '-z', '--modified'])))) {
      signal.throwIfAborted();
      const file = await readable(path);
      if (keepsKeys(path)) leaveOut(path, 'private');
      else if (!file) leaveOut(path, 'unreadable');
      else if (file.size > libraryLimits.file) leaveOut(path, 'too large');
    }
    const skip = [...excluded];
    let count = 0,
      bytes = 0;
    const added: string[] = [];
    for (const path of list(await run(['ls-files', '-z', '--others', '--exclude-standard']))) {
      signal.throwIfAborted();
      // Another repository inside this one. Its contents belong to it.
      if (path.endsWith('/')) continue;
      const file = await readable(path);
      if (keepsKeys(path)) leaveOut(path, 'private');
      else if (!file) leaveOut(path, 'unreadable');
      else if (file.size > libraryLimits.file) leaveOut(path, 'too large');
      else if (++count > untrackedFiles || (bytes += file.size) > untrackedBytes) leaveOut(path, 'too many');
      else added.push(path);
    }
    // Tracked files first, conflicts included. Then the new ones by name, so a file
    // that appeared in between waits for the next checkpoint instead of skipping the checks.
    const slow = { ...own, timeout: 600000 };
    if (await isFile(index))
      await git(
        cwd,
        ['add', '--update', '--ignore-errors', '--pathspec-from-file=-', '--pathspec-file-nul'],
        {
          ...slow,
          input: [':/', ...skip.map((path) => ':(top,exclude,literal)' + path)].join('\0'),
          ok: [1],
        },
        extra,
      );
    if (added.length)
      await git(
        cwd,
        ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'],
        { ...slow, input: added.join('\0') + '\0' },
        extra,
      );

    // A private file keeps the version that is already committed, even when a newer
    // one is staged. The same goes for a conflict in a file that was left out.
    const base = new Map<string, string>();
    const staged = list(
      head
        ? await run(['diff-index', '--cached', '--name-only', '-z', head, '--'])
        : await run(['ls-files', '-z']),
    ).filter((path) => {
      if (!keepsKeys(path)) return false;
      leaveOut(path, 'private');
      return true;
    });
    const unmerged = list(await run(['ls-files', '-z', '--unmerged'])).map((row) =>
      row.slice(row.indexOf('\t') + 1),
    );
    const restore = [...new Set([...staged, ...unmerged])];
    if (restore.length) {
      const format = await git(cwd, ['rev-parse', '--show-object-format'], options);
      const zeros = '0'.repeat(format.trim() === 'sha256' ? 64 : 40);
      if (head)
        for (const row of list(await run(['ls-tree', '-rz', '--full-tree', head]))) {
          const tab = row.indexOf('\t');
          base.set(row.slice(tab + 1), row.slice(0, tab));
        }
      const rows = restore.map((path) => {
        const entry = base.get(path)?.split(' ');
        const gone = `0 ${zeros}\t${path}\0`;
        return gone + (entry ? `${entry[0]} ${entry[2]} 0\t${path}\0` : '');
      });
      await run(['update-index', '-z', '--index-info'], rows.join(''));
    }
    const tree = (await run(['write-tree', '--missing-ok'])).trim();
    if (!oid.test(tree)) throw new GitError('Git write-tree');

    const ref = checkpointRef(thread);
    const names = leftOut.slice(0, 100).join('\n');
    const message =
      'Hive checkpoint\n' +
      (leftOut.length
        ? `\nLeft out:\n${names}\n${leftOut.length > 100 ? `and ${leftOut.length - 100} more\n` : ''}`
        : '');
    const previous = (
      await git(cwd, ['rev-parse', '--verify', '--quiet', ref + '^{commit}'], { ...options, ok: [1] })
    ).trim();
    if (previous) {
      const known = await git(
        cwd,
        ['log', '-1', '--no-show-signature', '--format=%T%n%P%n%B', previous],
        options,
      );
      if (known.trim() === `${tree}\n${head}\n${message}`.trim()) return previous;
    }
    const identity = {
      GIT_AUTHOR_NAME: 'Hive',
      GIT_AUTHOR_EMAIL: 'hive@localhost',
      GIT_COMMITTER_NAME: 'Hive',
      GIT_COMMITTER_EMAIL: 'hive@localhost',
    };
    const commit = (
      await git(cwd, ['commit-tree', '--no-gpg-sign', tree, ...(head ? ['-p', head] : [])], {
        ...options,
        env: identity,
        input: message,
      })
    ).trim();
    if (!oid.test(commit)) throw new GitError('Git commit-tree');
    await git(cwd, ['update-ref', '--no-deref', ref, commit], options);
    return commit;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Writes a bundle of one commit and everything before it that isn't in `have`. */
export async function exportBundle(
  cwd: string,
  ref: string,
  commit: string,
  have: string[],
  file: string,
  signal: AbortSignal,
) {
  const options: Options = { signal, timeout: 900000 };
  const current = (await git(cwd, ['rev-parse', '--verify', ref + '^{commit}'], options)).trim();
  if (current !== commit) throw new GitError('Git ref moved');
  const wanted = have.filter((id) => oid.test(id) && id !== commit).slice(0, libraryLimits.have);
  const known = wanted.length
    ? (await git(cwd, ['cat-file', '--batch-check'], { ...options, input: wanted.join('\n') + '\n' }))
        .split('\n')
        .flatMap((row) => /^([a-f0-9]+) commit /.exec(row)?.[1] ?? [])
    : [];
  for (const base of [known, []]) {
    const exclude = base.map((id) => '^' + id);
    const size = Number(await git(cwd, ['rev-list', '--objects', '--disk-usage', ref, ...exclude], options));
    if (size > libraryLimits.bundle) throw new TooLarge();
    // Nothing is left when the other side already has newer commits. Then it gets all of it.
    if (!size) continue;
    await git(cwd, ['bundle', 'create', '--quiet', file, ref, ...exclude], options);
    if ((await stat(file)).size > libraryLimits.bundle) throw new TooLarge();
    return;
  }
  throw new GitError('Git bundle');
}

/** Recent commits here, so the other side can leave them and their history out. */
export async function knownCommits(cwd: string, refs: string[], signal: AbortSignal) {
  const found = await git(
    cwd,
    [
      'for-each-ref',
      '--count=' + (libraryLimits.have - 2),
      '--sort=-committerdate',
      '--format=%(objecttype) %(objectname)',
      ...refs,
    ],
    { signal },
  ).catch(() => '');
  return [...new Set(found.split('\n').flatMap((row) => /^commit ([a-f0-9]+)$/.exec(row.trim())?.[1] ?? []))];
}

// Old histories often contain these. They are harmless, and refusing them would
// refuse the whole project. Anything that could trick a checkout still stops the import.
const tolerated = [
  'zeroPaddedFilemode',
  'badFilemode',
  'missingSpaceBeforeDate',
  'missingSpaceBeforeEmail',
  'badDate',
  'badTimezone',
  'missingEmail',
  'badEmail',
  'badName',
  'missingNameBeforeEmail',
  'zeroPaddedDate',
  'nullSha1',
  'badTagName',
  'missingTaggerEntry',
];

/**
 * Stores a bundle from another host under one ref of its own. Git checks every
 * object, and that the history is complete, before the ref exists.
 */
export async function importBundle(
  cwd: string,
  file: string,
  from: string,
  to: string,
  signal: AbortSignal,
): Promise<string> {
  const options: Options = { signal, timeout: 900000 };
  const heads = (await git(cwd, ['bundle', 'list-heads', file], options)).trim().split('\n');
  const [commit, name] = heads[0].split(' ');
  if (heads.length !== 1 || name !== from || !oid.test(commit)) throw new GitError('Unexpected bundle');
  await git(cwd, ['bundle', 'verify', '--quiet', file], options);
  await git(
    cwd,
    [
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-auto-maintenance',
      '--no-recurse-submodules',
      '--refmap=',
      '--',
      file,
      `+${from}:${to}`,
    ],
    options,
    [['fetch.fsckObjects', 'true'], ...tolerated.map((check) => ['fetch.fsck.' + check, 'ignore'])],
  );
  const stored = (await git(cwd, ['rev-parse', '--verify', to + '^{commit}'], options)).trim();
  if (stored !== commit) {
    await dropRef(cwd, to, signal);
    throw new GitError('Unexpected bundle');
  }
  return commit;
}

/** A private repository for projects this host doesn't have. */
export async function bareRepository(path: string, format: 'sha1' | 'sha256', signal: AbortSignal) {
  if (await isFile(join(path, 'HEAD'))) return;
  await mkdir(path, { recursive: true, mode: 0o700 });
  await git(path, ['init', '--quiet', '--bare', '--template=', '--object-format=' + format], { signal });
}

export const dropRef = (cwd: string, ref: string, signal: AbortSignal) =>
  git(cwd, ['update-ref', '--no-deref', '-d', ref], { signal }).then(
    () => true,
    () => false,
  );

/** Frees what removed copies leave behind. Only for a repository that is Hive's own. */
export const prune = (bare: string, signal: AbortSignal) =>
  git(bare, ['gc', '--quiet', '--prune=now'], { signal, timeout: 900000 }).catch(() => '');

/** Brings a stored commit from one of this host's repositories into another one. */
export async function fetchCopy(cwd: string, from: string, ref: string, signal: AbortSignal) {
  if (resolve(cwd) === resolve(from)) return;
  await git(
    cwd,
    [
      'fetch',
      '--quiet',
      '--no-tags',
      '--no-write-fetch-head',
      '--no-auto-maintenance',
      '--no-recurse-submodules',
      '--refmap=',
      '--',
      from,
      `+${ref}:${ref}`,
    ],
    { signal, timeout: 900000 },
  );
}

/** A branch at a copy's files, for a project that can't have a worktree for them. */
export async function keepBranch(cwd: string, name: string, commit: string, signal: AbortSignal) {
  await git(cwd, ['branch', '--no-track', '--force', name, commit], { signal });
}

/** What a checkpoint says it left out, such as `.env (private)`. */
export async function leftOut(cwd: string, commit: string, signal: AbortSignal): Promise<string[]> {
  const text = await git(cwd, ['log', '-1', '--no-show-signature', '--format=%B', commit], { signal });
  const at = text.indexOf('\nLeft out:\n');
  return at < 0
    ? []
    : text
        .slice(at + '\nLeft out:\n'.length)
        .trim()
        .split('\n')
        .filter(Boolean);
}

// Project stamp: the HEAD commit of a checkout, given out only when the checkout is exactly
// that commit and nothing else. Anything short of that, and any doubt, is `null`.
//
// A stamp is refused for: a directory that is not the root of a non-bare work tree, an
// unborn HEAD, untracked (not ignored), staged, modified or unmerged paths, index entries
// hidden from status (assume-unchanged, skip-worktree), a merge, rebase, cherry-pick,
// revert or bisect in progress, a held index or HEAD lock, a submodule that is dirty, at
// another commit or not checked out (nested ones included), HEAD moving while it is read,
// Git missing or slow, and an aborted signal.
//
// Safety rules:
//   - Read only. Optional locks are off, so the index is never refreshed on disk.
//   - Git is run by absolute path with a fixed argv, no shell and no window.
//   - Every inherited GIT_* variable is dropped. Discovery cannot climb above the directory.
//   - fsmonitor, hooks, lazy fetch and terminal prompts are switched off.
//   - Nothing is logged or thrown. Git's stderr is discarded. No path leaves this module.
//   - Time, output and submodule count are bounded. Past a bound the answer is `null`.
//
// Three Git processes for a checkout without submodules, one more per submodule.

import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, realpath, stat } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

const WINDOWS = process.platform === 'win32';

/** Whole call, every process included. */
const TOTAL_MS = 30_000;
const REV_PARSE_BYTES = 16 * 1024;
/** A clean status is a few header lines. More than this is a dirty tree. */
const STATUS_BYTES = 4 * 1024;
/** Longest single index record carried between chunks. */
const RECORD_BYTES = 64 * 1024;
const MAX_SUBMODULES = 64;
const MAX_DEPTH = 8;

const BASE = [
  '--no-pager',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.untrackedCache=false',
  '-c',
  `core.hooksPath=${WINDOWS ? 'NUL' : '/dev/null'}`,
];
const REV_PARSE = [
  ...BASE,
  'rev-parse',
  '--is-bare-repository',
  '--is-inside-work-tree',
  '--show-toplevel',
  '--absolute-git-dir',
  '--show-object-format',
  '--verify',
  'HEAD^{commit}',
];
/** Tag, mode and stage of every index entry: `H 100644 <oid> 0\t<path>\0`. */
const LS_FILES = [...BASE, 'ls-files', '-v', '-s', '-z'];
const STATUS = [
  ...BASE,
  'status',
  '--porcelain=v2',
  '--branch',
  '-z',
  '--untracked-files=all',
  '--ignore-submodules=none',
  '--no-ahead-behind',
  '--no-renames',
];

/** Present in the git dir while an operation is unfinished or a writer holds a lock. */
const PENDING = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'REBASE_HEAD',
  'BISECT_START',
  'BISECT_LOG',
  'rebase-merge',
  'rebase-apply',
  'sequencer',
  'index.lock',
  'HEAD.lock',
];

interface Ctx {
  git: string;
  deadline: number;
  signal: AbortSignal | undefined;
  submodulesLeft: number;
}

export async function projectStamp(cwd: string, signal?: AbortSignal): Promise<string | null> {
  try {
    return await stamp(cwd, signal);
  } catch {
    return null;
  }
}

async function stamp(cwd: string, signal: AbortSignal | undefined): Promise<string | null> {
  if (typeof cwd !== 'string' || cwd === '' || cwd.includes('\0') || signal?.aborted) return null;
  const git = await findGit();
  if (!git) return null;
  const ctx: Ctx = { git, deadline: Date.now() + TOTAL_MS, signal, submodulesLeft: MAX_SUBMODULES };
  const root = await realpath(cwd);

  const described = await collect(ctx, root, REV_PARSE, REV_PARSE_BYTES);
  if (!described) return null;
  const lines = described.toString('utf8').split('\n');
  if (lines.length !== 7 || lines[6] !== '') return null;
  const [bare, inWorkTree, top, gitDir, format, head] = lines as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  if (bare !== 'false' || inWorkTree !== 'true') return null;
  const hex = format === 'sha1' ? 40 : format === 'sha256' ? 64 : 0;
  if (hex === 0 || head.length !== hex || !/^[0-9a-f]+$/.test(head)) return null;
  if (!isAbsolute(top) || !isAbsolute(gitDir)) return null;
  if (!samePath(await realpath(top), root)) return null;

  if (await pending(gitDir)) return null;
  if (!(await indexIsPlain(ctx, root, 0))) return null;

  // Status goes last: it reads HEAD again, so a move since the first read is caught here.
  const status = await collect(ctx, root, STATUS, STATUS_BYTES);
  if (!status) return null;
  const records = status.toString('utf8').split('\0');
  if (records.pop() !== '') return null;
  if (!records.every((record) => record.startsWith('# '))) return null;
  if (records.filter((record) => record.startsWith('# branch.oid ')).join() !== `# branch.oid ${head}`)
    return null;

  if (await pending(gitDir)) return null;
  return signal?.aborted ? null : head;
}

/** True when anything in the git dir marks an unfinished operation. Unreadable counts as pending. */
async function pending(gitDir: string): Promise<boolean> {
  const found = await Promise.all(
    PENDING.map(async (name) => {
      try {
        await lstat(join(gitDir, name));
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ENOENT';
      }
    }),
  );
  return found.includes(true);
}

/**
 * Every index entry is an ordinary one that status reports on truthfully, and every
 * submodule is checked out and passes the same test. What a checked-out submodule holds
 * is left to the status of the checkout above it.
 */
async function indexIsPlain(ctx: Ctx, dir: string, depth: number): Promise<boolean> {
  if (depth > MAX_DEPTH) return false;
  const gitlinks: string[] = [];
  let carry: Buffer | null = null;
  const ok = await run(ctx, dir, LS_FILES, (chunk) => {
    const data: Buffer = carry ? Buffer.concat([carry, chunk]) : chunk;
    let start = 0;
    for (let end = data.indexOf(0, start); end !== -1; end = data.indexOf(0, start)) {
      const tab = data.indexOf(0x09, start);
      // 'H ' = an entry with no assume-unchanged or skip-worktree bit; ' 0' = not unmerged.
      if (tab < start + 12 || tab > end) return false;
      if (data[start] !== 0x48 || data[start + 1] !== 0x20) return false;
      if (data[tab - 2] !== 0x20 || data[tab - 1] !== 0x30) return false;
      if (data.toString('latin1', start + 2, start + 9) === '160000 ') {
        const raw = data.subarray(tab + 1, end);
        const path = raw.toString('utf8');
        if (!Buffer.from(path, 'utf8').equals(raw)) return false;
        if (gitlinks.push(path) > ctx.submodulesLeft) return false;
      }
      start = end + 1;
    }
    carry = start < data.length ? data.subarray(start) : null;
    return !carry || carry.length <= RECORD_BYTES;
  });
  if (!ok || carry) return false;
  ctx.submodulesLeft -= gitlinks.length;
  for (const path of gitlinks) {
    const sub = join(dir, path);
    // Throws when the submodule was never checked out, which ends the stamp.
    await lstat(join(sub, '.git'));
    if (!(await indexIsPlain(ctx, sub, depth + 1))) return false;
  }
  return true;
}

async function collect(ctx: Ctx, cwd: string, args: string[], limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  const ok = await run(ctx, cwd, args, (chunk) => {
    chunks.push(chunk);
    size += chunk.length;
    return size <= limit;
  });
  return ok ? Buffer.concat(chunks) : null;
}

/**
 * One Git process. True only for a clean exit 0 inside the deadline, not aborted, with
 * `sink` accepting all output. `sink` returning false stops the process at once.
 */
function run(ctx: Ctx, cwd: string, args: string[], sink: (chunk: Buffer) => boolean): Promise<boolean> {
  return new Promise((done) => {
    const left = ctx.deadline - Date.now();
    if (left <= 0 || ctx.signal?.aborted) return done(false);
    let failed = false;
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', stop);
      done(ok && !failed);
    };
    const stop = () => {
      failed = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    };
    const child = spawn(ctx.git, args, {
      cwd,
      env: gitEnv(cwd),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const timer = setTimeout(stop, left);
    ctx.signal?.addEventListener('abort', stop, { once: true });
    child.on('error', () => finish(false));
    child.on('close', (code, killedBy) => finish(code === 0 && killedBy === null));
    child.stdout.on('error', stop);
    child.stdout.on('data', (chunk: Buffer) => {
      if (failed) return;
      let accepted = false;
      try {
        accepted = sink(chunk);
      } catch {
        accepted = false;
      }
      if (!accepted) stop();
    });
  });
}

/** The caller's environment without any GIT_* setting, pinned to `cwd` and to quiet, offline, read-only Git. */
function gitEnv(cwd: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    const name = key.toUpperCase();
    if (name.startsWith('GIT_') || name === 'SSH_ASKPASS') continue;
    env[key] = value;
  }
  env.GIT_OPTIONAL_LOCKS = '0';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_NO_LAZY_FETCH = '1';
  env.GCM_INTERACTIVE = 'never';
  // The repository must be `cwd` itself: discovery may not climb into a parent.
  const parent = dirname(cwd);
  if (parent !== cwd) env.GIT_CEILING_DIRECTORIES = parent;
  return env;
}

let located: { path: string; git: Promise<string | null> } | null = null;

/**
 * Absolute path of Git from PATH, absolute entries only. A bare `git` is never handed to
 * the OS: Windows would try the checkout's own directory first.
 */
function findGit(): Promise<string | null> {
  const path = process.env.PATH ?? '';
  if (located?.path === path) return located.git;
  const git = (async () => {
    for (const entry of path.split(delimiter)) {
      const dir = WINDOWS ? entry.replace(/^"(.*)"$/, '$1') : entry;
      if (!dir || !isAbsolute(dir)) continue;
      const candidate = join(dir, WINDOWS ? 'git.exe' : 'git');
      try {
        if (!(await stat(candidate)).isFile()) continue;
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Not here.
      }
    }
    return null;
  })();
  located = { path, git };
  return git;
}

function samePath(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return WINDOWS ? left.toLowerCase() === right.toLowerCase() : left === right;
}

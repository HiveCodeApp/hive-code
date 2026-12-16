import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import type { OverlapReport } from '../../../packages/contracts/src/overlaps.ts';

type Workspace = { id: string; path: string; base: string };
type Inventory = { files: Map<string, string>; ancestors: Set<string>; truncated: boolean; head: string };
const run = promisify(execFile);
const peerLimit = 8;
const inventoryLimit = 2048;
const overlapLimit = 64;
const validId = /^[a-zA-Z0-9_-]{1,80}$/;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

// Keep the preview exclusions from changes.ts. Also reject control characters,
// Windows separators and drive prefixes before publishing any Git path.
const ignored =
  /^(?:\.env.*|\.git|\.ssh|\.claude|\.codex|\.config|node_modules|dist|target|build|\.venv|.*cache.*|\.next|credentials.*|id_(?:rsa|ed25519|dsa|ecdsa)|.*\.(?:key|p12|pem|sqlite|db)(?:-.*)?)$/i;
const safe = (name: string) =>
  Buffer.byteLength(name) <= 512 &&
  !/[\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ufffd]/.test(name) &&
  name.split('/').every((s) => !!s && s !== '.' && s !== '..' && !ignored.test(s));

function* ancestors(name: string) {
  for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) yield name.slice(0, i);
}

// A base of `HEAD` lists only what is uncommitted, for a checkout nobody forked.
export async function inventory(workspace: Workspace, deadline: number): Promise<Inventory | null> {
  const { path, base } = workspace;
  if ((base !== 'HEAD' && !oid.test(base)) || !isAbsolute(path) || performance.now() >= deadline) return null;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  async function git(...args: string[]) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) throw Error();
    const { stdout } = await run(
      'git',
      [
        '--no-pager',
        '--no-optional-locks',
        '--literal-pathspecs',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.untrackedCache=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      {
        cwd: path,
        timeout: Math.min(remaining, 1800),
        windowsHide: true,
        maxBuffer: 512 * 1024,
        encoding: 'utf8',
        env: {
          ...env,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_TERMINAL_PROMPT: '0',
          GIT_NO_REPLACE_OBJECTS: '1',
          GIT_NO_LAZY_FETCH: '1',
        },
      },
    );
    return stdout;
  }
  const data: Inventory = { files: new Map(), ancestors: new Set(), truncated: false, head: '' };
  function add(names: string) {
    for (const name of names.split('\0')) {
      if (!name) continue;
      if (data.files.size >= inventoryLimit) {
        data.truncated = true;
        break;
      }
      if (!safe(name)) {
        data.truncated = true;
        continue;
      }
      // Include possible case collisions when reviewing changes across platforms.
      const key = name.normalize('NFC').toLowerCase();
      const previous = data.files.get(key);
      if (previous && previous !== name) data.truncated = true;
      data.files.set(key, name);
      for (const parent of ancestors(key)) data.ancestors.add(parent);
    }
  }
  try {
    if (!(await lstat(path)).isDirectory()) return null;
    const location = () => git('rev-parse', '--is-inside-work-tree', '--show-prefix', 'HEAD');
    const start = await location();
    const head = /^true\r?\n\r?\n([a-f0-9]+)\r?\n$/.exec(start)?.[1];
    if (!head || !oid.test(head)) return null;
    data.head = head;
    const flags = [
      '--name-only',
      '-z',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--ignore-submodules=all',
    ];
    // Keep the layers separate. A staged reversal of a committed edit, or
    // an unstaged reversal of a staged edit, still deserves review.
    if (base !== 'HEAD') add(await git('diff-tree', '-r', '--no-commit-id', ...flags, base, head, '--'));
    add(await git('diff-index', '--cached', ...flags, head, '--'));
    // Check the bounded index first. An oversized checkout stops here, before
    // diff-files or untracked-file discovery can stat the whole tracked tree.
    // The index lives in Git metadata. Hidden and unmerged entries invalidate
    // a clean result even when Git's normal diff ignores their working copies.
    const index = await git('ls-files', '-v', '--stage', '-z');
    if (index.split('\0').some((line) => line && !/^H 100(?:644|755) [a-f0-9]+ 0\t/.test(line)))
      data.truncated = true;
    add(await git('diff-files', ...flags, '--'));
    // --directory collapses whole untracked trees into a single trailing-slash
    // entry. Omit those names and surface the partial result to the caller.
    add(
      await git(
        'ls-files',
        '--others',
        '--directory',
        '--exclude-standard',
        '-z',
        '--exclude=node_modules/',
        '--exclude=dist/',
        '--exclude=build/',
        '--exclude=target/',
        '--exclude=.venv/',
        '--exclude=.next/',
        '--exclude=*cache*/',
      ),
    );
    if ((await location()) !== start) return null;
    return data;
  } catch {
    // Includes an expired deadline, output overflow, a missing base or Git
    // refusing the directory. Never publish Git diagnostics or filesystem paths.
    return null;
  }
}

export async function analyzeOverlaps(
  items: Workspace[],
  selected: string,
  shared: string,
): Promise<OverlapReport> {
  const deadline = performance.now() + 8000;
  const source = items.find((item) => item.id === selected && item.id !== 'shared' && validId.test(item.id));
  const peers: Workspace[] = [{ id: 'shared', path: shared, base: source?.base ?? '' }];
  const seen = new Set([selected, 'shared']);
  const report: OverlapReport = { comparisons: [], truncated: !source };
  for (const item of items) {
    if (item === source) continue;
    if (seen.has(item.id) || !validId.test(item.id)) {
      report.truncated = true;
      continue;
    }
    if (peers.length > peerLimit) {
      report.truncated = true;
      break;
    }
    seen.add(item.id);
    peers.push(item);
  }
  const origin = source && (await inventory(source, deadline));
  for (const peer of peers) {
    const other = origin && (await inventory(peer, deadline));
    const paths: string[] = [];
    const unavailable = !origin || !other;
    let truncated = unavailable || !!origin?.truncated || !!other?.truncated;
    if (origin && other) {
      for (const [key, name] of origin.files) {
        // Also flag a path that became a file on one side and a directory on the other.
        if (
          !other.files.has(key) &&
          !other.ancestors.has(key) &&
          !Array.from(ancestors(key)).some((p) => other.files.has(p))
        )
          continue;
        if (paths.length >= overlapLimit) {
          truncated = true;
          break;
        }
        paths.push(name);
      }
    }
    report.comparisons.push({
      id: peer.id,
      paths: paths.sort(),
      truncated,
      differentBase: !!source && source.base !== peer.base,
      unavailable,
    });
    report.truncated ||= truncated;
  }
  return report;
}

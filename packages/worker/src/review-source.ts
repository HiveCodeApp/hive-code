import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const excluded =
  /^(?:\.env.*|\.git|\.ssh|\.claude|\.codex|\.config|node_modules|dist|target|build|\.venv|.*cache.*|\.next|credentials.*|id_(?:rsa|ed25519|dsa|ecdsa)|.*\.(?:key|p12|pem|sqlite|db)(?:-.*)?)$/i;
const maxFile = 1024 * 1024;
const maxTotal = 8 * maxFile;
const maxPatch = 256 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--no-relative'];
const raw = ['--raw', '--no-abbrev', '-z'];

function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Unsupported workspace changes.');
}

function text(bytes: Buffer) {
  const value = utf8.decode(bytes);
  check(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|\r(?!\n)/.test(value));
  return value;
}

function entries(bytes: Buffer) {
  const parts = utf8.decode(bytes).split('\0');
  check(parts.pop() === '');
  return parts;
}

// NUL-delimited raw records retain modes and object IDs even for empty files.
// A rename is intentionally a deletion and an addition, both subject to checks.
function changes(bytes: Buffer) {
  const parts = entries(bytes);
  const files = new Map<string, string>();
  const blobs = new Set<string>();
  for (let i = 0; i < parts.length; i += 2) {
    const record = /^:(000000|100644|100755) (000000|100644|100755) ([a-f0-9]+) ([a-f0-9]+) [AMD]$/.exec(
      parts[i],
    );
    check(record && oid.test(record[3]) && oid.test(record[4]) && parts[i + 1] && !files.has(parts[i + 1]));
    files.set(parts[i + 1], record[2]);
    for (const hash of record.slice(3)) if (!/^0+$/.test(hash)) blobs.add(hash);
  }
  return { files, blobs };
}

type Source = { id: string; path: string; base: string };

// The caller owns the worktree registration. Only accept the root of a detached
// checkout, and keep all ephemeral index entries and blobs outside the project.
export async function reviewSource(
  source: Source,
): Promise<{ head: string; patch: string; paths: string[] }> {
  const { base } = source;
  let path = source.path;
  let stage = 'workspace root';
  const deadline = performance.now() + 15000;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  const scratch: NodeJS.ProcessEnv = {};
  async function git(args: string[], maxBuffer = maxTotal, input?: string) {
    stage = args[0];
    const left = Math.floor(deadline - performance.now());
    check(left > 0);
    const operation = run(
      'git',
      [
        '--no-pager',
        '--no-optional-locks',
        '--literal-pathspecs',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.untrackedCache=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.sparseCheckout=false',
        '-c',
        'core.splitIndex=false',
        '-c',
        'core.ignoreStat=false',
        '-c',
        'core.quotePath=false',
        '-c',
        'submodule.recurse=false',
        ...args,
      ],
      {
        cwd: path,
        timeout: Math.min(5000, left),
        windowsHide: true,
        maxBuffer,
        encoding: 'buffer',
        env: {
          ...env,
          ...scratch,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_TERMINAL_PROMPT: '0',
          GIT_NO_REPLACE_OBJECTS: '1',
          GIT_NO_LAZY_FETCH: '1',
          GIT_LFS_SKIP_SMUDGE: '1',
        },
      },
    );
    // A Git error can close the pipe before all input is written.
    operation.child.stdin?.on('error', () => {}).end(input);
    return (await operation).stdout;
  }
  async function location() {
    const root = text(
      await git(['rev-parse', '--is-inside-work-tree', '--show-prefix', 'HEAD', base + '^{commit}']),
    );
    const [inside, prefix, head, commit, end] = root.split(/\r?\n/);
    check(inside === 'true' && prefix === '' && oid.test(head) && commit === base && end === '');
    check(text(await git(['rev-parse', '--symbolic-full-name', 'HEAD'])).trim() === 'HEAD');
    return head;
  }
  let temp: string | undefined;
  try {
    check(oid.test(base) && isAbsolute(path) && (await lstat(path)).isDirectory());
    // Git for Windows and Node may disagree about DOS short directory names.
    // Allow aliases only after rejecting linked parents, including junctions.
    const native = await realpath(path);
    if (relative(path, native)) {
      check(process.platform === 'win32');
      for (let part = resolve(path); part !== dirname(part); part = dirname(part)) {
        const entry = await lstat(part);
        check(entry.isDirectory() && !entry.isSymbolicLink());
      }
      path = native;
    }
    const config = entries(await git(['config', '--name-only', '--list', '-z']));
    check(
      !config.some((key) =>
        /^(?:filter\..*\.(?:process|clean|smudge)|core\.worktree|extensions\.worktreeconfig|diff\.orderfile)$/is.test(
          key,
        ),
      ),
    );
    const head = await location();
    await git(['merge-base', '--is-ancestor', base, head]);
    const index = entries(await git(['ls-files', '-v', '--stage', '-z']));
    check(index.every((line) => /^H 100(?:644|755) [a-f0-9]+ 0\t/.test(line)));

    const { files } = changes(await git([...diff, ...raw, base, '--']));
    const loose = entries(await git(['ls-files', '-z', '--others', '--exclude-standard']));
    // A staged deletion can leave a visible loose file at the very same path.
    for (const name of loose) files.set(name, 'loose');
    check(files.size <= 100);
    if (!files.size) return { head, patch: '', paths: [] };
    stage = 'changed files';
    const seen = new Set<string>();
    let size = 0;
    for (const [name, mode] of files) {
      const key = name.normalize('NFC').toLowerCase();
      check(
        !seen.has(key) &&
          Buffer.byteLength(name) <= 512 &&
          !/[\\:\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffd]/.test(name),
      );
      seen.add(key);
      check(name.split('/').every((s) => s && s !== '.' && s !== '..' && !excluded.test(s)));
      if (mode === '000000') continue;
      const file = join(path, name);
      const stat = await lstat(file);
      check(stat.isFile() && stat.nlink === 1 && stat.size <= maxFile && (size += stat.size) <= maxTotal);
      check(relative(file, await realpath(file)) === '');
    }

    const objects = resolve(
      path,
      text(await git(['rev-parse', '--git-path', 'objects'])).replace(/\r?\n$/, ''),
    );
    check(!objects.includes(delimiter));
    temp = await mkdtemp(join(tmpdir(), 'hive-review-'));
    scratch.GIT_INDEX_FILE = join(temp, 'index');
    scratch.GIT_OBJECT_DIRECTORY = join(temp, 'objects');
    await mkdir(scratch.GIT_OBJECT_DIRECTORY);
    scratch.GIT_ALTERNATE_OBJECT_DIRECTORIES = objects;
    await git(['read-tree', base]);
    await git(
      ['add', '--force', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'],
      maxTotal,
      [...files.keys()].join('\0') + '\0',
    );
    const staged = changes(await git([...diff, '--cached', ...raw, base, '--']));
    // A staged change undone on disk can disappear after reading the final bytes.
    const paths = [...staged.files.keys()];
    for (const [name, mode] of staged.files) check(files.get(name) === 'loose' || files.get(name) === mode);

    // Verify entire old and new blobs. A binary byte or invalid sequence could
    // otherwise fall outside a displayed hunk or bypass Git's binary heuristic.
    if (staged.blobs.size) {
      const input = [...staged.blobs].join('\n') + '\n';
      const batch = await git(['cat-file', '--batch'], 2 * maxTotal + 32768, input);
      let offset = 0;
      for (const hash of staged.blobs) {
        const end = batch.indexOf(10, offset);
        check(end > offset);
        const [id, type, length] = batch.toString('ascii', offset, end).split(' ');
        check(id === hash && type === 'blob' && Number(length) <= maxFile);
        offset = end + 1 + Number(length);
        check(batch[offset] === 10);
        text(batch.subarray(end + 1, offset++));
      }
      check(offset === batch.length);
    }
    const patch = text(
      await git(
        [...diff, '--cached', '--text', '--full-index', '--src-prefix=a/', '--dst-prefix=b/', base, '--'],
        maxPatch,
      ),
    );
    check(Boolean(patch) === Boolean(paths.length) && (await location()) === head);
    return { head, patch, paths };
  } catch {
    // execFile errors include Git's stderr and can expose private paths or data.
    throw Error('Cannot capture a complete, safe workspace patch during ' + stage + '.');
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 2 });
  }
}

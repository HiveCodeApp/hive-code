import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { lstat, realpath, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redact } from '../../../packages/core/src/engine.ts';

const run = promisify(execFile);
const ignored =
  /^(?:\.env.*|\.git|\.ssh|\.claude|\.codex|\.config|\.hive|\.aws|\.azure|\.kube|\.docker|\.gnupg|node_modules|dist|target|build|\.venv|.*cache.*|\.next|credentials.*)$/i;
const privateName =
  /^(?:\.npmrc|[._]netrc|\.pypirc|\.git-credentials|\.secrets?|credential|auth\.json|kubeconfig|id_(?:rsa|ed25519|ecdsa|dsa)(?:_sk)?|.*\.(?:key|p8|p12|pfx|pem|jks|ppk|sqlite3?|db))(?:[.~-].*)?$/i;
const envelope = '-----(BEGIN|END) ([A-Z0-9]+ )*PRIVATE KEY( BLOCK)?-----|PuTTY-User-Key-File-[0-9]+:';
const keyBlock = new RegExp(envelope, 'i');
const safe = (path: string) =>
  path.length > 0 &&
  !/[\\:\p{Cc}\p{Cf}\ufffd]/u.test(path) &&
  redact(path) === path &&
  !path.split('/').some((s) => !s || s === '.' || s === '..' || ignored.test(s) || privateName.test(s));
async function git(cwd: string, args: string[]) {
  const { stdout } = await run(
    'git',
    ['--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', ...args],
    {
      cwd,
      timeout: 4000,
      maxBuffer: 512 * 1024,
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
        GIT_NO_LAZY_FETCH: '1',
        GIT_NO_REPLACE_OBJECTS: '1',
      },
      windowsHide: true,
    },
  );
  return stdout;
}

// An edit inside a private key can have neither delimiter in its diff hunk.
// Check both versions of the selected path without returning any matching text.
async function checkKey(cwd: string, file: string, base: string[]) {
  const match = await git(cwd, [
    'grep',
    '--threads=1',
    '--no-textconv',
    '-q',
    '-i',
    '-E',
    '-e',
    envelope,
    ...base,
    '--',
    file,
  ]).then(
    () => true,
    (error) => error.code !== 1,
  );
  if (match) throw Error('Unavailable path');
}

// A pathspec for one file hides Git's rename information. Filter both names
// together first, then request a single literal patch with renames disabled.
function trackedFiles(raw: string) {
  const names: string[] = [];
  const hidden = new Set<string>();
  const removed = new Set<string>();
  const fields = raw.split('\0');
  for (let i = 0; i < fields.length - 1;) {
    const row = /^:(\d+) (\d+) ([a-f0-9]+) [a-f0-9]+ ([A-Z])\d*$/.exec(fields[i++]);
    if (!row) throw Error('Unavailable changes');
    const pair = [fields[i++]];
    if (row[4] === 'R' || row[4] === 'C') pair.push(fields[i++]);
    if (pair.some((name) => !name)) throw Error('Unavailable changes');
    if (!pair.every(safe) || row[1] === '120000' || row[2] === '120000') {
      for (const name of pair) hidden.add(name);
      if (row[4] === 'D' || row[4] === 'R') removed.add(row[3]);
    } else names.push(...pair);
  }
  return { names, hidden, removed };
}

// Unstaged moves appear as a deletion plus an untracked file. Refuse an
// exact copy of a hidden deleted blob, including a CRLF checkout on Windows.
function movedPrivateFile(data: Buffer, removed: Set<string>) {
  if (!removed.size) return false;
  const algorithm = removed.values().next().value?.length === 64 ? 'sha256' : 'sha1';
  const matches = (b: Buffer) =>
    removed.has(
      createHash(algorithm)
        .update('blob ' + b.length + '\0')
        .update(b)
        .digest('hex'),
    );
  return (
    matches(data) || (data.includes('\r\n') && matches(Buffer.from(data.toString().replaceAll('\r\n', '\n'))))
  );
}

// A shared YAML field can be followed by both a deleted and an added
// value. Mask both versions independently without losing their diff signs.
function redactPatch(patch: string) {
  const rows = patch.split('\n');
  const shown = [...rows];
  for (const skip of ['-', '+']) {
    const indexes: number[] = [];
    for (let i = 0; i < rows.length; i++) if (rows[i][0] !== skip) indexes.push(i);
    if (!indexes.length) continue;
    const clean = redact(indexes.map((i) => rows[i].replace(/^[+ -]/, '')).join('\n')).split('\n');
    if (clean.length !== indexes.length) throw Error('Unavailable path');
    for (const [pos, i] of indexes.entries()) {
      const sign = /^[+ -]/.test(rows[i]) ? rows[i][0] : '';
      if (rows[i] !== sign + clean[pos]) shown[i] = sign + clean[pos];
    }
  }
  return shown.join('\n');
}

// Compare immutable object IDs. Never refresh a remote as a side effect of opening a chat.
async function delivery(cwd: string, revision: string | undefined, paths: Set<string>) {
  const resolve = async (ref: string) =>
    (await git(cwd, ['rev-parse', '--verify', '--quiet', ref + '^{commit}'])).trim();
  const head = await resolve('HEAD');
  const dirty = !!(await git(cwd, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=normal',
    '--ignore-submodules=all',
  ]));
  const commits = revision
    ? Number(await git(cwd, ['rev-list', '--count', revision + '..' + head]))
    : undefined;
  const local = { head: head.slice(0, 9), dirty, commits };
  const remote = (
    await git(cwd, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']).catch(() => '')
  ).trim();
  const targets = [
    ...new Set([
      remote,
      'refs/remotes/origin/main',
      'refs/remotes/origin/master',
      'refs/heads/main',
      'refs/heads/master',
    ]),
  ];
  for (const ref of targets) {
    if (!(ref.startsWith('refs/remotes/origin/') || ref.startsWith('refs/heads/')) || !safe(ref)) continue;
    const tip = await resolve(ref).catch(() => undefined);
    if (!tip) continue;
    const fork = (await git(cwd, ['merge-base', head, tip]).catch(() => '')).trim();
    if (!fork) break;
    const [ahead, behind] = (await git(cwd, ['rev-list', '--left-right', '--count', head + '...' + tip]))
      .trim()
      .split('\t')
      .map(Number);
    const updated =
      behind && paths.size
        ? await git(cwd, [
            'diff',
            '--no-ext-diff',
            '--no-textconv',
            '--name-only',
            '--no-renames',
            '-z',
            fork,
            tip,
            '--',
          ]).catch(() => undefined)
        : '';
    const overlap =
      updated === undefined ? undefined : updated.split('\0').filter((p) => paths.has(p)).length;
    return { ...local, comparison: { target: ref.split('/').slice(2).join('/'), ahead, behind, overlap } };
  }
  return { ...local, comparison: undefined };
}

export async function changes(cwd: string, file?: string, revision?: string, summary = false) {
  // Git and Node may spell the same Windows folder differently (e.g. RUNNER~1).
  cwd = await realpath(cwd);
  const location = await git(cwd, ['rev-parse', '--is-inside-work-tree', '--show-prefix']);
  if (!/^true\r?\n\r?\n$/.test(location)) throw Error('Open a Git repository root');
  if (revision && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) throw Error('Invalid base');
  const base = revision
    ? [revision]
    : await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
        (head) => [head.trim()],
        (error) => {
          if (error.code === 1) return [];
          throw Error('Unavailable base');
        },
      );
  const flags = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all'];
  const { names, hidden, removed } = trackedFiles(
    await git(cwd, [...flags, '--raw', '--no-abbrev', '--find-renames', '-l100', '-z', ...base, '--']),
  );
  if (!base.length) names.push(...(await git(cwd, ['ls-files', '-z'])).split('\0'));
  // List untracked files at the project root without opening untracked directories.
  const extra = (
    await git(cwd, [
      'ls-files',
      '-z',
      '--others',
      '--directory',
      '--exclude-standard',
      '--exclude=node_modules/',
      '--exclude=dist/',
      '--exclude=build/',
      '--exclude=target/',
      '--exclude=.venv/',
      '--exclude=.next/',
      '--exclude=*cache*/',
    ])
  )
    .split('\0')
    .filter((f) => !f.endsWith('/'));
  const paths = Array.from(new Set([...names, ...extra].filter((p) => !hidden.has(p) && safe(p)))).slice(
    0,
    150,
  );
  if (!file && summary) {
    const visible = new Set(paths);
    let added = 0,
      deleted = 0;
    const rows = await git(cwd, [...flags, '--numstat', '--no-renames', '-z', ...base, '--']);
    for (const row of rows.split('\0')) {
      const match = /^(\d+)\t(\d+)\t(.+)$/.exec(row);
      if (!match || !visible.has(match[3])) continue;
      added += Number(match[1]);
      deleted += Number(match[2]);
    }
    return { paths, added, deleted, delivery: await delivery(cwd, revision, visible).catch(() => undefined) };
  }
  if (!file) return { paths };
  if (!paths.includes(file)) throw Error('Unavailable path');
  // A tracked path can also be replaced with a link, or with the exact
  // contents of a deleted private path. Apply the same checks to both kinds.
  const target = join(cwd, file);
  const info = await lstat(target).catch((error) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw Error('Unavailable path');
    return undefined; // Keep deleted tracked files reviewable.
  });
  if (info && (!info.isFile() || info.nlink !== 1 || (await realpath(target)) !== target))
    throw Error('Unavailable path');
  let patch: string;
  if (extra.includes(file) || !base.length) {
    if (!info || info.size > 102400) throw Error('Unavailable path');
    const bytes = await readFile(target);
    if (movedPrivateFile(bytes, removed)) throw Error('Unavailable path');
    const data = bytes.toString('utf8');
    patch = data.includes('\0')
      ? 'Binary file'
      : data
          .split('\n')
          .map((line) => '+' + line)
          .join('\n');
  } else {
    if (info && removed.size) {
      // Hash larger tracked files in Git instead of loading them into the host.
      const moved =
        info.size <= 102400
          ? movedPrivateFile(await readFile(target), removed)
          : removed.has((await git(cwd, ['hash-object', '--no-filters', '--', file])).trim());
      if (moved) throw Error('Unavailable path');
    }
    patch = await git(cwd, [...flags, '--no-renames', ...base, '--', file]);
    // A literal path can also be a directory after a file-to-folder change.
    if ((patch.match(/^diff --git /gm) ?? []).length !== 1) throw Error('Unavailable path');
    await checkKey(cwd, file, base);
    await checkKey(cwd, file, []);
  }
  if (keyBlock.test(patch)) throw Error('Unavailable path');
  return { paths, patch: redactPatch(patch) };
}

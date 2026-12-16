import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  maxIntegrationBytes,
  maxIntegrationPaths,
  maxIntegrationSources,
  type IntegrationCreated,
  type IntegrationPreview,
} from '../../contracts/src/integration.ts';
import { reviewSource } from './review-source.ts';

type Source = { id: string; path: string; base: string };
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const normalize = (name: string) => name.normalize('NFC').toLowerCase();
const branchPattern = /^hive\/review-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

// Only the final ref transaction publishes a result. No checkout, reset, stash,
// merge driver or user index is involved in applying the reviewed bytes.
function commands(cwd: string, index?: string) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return (args: string[], input?: string) =>
    new Promise<string>((resolve, reject) => {
      const child = execFile(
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
          'core.splitIndex=false',
          '-c',
          'user.name=Hive',
          '-c',
          'user.email=hive@example.invalid',
          '-c',
          'commit.gpgSign=false',
          ...args,
        ],
        {
          cwd,
          windowsHide: true,
          timeout: 6000,
          maxBuffer: 4 * 1024 * 1024,
          encoding: 'utf8',
          env: {
            ...env,
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_TERMINAL_PROMPT: '0',
            GIT_NO_REPLACE_OBJECTS: '1',
            GIT_NO_LAZY_FETCH: '1',
            ...(index ? { GIT_INDEX_FILE: index } : {}),
          },
        },
        (error, out) => (error ? reject(Error('Git could not verify this integration.')) : resolve(out)),
      );
      child.stdin?.on('error', () => reject(Error('Could not send the reviewed patch to Git.')));
      child.stdin?.end(input);
    });
}
type Git = ReturnType<typeof commands>;
async function projectState(git: Git) {
  const config = await git(['config', '--name-only', '--list']);
  if (/^(?:filter\..*\.(?:process|clean|smudge)|core\.worktree|extensions\.worktreeconfig)$/im.test(config))
    throw Error('Custom worktree settings are unsupported.');
  const [inside, prefix, target] = (
    await git(['rev-parse', '--is-inside-work-tree', '--show-prefix', 'HEAD'])
  ).split(/\r?\n/);
  if (inside !== 'true' || prefix !== '' || !oid.test(target)) throw Error('A Git project root is required.');
  const flags = await git(['ls-files', '-v', '-z']);
  const dirty =
    flags.split('\0').some((line) => line && !line.startsWith('H ')) ||
    !!(await git(['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none']));
  return { target, dirty };
}

function collisions(names: string[], others: string[]) {
  const files = new Set<string>();
  const parents = new Set<string>();
  for (const path of others) {
    const name = normalize(path);
    files.add(name);
    for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) parents.add(name.slice(0, i));
  }
  return names.filter((path) => {
    const name = normalize(path);
    if (files.has(name) || parents.has(name)) return true;
    for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1))
      if (files.has(name.slice(0, i))) return true;
    return false;
  });
}
async function withIndex<T>(project: string, target: string, run: (git: Git) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), 'hive-review-'));
  try {
    const git = commands(project, join(dir, 'index'));
    await git(['read-tree', target]);
    return await run(git);
  } finally {
    await rm(dir, { force: true, recursive: true, maxRetries: 2 });
  }
}

export async function previewIntegration(project: string, sources: Source[]): Promise<IntegrationPreview> {
  if (
    !sources.length ||
    sources.length > maxIntegrationSources ||
    new Set(sources.map((s) => s.id)).size !== sources.length
  )
    throw Error('Select 1 to ' + maxIntegrationSources + ' distinct workspaces.');
  const git = commands(project);
  const { target, dirty } = await projectState(git);
  const preview: IntegrationPreview = { target, sources: [], diff: '', conflicts: [] };
  const included: string[] = [];
  const conflicts = new Set<string>();
  let bytes = 0;
  // A team normally shares one base. Reuse only the most recent comparison
  // between immutable commits, and never cache the worker's own file changes.
  let comparedBase = target;
  let changed: string[] = [];
  for (const source of sources) {
    const { id, base } = source;
    if (!oid.test(base) || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw Error('Invalid source.');
    if (base !== comparedBase) {
      await git(['merge-base', '--is-ancestor', base, target]);
      changed = (
        await git([
          'diff',
          '--no-ext-diff',
          '--no-textconv',
          '--no-renames',
          '--name-only',
          '-z',
          base,
          target,
          '--',
        ])
      )
        .split('\0')
        .filter(Boolean);
      comparedBase = base;
    }
    const { head, patch, paths } = await reviewSource(source);
    if (!oid.test(head)) throw Error('Invalid source revision.');
    bytes += Buffer.byteLength(patch);
    if (bytes > maxIntegrationBytes || included.length + paths.length > maxIntegrationPaths) {
      // Never present an incomplete diff as a preview of the whole selection.
      return {
        target,
        sources: [],
        diff: '',
        conflicts: [],
        blocker:
          bytes > maxIntegrationBytes
            ? `The combined patch exceeds ${maxIntegrationBytes / 1024 ** 2} MiB. Select fewer workspaces.`
            : `The combined review exceeds ${maxIntegrationPaths} changed paths. Select fewer workspaces.`,
      };
    }
    preview.sources.push({ id, base, head, paths });
    preview.diff += patch;
    if (!paths.length || !patch)
      preview.blocker = 'Each selected workspace needs a change. Remove empty workspaces and preview again.';
    for (const path of collisions(paths, [...changed, ...included])) conflicts.add(path);
    included.push(...paths);
  }
  preview.conflicts = [...conflicts].sort();
  if (dirty)
    preview.blocker =
      'Commit or move pending changes in the shared checkout before creating a review branch.';
  else if (conflicts.size)
    preview.blocker = 'Resolve overlapping files or review these workspaces separately.';
  if (!preview.blocker) {
    await withIndex(project, target, (git) =>
      git(['apply', '--cached', '--whitespace=nowarn', '--check', '-'], preview.diff),
    );
  }
  return preview;
}

export async function createIntegration(
  project: string,
  sources: Source[],
  expected: IntegrationPreview,
  branch: string,
  guard: () => void = () => {},
): Promise<IntegrationCreated> {
  if (!branchPattern.test(branch) || expected.blocker || expected.conflicts.length)
    throw Error('Invalid review.');
  const { token: _token, ...reviewed } = expected;
  const fresh = await previewIntegration(project, sources);
  if (fresh.blocker || fresh.conflicts.length || !isDeepStrictEqual(fresh, reviewed))
    throw Error('The reviewed inputs changed.');
  guard();
  const { target, diff } = fresh;
  const commit = await withIndex(project, target, async (git) => {
    await git(['apply', '--cached', '--whitespace=nowarn', '-'], diff);
    const paths = (
      await git([
        'diff',
        '--cached',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--name-only',
        '-z',
        target,
        '--',
      ])
    )
      .split('\0')
      .filter(Boolean);
    if (!paths.length || !isDeepStrictEqual(paths.sort(), fresh.sources.flatMap((s) => s.paths).sort()))
      throw Error('Applied paths differ from the reviewed inputs.');
    const tree = (await git(['write-tree'])).trim();
    if (!oid.test(tree)) throw Error('Invalid tree.');
    const evidence = fresh.sources.map((s) => [s.id, s.base, s.head].join(' '));
    return (
      await git(
        ['commit-tree', tree, '-p', target],
        ['Combine reviewed Hive workspaces', '', ...evidence, ''].join('\n'),
      )
    ).trim();
  });
  const git = commands(project);
  const state = await projectState(git);
  if (!oid.test(commit) || state.target !== target || state.dirty)
    throw Error('Project changed during review.');
  guard();
  await git(
    ['update-ref', '--stdin'],
    'verify HEAD ' + target + '\ncreate refs/heads/' + branch + ' ' + commit + '\n',
  );
  return { branch, commit };
}

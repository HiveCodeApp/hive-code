import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { analyzeOverlaps } from '../apps/server/src/overlaps.ts';

function git(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync(
    'git',
    [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.autocrlf=false',
      '-c',
      'user.name=Hive test',
      '-c',
      'user.email=hive@example.invalid',
      '-c',
      'commit.gpgSign=false',
      ...args,
    ],
    {
      cwd,
      timeout: 8000,
      windowsHide: true,
      encoding: 'utf8',
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
    },
  ).trim();
}

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-overlaps-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 2 }));
  const shared = join(root, 'project');
  mkdirSync(shared);
  git(shared, 'init', '-q');
  const files = ['committed', 'staged', 'working', 'reverted', 'original name', 'untouched'];
  for (const file of files) writeFileSync(join(shared, file), 'initial\n');
  git(shared, 'add', '.');
  git(shared, 'commit', '-qm', 'baseline');
  function workspace(id: string) {
    const path = join(root, id);
    const base = git(shared, 'rev-parse', 'HEAD');
    git(shared, 'worktree', 'add', '--quiet', '--detach', path, base);
    return { id, path, base };
  }
  return { root, shared, workspace, selected: workspace('selected') };
}

test('read-only overlap covers committed, staged, unstaged, reversed, renamed and loose files', async (t) => {
  const { root, selected, shared, workspace } = fixture(t);
  const peer = workspace('peer');
  const dir = selected.path;
  writeFileSync(join(dir, 'committed'), 'committed change\n');
  git(dir, 'commit', '-qam', 'change');
  git(dir, 'mv', 'original name', 'renamed');
  writeFileSync(join(dir, 'staged'), 'staged change\n');
  writeFileSync(join(dir, 'reverted'), 'staged change\n');
  git(dir, 'add', 'staged', 'reverted');
  writeFileSync(join(dir, 'reverted'), 'initial\n');
  writeFileSync(join(dir, 'working'), 'unstaged change\n');
  writeFileSync(join(dir, 'new file'), 'loose\n');
  for (const file of [
    'committed',
    'staged',
    'reverted',
    'working',
    'original name',
    'renamed',
    'new file',
    'untouched',
  ])
    writeFileSync(join(peer.path, file), 'other side\n');
  writeFileSync(join(shared, 'working'), 'other side\n');
  const index = resolve(dir, git(dir, 'rev-parse', '--git-path', 'index'));
  const before = git(dir, 'status', '--porcelain=v1');
  const bytes = readFileSync(index);
  const report = await analyzeOverlaps([selected, peer], selected.id, shared);
  assert.deepEqual(report, {
    truncated: false,
    comparisons: [
      { id: 'shared', paths: ['working'], differentBase: false, truncated: false, unavailable: false },
      {
        id: peer.id,
        paths: ['committed', 'new file', 'original name', 'renamed', 'reverted', 'staged', 'working'],
        differentBase: false,
        truncated: false,
        unavailable: false,
      },
    ],
  });
  assert.equal(JSON.stringify(report).includes(root), false);
  assert.deepEqual(readFileSync(index), bytes);
  assert.equal(git(dir, 'status', '--porcelain=v1'), before);
});

test('each peer uses its own base and shared uses the selected base', async (t) => {
  const { selected, shared, workspace } = fixture(t);
  writeFileSync(join(shared, 'committed'), 'new shared HEAD\n');
  git(shared, 'commit', '-qam', 'advance');
  const peer = workspace('later');
  for (const name of ['working', 'committed']) writeFileSync(join(selected.path, name), 'selected change\n');
  writeFileSync(join(peer.path, 'working'), 'peer change\n');
  const { comparisons, truncated } = await analyzeOverlaps([peer, selected], selected.id, shared);
  assert.equal(truncated, false);
  assert.deepEqual(comparisons[0].paths, ['committed']);
  assert.deepEqual(comparisons[1].paths, ['working']);
  assert.equal(comparisons[1].differentBase, true);
});

test('sensitive paths, untracked directories and opaque index entries yield a partial comparison', async (t) => {
  const { selected, shared } = fixture(t);
  for (const path of [selected.path, shared]) {
    for (const file of ['.env.local', 'credentials.json', 'signing.key', 'private.sqlite', 'safe.txt'])
      writeFileSync(join(path, file), 'fixture contents\n');
    mkdirSync(join(path, 'loose'));
    writeFileSync(join(path, 'loose', 'draft'), 'fixture\n');
    git(path, 'add', 'credentials.json');
  }
  git(shared, 'update-index', '--assume-unchanged', 'working');
  const report = await analyzeOverlaps([selected], selected.id, shared);
  assert.equal(report.truncated, true);
  assert.deepEqual(report.comparisons, [
    { id: 'shared', paths: ['safe.txt'], truncated: true, unavailable: false, differentBase: false },
  ]);
  assert.doesNotMatch(JSON.stringify(report), /env|credentials|signing|sqlite|loose|draft|fixture/);
});

test('missing bases, invalid roots, missing selection and comparison limits never produce a false all-clear', async (t) => {
  const { selected, shared, root } = fixture(t);
  const items = [
    selected,
    { ...selected, id: 'missing', path: join(root, 'missing') },
    { ...selected, id: 'invalid', base: '--help' },
    { ...selected, id: 'unreachable', base: '0'.repeat(40) },
  ];
  const result = await analyzeOverlaps(items, selected.id, shared);
  assert.equal(result.truncated, true);
  assert.equal(result.comparisons[0].unavailable, false);
  assert.ok(
    result.comparisons.slice(1).every((peer) => peer.unavailable && peer.truncated && !peer.paths.length),
  );
  const absent = await analyzeOverlaps(items, 'unknown', shared);
  assert.ok(absent.truncated && absent.comparisons.every((peer) => peer.unavailable));
  const peers = Array.from({ length: 12 }, (_, n) => ({ ...selected, path: '', id: 'peer-' + n }));
  const limited = await analyzeOverlaps([...peers, selected], selected.id, shared);
  assert.equal(limited.comparisons.length, 9);
  assert.equal(limited.truncated, true);
});

test('overlap output is capped even for many safe paths', async (t) => {
  const { selected, shared } = fixture(t);
  for (const path of [shared, selected.path]) {
    for (let n = 0; n < 67; n++) writeFileSync(join(path, 'extra-' + n), 'file');
  }
  const report = await analyzeOverlaps([selected], selected.id, shared);
  assert.equal(report.comparisons[0].paths.length, 64);
  assert.equal(report.comparisons[0].truncated, true);
  assert.equal(report.truncated, true);
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { reviewSource } from '../packages/worker/src/review-source.ts';

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-review-source-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 2 }));
  const project = join(root, 'shared');
  const path = join(root, 'source');
  mkdirSync(project);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  function git(cwd: string, ...args: string[]) {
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
  git(project, 'init', '-q');
  writeFileSync(join(project, '.gitignore'), 'ignored/\n');
  for (const name of ['committed', 'staged', 'working', 'removed', 'old name', 'reverted'])
    writeFileSync(join(project, name), 'initial\n');
  git(project, 'add', '.');
  git(project, 'commit', '-qm', 'base');
  const base = git(project, 'rev-parse', 'HEAD');
  git(project, 'worktree', 'add', '--quiet', '--detach', path, base);
  const source = { id: 'fixture', path, base };
  return { git, root, project, path, source };
}

test('review patch captures the final detached tree without changing the index, objects or project', async (t) => {
  const { git, root, project, path, source } = fixture(t);
  assert.deepEqual(await reviewSource(source), { head: source.base, patch: '', paths: [] });
  writeFileSync(join(path, 'committed'), 'committed change\n');
  git(path, 'commit', '-qam', 'change');
  git(path, 'mv', 'old name', 'new name');
  writeFileSync(join(path, 'staged'), 'staged change\n');
  writeFileSync(join(path, 'working'), 'hidden staged version\n');
  writeFileSync(join(path, 'reverted'), 'undo this\n');
  git(path, 'add', '.');
  writeFileSync(join(path, 'working'), 'final\n');
  writeFileSync(join(path, 'reverted'), 'initial\n');
  rmSync(join(path, 'removed'));
  mkdirSync(join(path, 'more'));
  writeFileSync(join(path, 'more', '試 file.txt'), 'a new line without a newline');
  writeFileSync(join(path, 'empty'), '');
  mkdirSync(join(path, 'ignored'));
  writeFileSync(join(path, 'ignored', 'file'), 'ignored content\n');
  const head = git(path, 'rev-parse', 'HEAD');
  const index = resolve(path, git(path, 'rev-parse', '--git-path', 'index'));
  const before = readFileSync(index);
  const objects = git(project, 'count-objects', '-v');
  const review = await reviewSource(source);
  assert.equal(review.head, head);
  assert.deepEqual(review.paths, [
    'committed',
    'empty',
    'more/試 file.txt',
    'new name',
    'old name',
    'removed',
    'staged',
    'working',
  ]);
  assert.doesNotMatch(review.patch, /hidden staged|undo this|ignored content/);
  assert.match(
    review.patch,
    /^diff --git a\/committed b\/committed\nindex [0-9a-f]{40,64}\.\.[0-9a-f]{40,64}/,
  );
  assert.deepEqual(await reviewSource(source), review);
  assert.deepEqual(readFileSync(index), before);
  assert.equal(git(project, 'count-objects', '-v'), objects);
  assert.equal(git(project, 'status', '--porcelain'), '');
  const file = join(root, 'review.patch');
  writeFileSync(file, review.patch);
  git(project, 'apply', '--cached', file);
  assert.equal(git(project, 'show', ':working'), 'final');
  assert.equal(git(project, 'show', ':more/試 file.txt'), 'a new line without a newline');
  assert.equal(git(project, 'show', ':empty'), '');
  assert.equal(readFileSync(join(project, 'working'), 'utf8'), 'initial\n');
});

test('only detached checkout roots with an ancestor base and a fully visible index qualify', async (t) => {
  const { git, project, path, source } = fixture(t);
  await assert.rejects(reviewSource({ ...source, path: project }));
  mkdirSync(join(path, 'nested'));
  await assert.rejects(reviewSource({ ...source, path: join(path, 'nested') }));
  git(project, 'commit', '--allow-empty', '-qm', 'later');
  await assert.rejects(reviewSource({ ...source, base: git(project, 'rev-parse', 'HEAD') }));
  await assert.rejects(reviewSource({ ...source, base: '--help' }));
  git(path, 'update-index', '--skip-worktree', 'working');
  await assert.rejects(reviewSource(source));
  git(path, 'update-index', '--no-skip-worktree', 'working');
  git(path, 'update-index', '--assume-unchanged', 'working');
  await assert.rejects(reviewSource(source));
});

test('no partial patch escapes for unsafe names, links, binary data, encoding or size limits', async (t) => {
  const { path, source } = fixture(t);
  writeFileSync(join(path, 'working'), 'safe edit\n');
  const bad = [
    ['.env.local', 'hidden'],
    ['credentials.json', 'hidden'],
    ['bad.bin', Buffer.from([0, 65])],
    ['invalid', Buffer.from([0xff])],
    ['control', 'unsafe\x1b'],
    ['too-much', 'x'.repeat(256 * 1024)],
    ['too-big', 'x'.repeat(1024 * 1024 + 1)],
  ] as const;
  for (const [name, content] of bad) {
    writeFileSync(join(path, name), content);
    await assert.rejects(reviewSource(source), /Cannot capture/, name);
    rmSync(join(path, name));
  }
  if (process.platform !== 'win32') {
    symlinkSync('working', join(path, 'link'));
    await assert.rejects(reviewSource(source));
    rmSync(join(path, 'link'));
  }
  for (let i = 0; i < 100; i++) writeFileSync(join(path, 'extra-' + i), 'extra');
  await assert.rejects(reviewSource(source));
});

test('a configured clean filter is refused before Git can invoke it', async (t) => {
  const { git, path, source } = fixture(t);
  writeFileSync(join(path, '.gitattributes'), 'working filter=untrusted\n');
  writeFileSync(join(path, 'working'), 'change\n');
  git(path, 'config', 'filter.untrusted.clean', 'echo ran > filter-ran');
  await assert.rejects(reviewSource(source));
  assert.equal(existsSync(join(path, 'filter-ran')), false);
});

test('a directory junction or symlink above the checkout cannot stand in for its root', async (t) => {
  const { root, path, source } = fixture(t);
  const alias = join(root, 'alias');
  symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  try {
    await assert.rejects(reviewSource({ ...source, path: join(alias, 'source') }), /workspace root/);
    assert.equal((await reviewSource({ ...source, path })).head, source.base);
  } finally {
    rmSync(alias, { force: true });
  }
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { projectStamp } from '../packages/worker/src/project-stamp.ts';

// Real Git on real temporary repositories. Nothing here touches a network or a real checkout.

const CONFIG = [
  ['user.name', 'Hive Test'],
  ['user.email', 'hive@example.invalid'],
  ['commit.gpgsign', 'false'],
  ['init.defaultBranch', 'main'],
  ['core.autocrlf', 'false'],
  ['protocol.file.allow', 'always'],
].flatMap(([key, value]) => ['-c', `${key}=${value}`]);

function git(cwd: string, ...args: string[]): string {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.toUpperCase().startsWith('GIT_')) env[key] = value;
  }
  return execFileSync('git', [...CONFIG, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hive-stamp-')));
  try {
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** A repository at `dir/name` with one commit holding a.txt, b.txt and an ignore rule for *.log. */
function repo(dir: string, name = 'repo', ...initArgs: string[]): string {
  const root = join(dir, name);
  mkdirSync(root);
  git(root, 'init', '-q', ...initArgs);
  writeFileSync(join(root, 'a.txt'), 'a\n');
  writeFileSync(join(root, 'b.txt'), 'b\n');
  writeFileSync(join(root, '.gitignore'), '*.log\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'first');
  return root;
}

function head(root: string): string {
  return git(root, 'rev-parse', 'HEAD');
}

describe('projectStamp: clean checkouts', () => {
  test('returns the full HEAD commit for a clean repository root', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      const sha = await projectStamp(root);
      assert.match(sha ?? '', /^[0-9a-f]{40}$/);
      assert.equal(sha, head(root));
    }));

  test('ignored files do not count, and a detached HEAD is still a stamp', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      writeFileSync(join(root, 'debug.log'), 'noise\n');
      git(root, 'checkout', '-q', '--detach');
      assert.equal(await projectStamp(root), head(root));
    }));

  test('returns a 64-character commit for a SHA-256 repository', () =>
    withDir(async (dir) => {
      const root = repo(dir, 'repo', '--object-format=sha256');
      const sha = await projectStamp(root);
      assert.match(sha ?? '', /^[0-9a-f]{64}$/);
      assert.equal(sha, head(root));
    }));

  test('leaves the index untouched even when it is stale', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      const later = new Date(Date.now() + 60_000);
      utimesSync(join(root, 'a.txt'), later, later);
      const before = readFileSync(join(root, '.git', 'index'));
      assert.equal(await projectStamp(root), head(root));
      assert.deepEqual(readFileSync(join(root, '.git', 'index')), before);
    }));

  test('ignores inherited GIT_* settings that point somewhere else', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      const other = repo(dir, 'other');
      writeFileSync(join(other, 'c.txt'), 'c\n');
      git(other, 'add', '.');
      git(other, 'commit', '-q', '-m', 'second');
      const names = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_CONFIG_GLOBAL'];
      const saved = names.map((name) => process.env[name]);
      process.env.GIT_DIR = join(other, '.git');
      process.env.GIT_WORK_TREE = other;
      process.env.GIT_INDEX_FILE = join(dir, 'no-such-index');
      process.env.GIT_CONFIG_GLOBAL = join(dir, 'no-such-config');
      try {
        const sha = await projectStamp(root);
        names.forEach((name) => delete process.env[name]);
        assert.equal(sha, head(root));
        assert.notEqual(sha, head(other));
      } finally {
        names.forEach((name, i) => {
          if (saved[i] === undefined) delete process.env[name];
          else process.env[name] = saved[i];
        });
      }
    }));

  test('does not run a configured fsmonitor program', { skip: process.platform === 'win32' }, () =>
    withDir(async (dir) => {
      const root = repo(dir);
      const marker = join(dir, 'ran');
      const hook = join(dir, 'fsmonitor.sh');
      writeFileSync(hook, `#!/bin/sh\n: > '${marker}'\n`);
      chmodSync(hook, 0o755);
      git(root, 'config', 'core.fsmonitor', hook);
      assert.equal(await projectStamp(root), head(root));
      assert.equal(existsSync(marker), false);
      // The same checkout does run it for a plain status, so the check above means something.
      git(root, 'status', '--porcelain');
      assert.equal(existsSync(marker), true);
    }),
  );
});

describe('projectStamp: refusals', () => {
  test('untracked, modified, staged and deleted files', () =>
    withDir(async (dir) => {
      const root = repo(dir);

      writeFileSync(join(root, 'new.txt'), 'new\n');
      assert.equal(await projectStamp(root), null, 'untracked');
      rmSync(join(root, 'new.txt'));
      assert.equal(await projectStamp(root), head(root));

      writeFileSync(join(root, 'a.txt'), 'changed\n');
      assert.equal(await projectStamp(root), null, 'modified');
      git(root, 'add', 'a.txt');
      assert.equal(await projectStamp(root), null, 'staged');
      git(root, 'reset', '-q', '--hard');

      rmSync(join(root, 'b.txt'));
      assert.equal(await projectStamp(root), null, 'deleted');
      git(root, 'checkout', '-q', '--', 'b.txt');
      assert.equal(await projectStamp(root), head(root));
    }));

  test('changes hidden by assume-unchanged or skip-worktree', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      git(root, 'update-index', '--assume-unchanged', 'a.txt');
      writeFileSync(join(root, 'a.txt'), 'hidden\n');
      assert.equal(git(root, 'status', '--porcelain'), '', 'status is fooled');
      assert.equal(await projectStamp(root), null, 'assume-unchanged');
      git(root, 'update-index', '--no-assume-unchanged', 'a.txt');
      git(root, 'reset', '-q', '--hard');

      git(root, 'update-index', '--skip-worktree', 'b.txt');
      assert.equal(await projectStamp(root), null, 'skip-worktree');
      git(root, 'update-index', '--no-skip-worktree', 'b.txt');
      assert.equal(await projectStamp(root), head(root));
    }));

  test('an unmerged conflict and a pending operation on a clean tree', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      git(root, 'checkout', '-q', '-b', 'side');
      writeFileSync(join(root, 'a.txt'), 'side\n');
      git(root, 'commit', '-q', '-am', 'side');
      git(root, 'checkout', '-q', 'main');
      writeFileSync(join(root, 'a.txt'), 'main\n');
      git(root, 'commit', '-q', '-am', 'main');
      assert.throws(() => git(root, 'merge', '-q', 'side'));
      assert.equal(await projectStamp(root), null, 'unmerged');
      git(root, 'merge', '--abort');
      assert.equal(await projectStamp(root), head(root));

      git(root, 'bisect', 'start');
      assert.equal(git(root, 'status', '--porcelain'), '');
      assert.equal(await projectStamp(root), null, 'bisect');
      git(root, 'bisect', 'reset');
      assert.equal(await projectStamp(root), head(root));

      writeFileSync(join(root, '.git', 'index.lock'), '');
      assert.equal(await projectStamp(root), null, 'index lock');
    }));

  test('an unborn HEAD, a bare repository, a plain directory and a missing one', () =>
    withDir(async (dir) => {
      const empty = join(dir, 'empty');
      mkdirSync(empty);
      git(empty, 'init', '-q');
      assert.equal(await projectStamp(empty), null, 'unborn');

      const bare = join(dir, 'bare.git');
      git(dir, 'clone', '-q', '--bare', repo(dir), bare);
      assert.equal(await projectStamp(bare), null, 'bare');

      const plain = join(dir, 'plain');
      mkdirSync(plain);
      assert.equal(await projectStamp(plain), null, 'not a repository');
      assert.equal(await projectStamp(join(dir, 'missing')), null, 'missing');
      assert.equal(await projectStamp(''), null, 'empty path');
    }));

  test('a directory inside a repository', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      mkdirSync(join(root, 'nested'));
      writeFileSync(join(root, 'nested', 'c.txt'), 'c\n');
      git(root, 'add', '.');
      git(root, 'commit', '-q', '-m', 'nested');
      assert.equal(await projectStamp(root), head(root));
      assert.equal(await projectStamp(join(root, 'nested')), null);
    }));

  test('an aborted signal, before or during the call', () =>
    withDir(async (dir) => {
      const root = repo(dir);
      assert.equal(await projectStamp(root, AbortSignal.abort()), null);
      const controller = new AbortController();
      const running = projectStamp(root, controller.signal);
      controller.abort();
      assert.equal(await running, null);
      assert.equal(await projectStamp(root, new AbortController().signal), head(root));
    }));
});

describe('projectStamp: submodules', () => {
  /** `dir/super` with `dir/lib` added as the submodule `mod`, committed. */
  function superproject(dir: string): string {
    const lib = repo(dir, 'lib');
    const root = repo(dir, 'super');
    git(root, 'submodule', '--quiet', 'add', lib, 'mod');
    git(root, 'commit', '-q', '-m', 'add submodule');
    return root;
  }

  test('a checked-out, clean submodule is accepted', () =>
    withDir(async (dir) => {
      const root = superproject(dir);
      assert.equal(await projectStamp(root), head(root));
    }));

  test('a dirty submodule, or one at another commit, is refused', () =>
    withDir(async (dir) => {
      const root = superproject(dir);
      const mod = join(root, 'mod');

      writeFileSync(join(mod, 'stray.txt'), 'stray\n');
      assert.equal(await projectStamp(root), null, 'untracked inside');
      rmSync(join(mod, 'stray.txt'));

      writeFileSync(join(mod, 'a.txt'), 'changed\n');
      assert.equal(await projectStamp(root), null, 'modified inside');
      git(mod, 'commit', '-q', '-am', 'moved on');
      assert.equal(await projectStamp(root), null, 'other commit');

      git(mod, 'update-index', '--assume-unchanged', 'b.txt');
      git(root, 'commit', '-q', '-am', 'bump');
      assert.equal(await projectStamp(root), null, 'hidden entry inside');
      git(mod, 'update-index', '--no-assume-unchanged', 'b.txt');
      assert.equal(await projectStamp(root), head(root));
    }));

  test('a submodule that was never checked out is refused', () =>
    withDir(async (dir) => {
      const root = superproject(dir);
      const clone = join(dir, 'clone');
      git(dir, 'clone', '-q', root, clone);
      assert.equal(git(clone, 'status', '--porcelain'), '', 'status sees nothing wrong');
      assert.equal(await projectStamp(clone), null);
      git(clone, 'submodule', '--quiet', 'update', '--init');
      assert.equal(await projectStamp(clone), head(clone));
    }));
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { workspaceService } from '../apps/server/src/workspace-service.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { openWorkspaces, workspaceSpace, WorkspaceUnusableError } from '../packages/worker/src/workspaces.ts';

function git(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync(
    'git',
    ['-c', 'user.name=Hive', '-c', 'user.email=paired@example.invalid', '-c', 'core.autocrlf=false', ...args],
    {
      cwd,
      windowsHide: true,
      timeout: 10000,
      encoding: 'utf8',
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
    },
  ).trim();
}

const ample = { bavail: 4 * 1024 ** 3, blocks: 20 * 1024 ** 3, bsize: 1 };

function fixture(t: TestContext) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-paired-checkout-')));
  const root = join(dir, 'Hive data');
  const project = join(dir, 'project');
  let book: ReturnType<typeof openWorkspaces> | undefined;
  t.after(() => {
    book?.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(project);
  git(project, 'init', '-q', '-b', 'main');
  writeFileSync(join(project, 'file.txt'), 'original\n');
  git(project, 'add', 'file.txt');
  git(project, 'commit', '-qm', 'baseline');
  const base = git(project, 'rev-parse', 'HEAD');
  function open(space: Parameters<typeof openWorkspaces>[2] = async () => ample) {
    book?.close();
    book = openWorkspaces(root, project, space);
    return book;
  }
  return { root, project, base, id: randomUUID(), signal: new AbortController().signal, open };
}

test('paired work stays in its own detached checkout and cleanup protects local and worker edits', async (t) => {
  const { project, base, id, signal, open } = fixture(t);
  const book = open();
  const dir = await book.acquire(id, signal, undefined, base);
  assert.notEqual(dir, project);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), base);
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  assert.deepEqual(
    book.list().map((row) => row.id),
    [id],
  );
  writeFileSync(join(dir, 'file.txt'), 'worker edit');
  assert.equal(readFileSync(join(project, 'file.txt'), 'utf8'), 'original\n');
  const resumed = open();
  assert.equal(await resumed.acquire(id, signal, undefined, base), dir);
  assert.equal(await resumed.clean(id), false);
  assert.equal(readFileSync(join(dir, 'file.txt'), 'utf8'), 'worker edit');
  writeFileSync(join(dir, 'file.txt'), 'original\n');
  writeFileSync(join(project, 'file.txt'), 'local edit');
  assert.equal(await resumed.clean(id), true);
  assert.equal(existsSync(dir), false);
  assert.equal(readFileSync(join(project, 'file.txt'), 'utf8'), 'local edit');
  assert.equal(git(project, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
  await assert.rejects(resumed.acquire(id, signal, undefined, base), WorkspaceUnusableError);
});

test('invalid, conflicting and stale paired revisions reserve no checkout', async (t) => {
  const { project, base, id, signal, open } = fixture(t);
  let probes = 0;
  const book = open(async () => {
    probes++;
    git(project, 'commit', '--allow-empty', '-qm', 'move during disk check');
    return ample;
  });
  for (const invalid of ['', 'HEAD', base.slice(0, 12), base + '\n', 'x' + base])
    await assert.rejects(book.acquire(id, signal, undefined, invalid), /Invalid paired task revision/);
  await assert.rejects(book.acquire(id, signal, randomUUID(), base), /lead/);
  await assert.rejects(book.acquire(id, AbortSignal.abort(), undefined, base), { name: 'AbortError' });
  assert.equal(probes, 0);
  await assert.rejects(book.acquire(id, signal, undefined, base), /HEAD/);
  assert.equal(probes, 1);
  await assert.rejects(book.acquire(id, signal, undefined, base), /HEAD/);
  assert.equal(probes, 1);
  assert.deepEqual(book.list(), []);
  assert.equal(existsSync(join(project, '.git', 'worktrees', id)), false);
});

test('paired work reserves disk on the workspace volume before claiming the ID', async (t) => {
  const { base, id, signal, open } = fixture(t);
  let volume = '';
  let free = 2 * 1024 ** 3;
  const book = open(async (path) => {
    volume = path;
    return { ...ample, bavail: free };
  });
  for (const bytes of [free, NaN]) {
    free = bytes;
    await assert.rejects(book.acquire(id, signal, undefined, base), { code: workspaceSpace });
    assert.deepEqual(book.list(), []);
  }
  free = ample.bavail;
  const dir = await book.acquire(id, signal, undefined, base);
  assert.equal(volume, dirname(dir));
  free = 0;
  assert.equal(await book.acquire(id, signal, undefined, base), dir);
});

test('reusing a paired checkout requires both the original ledger base and the actual detached HEAD', async (t) => {
  const { project, base, id, signal, open } = fixture(t);
  const book = open();
  const dir = await book.acquire(id, signal, undefined, base);
  git(dir, 'checkout', '-qb', 'attached');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), base);
  await assert.rejects(book.acquire(id, signal, undefined, base), WorkspaceUnusableError);
  assert.equal(await book.clean(id), false);
  git(dir, 'checkout', '-q', '--detach', base);
  git(dir, 'commit', '--allow-empty', '-qm', 'worker commit');
  await assert.rejects(book.acquire(id, signal, undefined, base), WorkspaceUnusableError);
  assert.equal(await book.clean(id), false);
  assert.equal(await book.acquire(id, signal), dir);
  git(dir, 'checkout', '-q', '--detach', base);
  git(project, 'commit', '--allow-empty', '-qm', 'project commit');
  await assert.rejects(book.acquire(id, signal, undefined, base), /HEAD/);
  const next = git(project, 'rev-parse', 'HEAD');
  git(dir, 'checkout', '-q', '--detach', next);
  await assert.rejects(book.acquire(id, signal, undefined, next), WorkspaceUnusableError);
  assert.equal(book.list()[0].base, base);
  assert.equal(await book.clean(id), false);
});

test('paired tasks refuse linked content and a service with an unsafe ledger cannot fall back', async (t) => {
  const { root, project, id, signal } = fixture(t);
  const blob = git(project, 'rev-parse', 'HEAD:file.txt');
  git(project, 'update-index', '--add', '--cacheinfo', '120000,' + blob + ',alias');
  git(project, 'commit', '-qm', 'tracked symlink');
  const base = git(project, 'rev-parse', 'HEAD');
  const engine = new Engine({
    cwd: project,
    db: ':memory:',
    available: ['demo'],
    blocked: () => null,
    run: async () => {},
  });
  let service = workspaceService(root, project, engine);
  try {
    await assert.rejects(service.acquire(id, signal, undefined, 'HEAD'), /Invalid paired task revision/);
    await assert.rejects(service.acquire(id, signal, undefined, base), /links/);
    assert.equal(service.view(id), null);
    await service.close();
    linkSync(join(root, 'workspaces', 'ownership.sqlite'), join(root, 'other'));
    service = workspaceService(root, project, engine);
    await assert.rejects(service.acquire(id, signal, undefined, base), /Isolation unavailable/);
    assert.equal(service.view(id), null);
  } finally {
    await service.close();
    await engine.close();
  }
});

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { openWorkspaces, WorkspaceUnusableError } from '../packages/worker/src/workspaces.ts';

function git(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Hive fixture',
      '-c',
      'user.email=hive@example.invalid',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'core.autocrlf=false',
      ...args,
    ],
    {
      cwd,
      windowsHide: true,
      timeout: 10000,
      encoding: 'utf8',
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
    },
  ).trim();
}

function fixture(t: TestContext) {
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-workspace-branches-')));
  const project = join(tmp, 'project');
  const root = join(tmp, 'Hive data');
  let book: ReturnType<typeof openWorkspaces> | undefined;
  t.after(() => {
    book?.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(project);
  git(project, 'init', '-q');
  writeFileSync(join(project, 'file.txt'), 'initial\n');
  git(project, 'add', '.');
  git(project, 'commit', '-qm', 'baseline');
  function open(space?: Parameters<typeof openWorkspaces>[2]) {
    book?.close();
    book = openWorkspaces(root, project, space);
    return book;
  }
  return { project, open, signal: new AbortController().signal, lead: randomUUID(), worker: randomUUID() };
}

test('workers provision the lead first and keep its original base across commits and restarts', async (t) => {
  const { project, open, signal, lead, worker } = fixture(t);
  const base = git(project, 'rev-parse', 'HEAD');
  const book = open();
  const first = await book.acquire(worker, signal, lead);
  const parent = book.path(lead);
  assert.ok(parent);
  assert.notEqual(first, parent);
  writeFileSync(join(first, 'file.txt'), 'worker draft');
  for (const dir of [parent, project]) {
    writeFileSync(join(dir, 'file.txt'), 'committed change');
    git(dir, 'commit', '-qam', dir === project ? 'project change' : 'lead change');
    writeFileSync(join(dir, 'file.txt'), 'staged change');
    git(dir, 'add', 'file.txt');
    writeFileSync(join(dir, 'file.txt'), 'local change');
    writeFileSync(join(dir, 'draft'), 'untracked');
  }
  const resumed = open();
  const second = await resumed.acquire(randomUUID(), signal, lead);
  assert.equal(new Set([parent, first, second]).size, 3);
  assert.deepEqual(
    resumed.list().map((row) => row.base),
    [base, base, base],
  );
  assert.equal(git(second, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  assert.equal(git(second, 'rev-parse', 'HEAD'), base);
  assert.equal(readFileSync(join(second, 'file.txt'), 'utf8'), 'initial\n');
  assert.equal(existsSync(join(second, 'draft')), false);
  assert.equal(await resumed.acquire(worker, signal, lead), first);
  assert.equal(readFileSync(join(first, 'file.txt'), 'utf8'), 'worker draft');
  for (const dir of [parent, project]) {
    assert.equal(readFileSync(join(dir, 'file.txt'), 'utf8'), 'local change');
    assert.equal(git(dir, 'show', ':file.txt'), 'staged change');
  }
});

test('only an existing verified worker can continue after successful lead cleanup', async (t) => {
  const { open, signal, lead, worker } = fixture(t);
  const book = open();
  const dir = await book.acquire(worker, signal, lead);
  assert.equal(await book.clean(lead), true);
  const resumed = open();
  assert.equal(await resumed.acquire(worker, signal, lead), dir);
  await assert.rejects(resumed.acquire(randomUUID(), signal, lead), WorkspaceUnusableError);
  assert.equal(resumed.path(lead), null);
  assert.equal(resumed.list().length, 1);
  renameSync(dir, dir + '-saved');
  await assert.rejects(resumed.acquire(worker, signal, lead), WorkspaceUnusableError);
});

test('invalid IDs and cancellation cannot provision the lead or worker', async (t) => {
  const { open, signal, lead, worker } = fixture(t);
  const book = open();
  await assert.rejects(book.acquire('../invalid', signal, lead), /Invalid/);
  await assert.rejects(book.acquire(worker, signal, ''), /Invalid/);
  await assert.rejects(book.acquire(lead, signal, lead), /differ/);
  await assert.rejects(book.acquire(worker, AbortSignal.abort(), lead), { name: 'AbortError' });
  assert.deepEqual(book.list(), []);
});

test('a mismatched base or replaced lead cannot authorize a worker', async (t) => {
  const { project, open, signal, lead, worker } = fixture(t);
  const book = open();
  const parent = await book.acquire(lead, signal);
  git(project, 'commit', '--allow-empty', '-qm', 'move project');
  const otherId = randomUUID();
  const other = await book.acquire(otherId, signal);
  await assert.rejects(book.acquire(otherId, signal, lead), WorkspaceUnusableError);
  assert.equal(book.path(otherId), other);
  await book.acquire(worker, signal, lead);
  renameSync(parent, parent + '-saved');
  mkdirSync(parent);
  await assert.rejects(book.acquire(worker, signal, lead), WorkspaceUnusableError);
  await assert.rejects(book.acquire(randomUUID(), signal, lead), WorkspaceUnusableError);
  assert.equal(book.list().length, 3);
  assert.equal(readFileSync(join(parent + '-saved', 'file.txt'), 'utf8'), 'initial\n');
});

test('extra checkouts protect disk headroom and can retry without reserving an ID', async (t) => {
  const { open, signal, lead, worker } = fixture(t);
  let free = 2 * 1024 ** 3;
  const book = open(async () => ({ bavail: free, blocks: 20 * 1024 ** 3, bsize: 1 }));
  for (const bytes of [free, NaN, 0]) {
    free = bytes;
    await assert.rejects(book.acquire(worker, signal, lead), { code: 'HIVE_WORKSPACE_SPACE' });
    assert.equal(book.path(worker), null);
    assert.deepEqual(
      book.list().map((t) => t.id),
      [lead],
    );
  }
  free = 3 * 1024 ** 3;
  const path = await book.acquire(worker, signal, lead);
  free = 0;
  assert.equal(await book.acquire(worker, signal, lead), path);
});

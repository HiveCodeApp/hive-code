import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { Engine } from '../packages/core/src/engine.ts';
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
  const tmp = mkdtempSync(join(tmpdir(), 'hive-workspace-'));
  const root = join(tmp, 'Hive data');
  const project = join(tmp, 'test project');
  let current: ReturnType<typeof openWorkspaces> | undefined;
  t.after(() => {
    current?.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(project);
  git(project, 'init', '-q');
  writeFileSync(join(project, '.gitignore'), 'ignored/\n');
  writeFileSync(join(project, 'file.txt'), 'initial\n');
  git(project, 'add', '.');
  git(project, 'commit', '-qm', 'baseline');
  function open() {
    current?.close();
    current = openWorkspaces(root, project);
    return current;
  }
  return { root, project, id: randomUUID(), signal: new AbortController().signal, open };
}

test('detached workspaces start at committed HEAD, persist and cannot be recreated after cleanup', async (t) => {
  const { root, project, id, signal, open } = fixture(t);
  const base = git(project, 'rev-parse', 'HEAD');
  writeFileSync(join(project, 'file.txt'), 'local change');
  writeFileSync(join(project, 'untracked'), 'local');
  mkdirSync(join(project, 'ignored'));
  writeFileSync(join(project, 'ignored', 'secret'), 'fixture');
  writeFileSync(join(root, 'unrelated'), 'keep');
  const session = open();
  assert.equal(session.path(id), null);
  const dir = await session.acquire(id, signal);
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  assert.equal(readFileSync(join(dir, 'file.txt'), 'utf8'), 'initial\n');
  assert.equal(existsSync(join(dir, 'untracked')), false);
  assert.equal(existsSync(join(dir, 'ignored')), false);
  assert.equal(session.path(id), dir);
  session.pin(id, true);
  const resumed = open();
  assert.equal(await resumed.acquire(id, signal), dir);
  const [info] = resumed.list();
  assert.deepEqual(info, { id, path: dir, base, pin: true, created: info.created });
  assert.match((await resumed.inspect(id))!, /pinned/);
  assert.equal(await resumed.clean(id), false);
  resumed.pin(id, false);
  assert.equal(await resumed.inspect(id), null);
  assert.equal(await resumed.clean(id), true);
  assert.equal(existsSync(dir), false);
  assert.equal(readFileSync(join(project, 'file.txt'), 'utf8'), 'local change');
  assert.equal(readFileSync(join(root, 'unrelated'), 'utf8'), 'keep');
  const after = open();
  assert.deepEqual(after.list(), []);
  assert.equal(after.path(id), null);
  await assert.rejects(after.acquire(id, signal), /removed/);
});

test('a running turn resumes on its own local branch after a desktop update', async (t) => {
  let engine: Engine;
  t.after(() => engine?.close());
  const { project, root, open } = fixture(t);
  const calls: string[] = [];
  const session = randomUUID();
  function start() {
    const book = open();
    return new Engine({
      db: join(root, 'project.sqlite'),
      cwd: project,
      available: ['codex'],
      blocked: () => null,
      workspace: book.acquire,
      run: async ({ cwd, emit, sessionId, signal }) => {
        calls.push(cwd);
        if (sessionId) {
          assert.equal(sessionId, session);
          emit({ type: 'text', text: 'Finished' });
          return;
        }
        emit({ type: 'session', text: session });
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
      },
    });
  }
  engine = start();
  const id = engine.command(randomUUID(), {
    kind: 'create',
    provider: 'codex',
    isolated: true,
    prompt: 'test',
  });
  engine.tick();
  for (let i = 0; i < 600 && !calls.length && engine.liveCount; i++) await wait(25);
  assert.equal(calls.length, 1, engine.list[0].messages.at(-1)?.text);
  const [dir] = calls;
  assert.notEqual(dir, project);
  git(project, 'commit', '--allow-empty', '-qm', 'new project tip');
  git(dir, 'switch', '-qc', 'topic/work', git(project, 'rev-parse', 'HEAD'));
  writeFileSync(join(dir, 'file.txt'), 'staged');
  git(dir, 'add', 'file.txt');
  writeFileSync(join(dir, 'file.txt'), 'in progress');
  engine.setDraining(true);
  await engine.closeForUpdate();
  engine = start();
  engine.tick();
  for (let i = 0; i < 600 && engine.liveCount; i++) await wait(25);
  const thread = engine.list[0];
  assert.equal(thread.status, 'idle', thread.messages.at(-1)?.text);
  assert.equal(thread.id, id);
  assert.equal(thread.messages.at(-1)?.text, 'Finished');
  assert.deepEqual(calls, [dir, dir]);
  assert.equal(git(dir, 'branch', '--show-current'), 'topic/work');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), git(project, 'rev-parse', 'HEAD'));
  assert.equal(git(dir, 'show', ':file.txt'), 'staged');
  assert.equal(readFileSync(join(dir, 'file.txt'), 'utf8'), 'in progress');
  assert.equal(readFileSync(join(project, 'file.txt'), 'utf8'), 'initial\n');
});

test('attached branches block cleanup and cannot be shared with another checkout', async (t) => {
  const { project, id, signal, open } = fixture(t);
  const book = open();
  const dir = await book.acquire(id, signal);
  git(dir, 'switch', '-qc', 'topic');
  assert.match((await book.inspect(id))!, /local branch/);
  assert.equal(await book.clean(id), false);
  assert.equal(await book.acquire(id, signal), dir);
  git(dir, 'symbolic-ref', 'HEAD', git(project, 'symbolic-ref', 'HEAD'));
  await assert.rejects(book.acquire(id, signal), { reason: 'branch' });
  git(dir, 'symbolic-ref', 'HEAD', 'refs/heads/topic');
  assert.equal(await book.acquire(id, signal), dir);
  git(dir, 'tag', 'test-tag');
  git(dir, 'symbolic-ref', 'HEAD', 'refs/tags/test-tag');
  await assert.rejects(book.acquire(id, signal), WorkspaceUnusableError);
  assert.equal(await book.clean(id), false);
});

test('cleanup rechecks for ignored data, nested repositories, empty directories and hidden edits', async (t) => {
  const { id, signal, open } = fixture(t);
  const session = open();
  const dir = await session.acquire(id, signal);
  assert.equal(await session.inspect(id), null);
  const ignored = join(dir, 'ignored');
  mkdirSync(ignored);
  assert.equal(await session.clean(id), false);
  git(ignored, 'init', '-q');
  writeFileSync(join(ignored, 'draft'), 'keep');
  assert.equal(await session.clean(id), false);
  assert.equal(readFileSync(join(ignored, 'draft'), 'utf8'), 'keep');
  rmSync(ignored, { recursive: true });
  const extra = join(dir, 'extra');
  writeFileSync(extra, 'untracked');
  assert.equal(await session.clean(id), false);
  rmSync(extra);
  git(dir, 'update-index', '--assume-unchanged', 'file.txt');
  writeFileSync(join(dir, 'file.txt'), 'changed\n');
  assert.equal(await session.clean(id), false);
  git(dir, 'update-index', '--no-assume-unchanged', 'file.txt');
  git(dir, 'add', 'file.txt');
  assert.equal(await session.clean(id), false);
  assert.equal(await session.acquire(id, signal), dir);
  assert.equal(readFileSync(join(dir, 'file.txt'), 'utf8'), 'changed\n');
});

test('new commits survive reacquisition and cleanup, including a moved project HEAD', async (t) => {
  const { id, project, signal, open } = fixture(t);
  const session = open();
  const dir = await session.acquire(id, signal);
  git(dir, 'commit', '--allow-empty', '-qm', 'workspace commit');
  const commit = git(dir, 'rev-parse', 'HEAD');
  assert.equal(await session.clean(id), false);
  assert.equal(await session.acquire(id, signal), dir);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), commit);
  const other = randomUUID();
  await session.acquire(other, signal);
  git(project, 'commit', '--allow-empty', '-qm', 'project commit');
  assert.match((await session.inspect(other))!, /HEAD/);
  assert.equal(await session.clean(other), false);
});

test('refuse shared paths, invalid IDs, cancellation and a replacement junction', async (t) => {
  const { id, project, root, signal, open } = fixture(t);
  assert.throws(() => openWorkspaces(project, project), /separate/);
  const session = open();
  await assert.rejects(session.acquire('../other', signal), /Invalid/);
  await assert.rejects(session.acquire(id, AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(session.list(), []);
  const dir = await session.acquire(id, signal);
  const moved = dir + '-saved';
  renameSync(dir, moved);
  const target = join(root, 'other data');
  mkdirSync(target);
  writeFileSync(join(target, 'keep'), 'keep');
  symlinkSync(target, dir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(session.path(id), null);
  await assert.rejects(session.acquire(id, signal), /replaced/);
  assert.equal(await session.clean(id), false);
  assert.equal(readFileSync(join(target, 'keep'), 'utf8'), 'keep');
  assert.equal(existsSync(join(moved, 'file.txt')), true);
});

test('Git hooks stay disabled and repositories containing a gitlink are refused', async (t) => {
  const { project, id, signal, open } = fixture(t);
  const hooks = join(project, 'hooks');
  mkdirSync(hooks);
  writeFileSync(join(hooks, 'post-checkout'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  git(project, 'config', 'core.hooksPath', hooks);
  const session = open();
  await session.acquire(id, signal);
  const head = git(project, 'rev-parse', 'HEAD');
  git(project, 'update-index', '--add', '--cacheinfo', '160000,' + head + ',module');
  git(project, 'commit', '-qm', 'gitlink');
  await assert.rejects(session.acquire(randomUUID(), signal), /submodules/);
  assert.equal(session.list().length, 1);
});

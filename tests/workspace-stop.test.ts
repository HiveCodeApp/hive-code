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
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import {
  openWorkspaces,
  workspaceUnusable,
  WorkspaceUnusableError,
} from '../packages/worker/src/workspaces.ts';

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
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-workspace-stop-')));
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
  writeFileSync(join(project, 'file.txt'), 'initial\n');
  git(project, 'add', '.');
  git(project, 'commit', '-qm', 'baseline');
  function open() {
    current?.close();
    current = openWorkspaces(root, project);
    return current;
  }
  // A second connection, as another process or an earlier crashed one would have.
  function ledger<T>(use: (db: DatabaseSync) => T) {
    const db = new DatabaseSync(join(root, 'workspaces', 'ownership.sqlite'));
    try {
      return use(db);
    } finally {
      db.close();
    }
  }
  // Plain objects, so deepEqual is not thrown by SQLite's null-prototype rows.
  const state = (id: string) => {
    const found = ledger((db) => db.prepare('SELECT state,owner FROM workspaces WHERE id=?').get(id));
    return found && { state: found.state, owner: found.owner };
  };
  const events = (id: string) =>
    ledger((db) => db.prepare('SELECT event FROM workspace_audit WHERE id=? ORDER BY rowid').all(id)).map(
      (entry) => entry.event,
    );
  const signal = new AbortController().signal;
  return { root, project, id: randomUUID(), signal, open, ledger, state, events };
}

const unusable = (error: unknown) =>
  error instanceof WorkspaceUnusableError &&
  error.code === workspaceUnusable &&
  /Start a new thread/.test(error.message);

test('a stop during reserved creation still records ownership and leaves the thread usable', async (t) => {
  const { id, signal, open, state, events } = fixture(t);
  const session = open();
  const stop = new AbortController();
  let during = false;
  // Stop as soon as the ID is reserved and before the checkout is owned.
  const watch = setInterval(() => {
    if (stop.signal.aborted || !session.list().length) return;
    during = session.path(id) === null;
    stop.abort();
  }, 1);
  try {
    await assert.rejects(session.acquire(id, stop.signal), { name: 'AbortError' });
  } finally {
    clearInterval(watch);
  }
  assert.equal(during, true, 'the stop must arrive while the row is still being created');
  const row = state(id);
  assert.equal(row?.state, 'ready');
  assert.ok(row?.owner);
  assert.deepEqual(events(id), ['creating', 'ready']);
  const dir = session.path(id);
  assert.ok(dir);
  assert.equal(readFileSync(join(dir, 'file.txt'), 'utf8'), 'initial\n');
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  // The next turn, and a restart, reuse the same owned checkout.
  assert.equal(await session.acquire(id, signal), dir);
  const resumed = open();
  assert.equal(await resumed.acquire(id, signal), dir);
  assert.equal(await resumed.inspect(id), null);
  assert.equal(await resumed.clean(id), true);
  assert.equal(existsSync(dir), false);
});

test('a stop before reservation reserves nothing and can be retried', async (t) => {
  const { id, signal, open, state } = fixture(t);
  const session = open();
  await assert.rejects(session.acquire(id, AbortSignal.abort()), { name: 'AbortError' });
  // Abort while the project is still being verified, before any ledger write.
  const stop = new AbortController();
  const pending = session.acquire(id, stop.signal);
  stop.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(state(id), undefined);
  assert.deepEqual(session.list(), []);
  const dir = await session.acquire(id, signal);
  assert.equal(session.path(id), dir);
});

test('a stop while reacquiring a ready workspace keeps it ready', async (t) => {
  const { id, signal, open, state } = fixture(t);
  const session = open();
  const dir = await session.acquire(id, signal);
  const stop = new AbortController();
  const pending = session.acquire(id, stop.signal);
  stop.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(state(id)?.state, 'ready');
  assert.equal(await session.acquire(id, signal), dir);
});

test('an interrupted reservation is never adopted or deleted and reports a typed failure', async (t) => {
  const { id, project, signal, open, ledger, state } = fixture(t);
  const session = open();
  // What a crash between reservation and ownership leaves behind.
  ledger((db) =>
    db
      .prepare("INSERT INTO workspaces(project,id,base,created,state) VALUES(?,?,?,?,'creating')")
      .run(project, id, git(project, 'rev-parse', 'HEAD'), Date.now()),
  );
  const [{ path: dir }] = session.list();
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, 'partial'), 'keep');
  assert.equal(session.path(id), null);
  await assert.rejects(session.acquire(id, signal), unusable);
  await assert.rejects(session.acquire(id, signal), unusable);
  assert.equal(await session.clean(id), false);
  assert.deepEqual(state(id), { state: 'creating', owner: null });
  assert.equal(readFileSync(join(dir, 'partial'), 'utf8'), 'keep');
  // A real registration under the same name is still not ours to take.
  rmSync(dir, { recursive: true });
  git(project, 'worktree', 'add', '-q', '--detach', dir, 'HEAD');
  await assert.rejects(open().acquire(id, signal), unusable);
  assert.equal(readFileSync(join(dir, 'file.txt'), 'utf8'), 'initial\n');
  assert.deepEqual(state(id), { state: 'creating', owner: null });
});

test('a checkout outside the ledger is refused with a typed failure and nothing is reserved', async (t) => {
  const { id, project, signal, open, ledger, state } = fixture(t);
  const session = open();
  // Borrow the reserved location of another ID, then forget that row.
  const other = randomUUID();
  ledger((db) =>
    db
      .prepare("INSERT INTO workspaces(project,id,base,created,state) VALUES(?,?,?,?,'creating')")
      .run(project, other, git(project, 'rev-parse', 'HEAD'), Date.now()),
  );
  const dir = join(session.list()[0].path, '..', id);
  ledger((db) => db.prepare('DELETE FROM workspaces WHERE id=?').run(other));
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, 'unknown'), 'keep');
  await assert.rejects(session.acquire(id, signal), unusable);
  assert.equal(state(id), undefined);
  assert.deepEqual(session.list(), []);
  assert.equal(readFileSync(join(dir, 'unknown'), 'utf8'), 'keep');
});

test('a failure after reservation is typed, stays failed and leaves the project alone', async (t) => {
  const { id, project, signal, open, state, events } = fixture(t);
  // The commit and its tree verify, but Git cannot check the file out.
  const blob = git(project, 'rev-parse', 'HEAD:file.txt');
  rmSync(join(project, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  const session = open();
  await assert.rejects(session.acquire(id, signal), unusable);
  assert.deepEqual(state(id), { state: 'creating', owner: null });
  assert.deepEqual(events(id), ['creating', 'creation interrupted']);
  assert.equal(session.path(id), null);
  await assert.rejects(session.acquire(id, signal), unusable);
  assert.deepEqual(state(id), { state: 'creating', owner: null });
  assert.equal(readFileSync(join(project, 'file.txt'), 'utf8'), 'initial\n');
  // Another thread ID is unaffected by this one's reservation.
  assert.equal(session.list().length, 1);
});

test('a removed or replaced ready workspace is typed and the moved copy is kept', async (t) => {
  const { id, signal, open } = fixture(t);
  const session = open();
  const dir = await session.acquire(id, signal);
  const moved = dir + '-saved';
  renameSync(dir, moved);
  await assert.rejects(session.acquire(id, signal), unusable);
  mkdirSync(dir, { mode: 0o700 });
  await assert.rejects(session.acquire(id, signal), unusable);
  assert.equal(readFileSync(join(moved, 'file.txt'), 'utf8'), 'initial\n');
  assert.equal(await session.clean(id), false);
});

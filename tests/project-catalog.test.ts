import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Projects } from '../apps/desktop/src/projects.ts';
import { CatalogError, openProjectCatalog } from '../apps/server/src/project-catalog.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { hostProjectId } from '../packages/contracts/src/host-projects.ts';
import type { Thread } from '../packages/contracts/src/index.ts';
import { Store } from '../packages/core/src/store.ts';
import { openWorkspaces } from '../packages/worker/src/workspaces.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Hive', '-c', 'user.email=hive@example.invalid', ...args], {
    cwd,
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  });

/** A private home, a projects folder and a local stand-in for GitHub. */
function fixture(ctx: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive catalog ')));
  const github = join(root, 'github');
  const folder = join(root, 'projects');
  const home = openHome(join(root, 'state'));
  const source = pathToFileURL(github).href + '/';
  let catalog = openProjectCatalog(home, { folder, source });
  const handles: { close(): void }[] = [];
  ctx.after(() => {
    for (const handle of handles) handle.close();
    catalog.close();
    home.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    handles,
    home,
    folder,
    get catalog() {
      return catalog;
    },
    restart() {
      catalog.close();
      catalog = openProjectCatalog(home, { folder, source });
    },
    publish(repo: string) {
      const seed = join(root, 'seed', repo);
      mkdirSync(seed, { recursive: true });
      git(seed, 'init', '-q');
      writeFileSync(join(seed, 'name.txt'), repo);
      git(seed, 'add', '.');
      git(seed, 'commit', '-qm', 'init');
      const bare = join(github, repo + '.git');
      git(root, 'clone', '-q', '--bare', seed, bare);
      return bare;
    },
  };
}
const refusal = (pattern: RegExp) => (error: unknown) => {
  assert.ok(error instanceof CatalogError, String(error));
  assert.match(error.message, pattern);
  return true;
};
const thread = (title: string, at: number, status: Thread['status'] = 'idle'): Thread => ({
  id: crypto.randomUUID(),
  provider: 'demo',
  created: at,
  updated: at,
  activityAt: at,
  title,
  messages: [],
  status,
  queue: [],
  children: [],
});

test('a clone is saved once, reopened by any spelling and listed without its path', async (ctx) => {
  const f = fixture(ctx);
  f.publish('team/orbit');
  assert.ok(!existsSync(f.folder));
  assert.deepEqual(f.catalog.list(), [{ id: 'scratch', name: 'Scratch', open: false }]);
  const request = { kind: 'clone', repo: 'team/orbit' } as const;
  // Two windows ask at once.
  const [first, second] = await Promise.all([
    f.catalog.resolve(request),
    f.catalog.resolve({ ...request, repo: 'https://github.com/team/orbit.git' }),
  ]);
  assert.equal(first.id, second.id);
  assert.ok(hostProjectId.safeParse(first.id).success);
  assert.equal(first.project.cwd, join(f.folder, 'orbit'));
  assert.deepEqual(readdirSync(f.folder), ['orbit']);
  assert.equal(
    git(first.project.cwd, 'remote', 'get-url', 'origin').trim(),
    'https://github.com/team/orbit.git',
  );
  rmSync(join(f.root, 'github'), { recursive: true });
  // Already saved, so this needs no network.
  assert.equal((await f.catalog.resolve({ ...request, repo: 'Team/ORBIT' })).id, first.id);
  const list = f.catalog.list();
  assert.deepEqual(list[0], { id: first.id, name: 'orbit', repo: 'team/orbit', open: false });
  assert.ok(!JSON.stringify(list).includes(f.root));
});

test('an existing checkout is adopted and anything else in the way is left alone', async (ctx) => {
  const f = fixture(ctx);
  f.publish('team/orbit');
  f.publish('other/orbit');
  mkdirSync(f.folder);
  const target = join(f.folder, 'orbit');
  git(f.folder, 'clone', '-q', join(f.root, 'github/team/orbit.git'), target);
  git(target, 'remote', 'set-url', 'origin', 'git@github.com:Team/Orbit.git');
  writeFileSync(join(target, 'draft.txt'), 'unsaved work');
  const adopted = await f.catalog.resolve({ kind: 'clone', repo: 'team/orbit' });
  assert.equal(adopted.project.cwd, target);
  assert.ok(existsSync(join(target, 'draft.txt')));
  await assert.rejects(f.catalog.resolve({ kind: 'clone', repo: 'other/orbit' }), refusal(/already exists/));
  await assert.rejects(f.catalog.resolve({ kind: 'create', name: 'orbit' }), refusal(/already exists/));
  assert.deepEqual(readdirSync(f.folder), ['orbit']);
});

test('a failed clone leaves nothing behind and keeps Git output private', async (ctx) => {
  const f = fixture(ctx);
  ctx.after(() => {
    for (const name of ['COUNT', 'KEY_0', 'VALUE_0']) delete process.env['GIT_CONFIG_' + name];
  });
  // A credential in the owner's Git settings ends up in Git's own error message.
  process.env.GIT_CONFIG_COUNT = '1';
  process.env.GIT_CONFIG_KEY_0 = `url.file:///user:hunter2@nowhere/.insteadOf`;
  process.env.GIT_CONFIG_VALUE_0 = 'https://github.com/secret/';
  await assert.rejects(f.catalog.resolve({ kind: 'clone', repo: 'secret/thing' }), (error: Error) => {
    assert.ok(error instanceof CatalogError);
    assert.doesNotMatch(error.message + String(error.stack) + String(error.cause), /hunter2|fatal/);
    return refusal(/Could not clone/)(error);
  });
  assert.deepEqual(readdirSync(f.folder), []);
  // The same request works once the repository exists.
  f.publish('team/late');
  await assert.rejects(f.catalog.resolve({ kind: 'clone', repo: '../late' }), refusal(/owner\/repo/));
  // A host killed while cloning an hour ago left a partial copy. A recent one may still be in use.
  for (const [name, age] of [
    ['old', 7200],
    ['new', 60],
  ] as const) {
    const path = join(f.folder, '.hive-clone-' + name);
    mkdirSync(path);
    const at = Date.now() / 1000 - age;
    utimesSync(path, at, at);
  }
  await f.catalog.resolve({ kind: 'clone', repo: 'team/late' });
  assert.deepEqual(readdirSync(f.folder).sort(), ['.hive-clone-new', 'late']);
});

test('a new project is a Git repository that offers worktrees after its first commit', async (ctx) => {
  const f = fixture(ctx);
  const made = await f.catalog.resolve({ kind: 'create', name: 'Bee Garden' });
  assert.equal(made.project.cwd, join(f.folder, 'Bee Garden'));
  // The service opens this ledger once, when the project starts.
  const ledger = openWorkspaces(f.home.root, made.project.cwd);
  f.handles.push(ledger);
  assert.equal(await ledger.supported(), false);
  git(made.project.cwd, 'commit', '-q', '--allow-empty', '-m', 'first');
  assert.equal(await ledger.supported(), true);
  await assert.rejects(f.catalog.resolve({ kind: 'create', name: '../up' }), refusal(/simple folder name/));
  // It gains a GitHub remote later. Opening it is enough to notice.
  git(made.project.cwd, 'remote', 'add', 'origin', 'https://github.com/team/garden.git');
  await f.catalog.resolve({ kind: 'open', id: made.id });
  assert.equal(f.catalog.list()[0].repo, 'team/garden');
});

test('folders open by path and Hive storage, home and missing paths are refused', async (ctx) => {
  const f = fixture(ctx);
  const key = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
  const before = process.env[key];
  ctx.after(() => {
    if (before === undefined) delete process.env[key];
    else process.env[key] = before;
  });
  process.env[key] = f.root;
  const site = join(f.root, 'work/site');
  mkdirSync(site, { recursive: true });
  symlinkSync(site, join(f.root, 'link'), 'junction');
  const opened = await f.catalog.resolve({ kind: 'folder', path: '~/work/site' });
  assert.equal(opened.project.cwd, site);
  assert.equal((await f.catalog.resolve({ kind: 'folder', path: join(f.root, 'link') })).id, opened.id);
  assert.equal((await f.catalog.resolve({ kind: 'folder', path: f.home.scratch })).id, 'scratch');
  assert.equal(f.catalog.list().length, 2);
  for (const path of ['~', '/', f.root, f.home.root, join(f.home.root, 'scratch/..')])
    await assert.rejects(f.catalog.resolve({ kind: 'folder', path }), refusal(/dedicated project folder/));
  for (const path of ['~/nothing', '/no/such\0folder'])
    await assert.rejects(f.catalog.resolve({ kind: 'folder', path }), refusal(/cannot find or read/));
  await assert.rejects(f.catalog.resolve({ kind: 'folder', path: 'work/site' }), refusal(/full path/));
  const inside = openProjectCatalog(f.home, { folder: join(f.home.root, 'projects') });
  await assert.rejects(inside.resolve({ kind: 'create', name: 'x' }), refusal(/outside Hive storage/));
  inside.close();
  const standard = openProjectCatalog(f.home);
  assert.equal(standard.folder, process.env.HIVE_PROJECTS ?? join('~', 'projects'));
  standard.close();
});

test('a missing folder or a changed remote is explained, and a deleted clone can come back', async (ctx) => {
  const f = fixture(ctx);
  f.publish('team/orbit');
  const request = { kind: 'clone', repo: 'team/orbit' } as const;
  const { id, project } = await f.catalog.resolve(request);
  git(project.cwd, 'remote', 'set-url', 'origin', 'https://github.com/team/changed.git');
  await assert.rejects(f.catalog.resolve({ kind: 'open', id }), refusal(/remote changed/));
  // Opening the folder by path confirms the new remote.
  assert.equal((await f.catalog.resolve({ kind: 'folder', path: project.cwd })).id, id);
  assert.equal(f.catalog.list()[0].repo, 'team/changed');
  git(project.cwd, 'remote', 'set-url', 'origin', 'https://github.com/team/orbit.git');
  await f.catalog.resolve({ kind: 'folder', path: project.cwd });
  const moved = join(f.root, 'elsewhere');
  renameSync(project.cwd, moved);
  assert.equal(f.catalog.list()[0].unavailable, true);
  await assert.rejects(f.catalog.resolve({ kind: 'open', id }), refusal(/Saved folder unavailable/));
  assert.equal((await f.catalog.resolve(request)).id, id);
  assert.equal(f.catalog.list()[0].unavailable, undefined);
  await assert.rejects(f.catalog.resolve({ kind: 'open', id: 'a'.repeat(64) }), refusal(/not saved/));

  // A checkout kept outside the projects folder was moved. Don't hide that with a second copy.
  f.publish('team/away');
  const away = join(f.root, 'away');
  renameSync(moved, away);
  git(away, 'remote', 'set-url', 'origin', 'https://github.com/team/away.git');
  await f.catalog.resolve({ kind: 'folder', path: away });
  renameSync(away, moved);
  await assert.rejects(f.catalog.resolve({ kind: 'clone', repo: 'team/away' }), refusal(/unavailable/));
  assert.ok(!existsSync(join(f.folder, 'away')));
});

test('open state survives a restart and an older desktop shares the same home', async (ctx) => {
  const f = fixture(ctx);
  const { id, project } = await f.catalog.resolve({ kind: 'create', name: 'shared' });
  f.catalog.setOpen(id, true);
  f.catalog.setOpen('scratch', true);
  f.catalog.setOpen('scratch', true);
  assert.throws(() => f.catalog.setOpen('b'.repeat(64), true), refusal(/not saved/));
  f.restart();
  assert.deepEqual(
    f.catalog.list().map((entry) => [entry.id, entry.open]),
    [
      [id, true],
      ['scratch', true],
    ],
  );
  f.catalog.setOpen('scratch', false);
  f.catalog.setOpen(id, false);
  f.catalog.setOpen(id, true);

  // The statements in the first desktop release, which fill `projects` by position.
  const other = join(f.root, 'desktop project');
  mkdirSync(other);
  const desktop = f.home.project(other);
  const db = new DatabaseSync(join(f.home.root, 'projects.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS projects (id TEXT UNIQUE, cwd TEXT NOT NULL, repo TEXT)');
  const insert = db.prepare('INSERT OR REPLACE INTO projects VALUES (?, ?, ?)');
  insert.run(id + '.sqlite', project.cwd, null);
  insert.run(desktop.db.split(/[\\/]/).at(-1)!, other, null);
  assert.equal(db.prepare('SELECT id, cwd, repo FROM projects ORDER BY rowid DESC').all().length, 2);
  db.close();
  f.restart();
  assert.deepEqual(
    f.catalog.list().map((entry) => [entry.name, entry.open]),
    [
      ['desktop project', false],
      ['shared', true],
      ['Scratch', false],
    ],
  );

  // And the current desktop opens what the host saved.
  const projects = new Projects(f.home);
  f.handles.push(projects);
  const choice = projects.list(project.cwd, []).saved.find((item) => item.current)!;
  assert.equal(choice.id, id + '.sqlite');
  const reopened = await projects.resolve({ kind: 'saved', id: choice.id }, async () => assert.fail());
  assert.equal(reopened?.db, project.db);
});

test('the host and desktop agree on duplicate names and never show history under the wrong folder', async (ctx) => {
  const f = fixture(ctx);
  const open = async (owner: string) => {
    const path = join(f.root, owner, 'project');
    mkdirSync(path, { recursive: true });
    git(path, 'init', '-q');
    git(path, 'remote', 'add', 'origin', 'https://github.com/' + owner + '/project.git');
    return f.catalog.resolve({ kind: 'folder', path });
  };
  const a = await open('one');
  const b = await open('two');
  const store = new Store(a.project.db);
  try {
    store.write([thread('private to one', 1)], 'create');
  } finally {
    store.close();
  }
  const desktop = new Projects(f.home);
  const db = new DatabaseSync(join(f.home.root, 'projects.sqlite'));
  try {
    const names = () =>
      f.catalog
        .list()
        .filter((v) => v.id !== 'scratch')
        .map((v) => v.name);
    assert.deepEqual(names(), ['project · @two', 'project · @one']);
    assert.deepEqual(
      desktop.list(f.home.scratch, []).saved.map((v) => v.name),
      names(),
    );
    assert.deepEqual(
      desktop
        .threads(f.home.scratch)
        .projects.slice(0, 2)
        .map((v) => v.name),
      names(),
    );
    assert.equal(f.catalog.threads([a.id]).length, 1);
    db.prepare('UPDATE projects SET cwd = ? WHERE id = ?').run(b.project.cwd, a.id + '.sqlite');
    assert.deepEqual(names(), ['project']);
    assert.deepEqual(f.catalog.threads([a.id]), []);
    assert.deepEqual(desktop.threads(f.home.scratch).threads, []);
    await assert.rejects(f.catalog.resolve({ kind: 'open', id: a.id }), refusal(/not saved/));
    await assert.rejects(
      desktop.resolve({ kind: 'saved', id: a.id + '.sqlite' }, async () => assert.fail()),
      refusal(/unavailable/),
    );
    await f.catalog.resolve({ kind: 'folder', path: a.project.cwd });
    assert.equal(f.catalog.threads([a.id]).length, 1);
  } finally {
    desktop.close();
    db.close();
  }
});

test('closed projects show their leads, newest first, under the host ID', async (ctx) => {
  const f = fixture(ctx);
  const a = await f.catalog.resolve({ kind: 'create', name: 'a' });
  const b = await f.catalog.resolve({ kind: 'create', name: 'b' });
  const save = (file: string, threads: Thread[]) => {
    const store = new Store(file);
    store.write(threads, 'create');
    store.close();
  };
  const lead = thread('oldest', 1, 'running');
  save(a.project.db, [lead, { ...thread('worker', 9), parent: lead.id }, thread('newest', 5)]);
  save(f.home.project().db, [thread('middle', 3)]);
  const wanted = [a.id, b.id, 'scratch', '../state', 'c'.repeat(64)];
  assert.deepEqual(
    f.catalog.threads(wanted).map((item) => [item.title, item.project, item.status]),
    [
      ['newest', a.id, 'idle'],
      ['middle', 'scratch', 'idle'],
      ['oldest', a.id, 'interrupted'],
    ],
  );
  assert.equal(f.catalog.threads(['scratch']).length, 1);
  assert.equal(f.catalog.threads([]).length, 0);
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Projects } from '../apps/desktop/src/projects.ts';
import { cloneFailure } from '../apps/server/src/saved-projects.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { githubRepository } from '../packages/contracts/src/projects.ts';
import { Store } from '../packages/core/src/store.ts';

test('clone failures explain recovery without exposing Git output', () => {
  assert.match(cloneFailure({ code: 'ENOENT' }, true), /Install Git/);
  assert.match(cloneFailure({ stderr: 'Could not resolve host' }, true), /internet/);
  const error = { stderr: 'fatal: Authentication failed for sensitive-url' };
  assert.match(cloneFailure(error, true), /sign in/);
  assert.doesNotMatch(cloneFailure(error, true), /sensitive-url/);
  assert.match(cloneFailure(error, false), /host/);
});

test('GitHub links normalize to safe repository roots', () => {
  for (const text of [
    'team/project',
    ' https://github.com/team/project.git/ ',
    'git@github.com:team/project.git',
  ])
    assert.equal(githubRepository(text), 'team/project');
  for (const text of [
    'https://token@github.com/team/project',
    'https://github.com.evil/team/project',
    'org/..',
    'org/.',
    'org/CON',
    'org/.git.git',
    'org/repo?token=123',
    'org/repo/tree/main',
    '--upload-pack=cmd',
    'org/repo\\other',
    'file:///tmp/repo',
    'team/repo\ncommand',
    {},
    null,
  ])
    assert.equal(githubRepository(text), undefined);
});

test('a newly cloned desktop folder is discoverable and opens without a second clone', async (ctx) => {
  // Windows may supply an 8.3 temp path while folder discovery returns the long name.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-local-')));
  const desktop = join(root, 'Desktop');
  mkdirSync(desktop);
  const home = openHome(join(root, 'state'));
  const projects = new Projects(home, [desktop]);
  ctx.after(() => {
    projects.close();
    home.close();
    rmSync(root, { recursive: true, force: true });
  });
  assert.deepEqual(await projects.search.search('Atlas'), []);
  const folder = join(desktop, 'Atlas');
  execFileSync('git', ['init', '-q', folder], { timeout: 10000 });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/team/Atlas.git'], {
    cwd: folder,
    timeout: 10000,
  });
  projects.search.refresh();
  const [found] = await projects.search.search('Atlas');
  const project = await projects.resolve({ kind: 'folder' }, async () => folder);
  assert.equal(project?.cwd, folder);
  await projects.remember(project!);
  assert.equal(projects.repository(project!), 'team/Atlas');
  const local = { kind: 'local', id: found.id } as const;
  assert.equal((await projects.resolve(local, async () => undefined))?.cwd, folder);
  await assert.rejects(
    projects.resolve({ kind: 'folder' }, async () => home.root),
    /outside Hive/,
  );
  rmSync(folder, { recursive: true });
  await assert.rejects(
    projects.resolve(local, async () => undefined),
    /moved or was deleted/,
  );
  await assert.rejects(
    projects.resolve({ kind: 'folder' }, async () => folder),
    /moved or was deleted/,
  );
});

test('a native folder selection or a clone can be reopened with its project data after restart', async (ctx) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive projects ')));
  const home = openHome(join(root, 'state'));
  let projects = new Projects(home);
  ctx.after(() => {
    projects.close();
    home.close();
    rmSync(root, { recursive: true, force: true });
  });
  const source = join(root, 'fixture');
  mkdirSync(source);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, timeout: 10000 });
  git(source, 'init', '-q');
  writeFileSync(join(source, 'test.txt'), 'project data');
  git(source, 'add', '.');
  git(source, '-c', 'user.name=Hive', '-c', 'user.email=hive@example.invalid', 'commit', '-qm', 'init');
  // Exercise a real clone without contacting GitHub or a provider.
  process.env.GIT_CONFIG_COUNT = '1';
  process.env.GIT_CONFIG_KEY_0 = 'url.' + pathToFileURL(source).href + '.insteadOf';
  process.env.GIT_CONFIG_VALUE_0 = 'https://github.com/example/project.git';
  const request = { kind: 'repository', repo: 'example/project' } as const;
  const never = async () => assert.fail('unexpected folder prompt');
  assert.equal(await projects.resolve(request, async () => undefined), undefined);
  await assert.rejects(projects.resolve({ ...request, repo: '../private' }, never), /Enter a GitHub/);
  await assert.rejects(
    projects.resolve(request, async () => home.root),
    /outside Hive/,
  );
  const project = (await projects.resolve(request, async () => root))!;
  assert.equal(readFileSync(join(project.cwd, 'test.txt'), 'utf8'), 'project data');
  await assert.rejects(
    projects.resolve(request, async () => root),
    /existing/,
  );
  const store = new Store(project.db);
  store.saveContext({ enabled: true, notes: 'saved', version: 0 });
  store.close();
  await projects.remember(project);
  await projects.remember((await projects.resolve({ kind: 'folder' }, async () => source))!);
  projects.close();
  projects = new Projects(home);
  const choices = projects.list(source, [
    { repo: 'Example/Project', chats: 2 },
    { repo: 'other/project', chats: 1 },
  ]);
  assert.deepEqual(choices.recent, [{ repo: 'other/project', chats: 1 }]);
  assert.equal(choices.saved.length, 2);
  assert.equal(choices.saved[0].current, true);
  assert.equal(choices.saved[1].repo, request.repo);
  assert.ok(!JSON.stringify(choices).includes(root));
  const saved = { kind: 'saved', id: choices.saved[1].id } as const;
  assert.equal((await projects.resolve(saved, never))?.cwd, project.cwd);
  const reopened = (await projects.resolve({ ...request, repo: 'Example/PROJECT' }, never))!;
  const again = new Store(reopened.db);
  assert.equal(again.context().notes, 'saved');
  again.close();
  assert.equal((await projects.resolve({ kind: 'scratch' }, never))?.cwd, home.scratch);
  git(project.cwd, 'remote', 'set-url', 'origin', 'https://github.com/example/changed.git');
  await assert.rejects(projects.resolve(saved, never), /remote changed/);
  await assert.rejects(projects.resolve({ ...saved, id: source }, never), /Saved project unavailable/);
  rmSync(project.cwd, { recursive: true });
  await assert.rejects(projects.resolve(saved, never), /Saved folder unavailable/);
});

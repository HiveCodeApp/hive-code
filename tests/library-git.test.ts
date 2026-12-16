import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  bareRepository,
  checkpointRef,
  copyRef,
  exportBundle,
  importBundle,
  knownCommits,
  takeCheckpoint,
} from '../apps/server/src/library-git.ts';
import { keepsKeys } from '../packages/core/src/secrets.ts';
import { git, repository } from './library-fixture.ts';

const thread = '11111111-1111-4111-8111-111111111111';
const host = '22222222-2222-4222-8222-222222222222';
const { signal } = new AbortController();

function folder(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-library-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = repository(join(root, 'project'));
  const take = () => takeCheckpoint(cwd, thread, join(root, 'tmp'), signal);
  return { root, cwd, take };
}
const files = (cwd: string, commit: string) => git(cwd, 'ls-tree', '-r', '--name-only', commit).split('\n');
/** Everything about the checkout that a checkpoint must leave alone. */
const state = (cwd: string) => ({
  index: readFileSync(join(cwd, '.git/index')).toString('hex'),
  head: git(cwd, 'rev-parse', 'HEAD'),
  branches: git(cwd, 'for-each-ref', 'refs/heads', 'refs/tags'),
  status: git(cwd, 'status', '--porcelain=v1', '-uall'),
});

test('a checkpoint has committed, changed and new files and leaves the checkout alone', async (t) => {
  const { cwd, take } = folder(t);
  writeFileSync(join(cwd, 'kept.txt'), 'second\n');
  writeFileSync(join(cwd, 'staged.txt'), 'staged\n');
  git(cwd, 'add', 'staged.txt');
  writeFileSync(join(cwd, 'staged.txt'), 'staged and edited\n');
  rmSync(join(cwd, 'gone.txt'));
  mkdirSync(join(cwd, 'new folder'));
  writeFileSync(join(cwd, 'new folder/ü file.txt'), 'new\n');
  mkdirSync(join(cwd, 'ignored'));
  writeFileSync(join(cwd, 'ignored/cache.txt'), 'cache\n');
  writeFileSync(join(cwd, 'run.log'), 'log\n');
  const before = state(cwd);
  const commit = await take();
  assert.ok(commit);
  assert.deepEqual(state(cwd), before);
  assert.deepEqual(
    git(cwd, '-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', commit).split('\n'),
    ['.gitignore', 'kept.txt', 'new folder/ü file.txt', 'staged.txt'],
  );
  assert.equal(git(cwd, 'show', commit + ':kept.txt'), 'second');
  assert.equal(git(cwd, 'show', commit + ':staged.txt'), 'staged and edited');
  assert.equal(git(cwd, 'rev-parse', commit + '^'), before.head);
  assert.equal(git(cwd, 'rev-parse', checkpointRef(thread)), commit);
  assert.equal(
    git(cwd, 'log', '-1', '--format=%an %ae %cn %ce', commit),
    'Hive hive@localhost Hive hive@localhost',
  );
  assert.equal(await take(), commit, 'nothing changed, so nothing is written');
  writeFileSync(join(cwd, 'kept.txt'), 'third\n');
  assert.notEqual(await take(), commit);
});

test(
  'a checkpoint runs no hook, filter or signing program',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, cwd, take } = folder(t);
    const ran = join(root, 'ran');
    const program = join(root, 'program');
    writeFileSync(program, `#!/bin/sh\necho "$0 $*" >> '${ran}'\ncat\n`);
    chmodSync(program, 0o755);
    for (const hook of ['pre-commit', 'post-index-change', 'reference-transaction', 'post-commit']) {
      writeFileSync(join(cwd, '.git/hooks', hook), `#!/bin/sh\necho ${hook} >> '${ran}'\n`);
      chmodSync(join(cwd, '.git/hooks', hook), 0o755);
    }
    const set = (key: string, value: string) => git(cwd, 'config', key, value);
    set('filter.odd=name.clean', program);
    set('filter.odd=name.required', 'true');
    set('filter.long.process', program);
    set('diff.odd.textconv', program);
    set('core.fsmonitor', program);
    set('commit.gpgSign', 'true');
    set('gpg.program', program);
    writeFileSync(join(cwd, '.gitattributes'), '*.txt filter=odd=name diff=odd\n*.bin filter=long\n');
    writeFileSync(join(cwd, 'kept.txt'), 'raw\n');
    writeFileSync(join(cwd, 'new.bin'), 'raw\n');
    // Anything Git ran for the setup above doesn't count.
    rmSync(ran, { force: true });
    const commit = await take();
    assert.ok(commit);
    assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '');
    assert.ok(files(cwd, commit).includes('new.bin'));
  },
);

test('env files, key files and very large files stay out', async (t) => {
  const { cwd, take } = folder(t);
  writeFileSync(join(cwd, '.env'), 'NAME=committed\n');
  git(cwd, 'add', '-f', '.env');
  git(cwd, 'commit', '-q', '-m', 'Env');
  writeFileSync(join(cwd, '.env'), 'NAME=private value\n');
  git(cwd, 'add', '-f', '.env');
  writeFileSync(join(cwd, '.env'), 'NAME=newer private value\n');
  writeFileSync(join(cwd, '.env.local'), 'NAME=local value\n');
  writeFileSync(join(cwd, 'server.pem'), 'private\n');
  git(cwd, 'add', '-f', 'server.pem');
  writeFileSync(join(cwd, '.env.example'), 'NAME=\n');
  writeFileSync(join(cwd, 'huge.bin'), Buffer.alloc(25 * 1024 * 1024 + 1));
  writeFileSync(join(cwd, 'gone.txt'), Buffer.alloc(25 * 1024 * 1024 + 1));
  const before = state(cwd);
  const commit = (await take())!;
  assert.deepEqual(state(cwd), before);
  assert.deepEqual(files(cwd, commit), ['.env', '.env.example', '.gitignore', 'gone.txt', 'kept.txt']);
  assert.equal(git(cwd, 'show', commit + ':.env'), 'NAME=committed');
  assert.equal(git(cwd, 'show', commit + ':gone.txt'), 'delete me');
  const message = git(cwd, 'log', '-1', '--format=%B', commit);
  for (const line of [
    'huge.bin (too large)',
    'gone.txt (too large)',
    '.env.local (private)',
    'server.pem (private)',
  ])
    assert.ok(message.includes(line), line);
  for (const path of [
    '.env',
    'a/.env.production',
    '.envrc',
    'id_rsa',
    'x/credentials.json',
    '.ssh/config',
    'a.key',
  ])
    assert.ok(keepsKeys(path), path);
  for (const path of ['.env.example', 'environment.ts', 'credentials.ts', 'keys.md', 'src/key.ts', 'auth.ts'])
    assert.ok(!keepsKeys(path), path);
});

test('no commits yet, other repositories inside, a merge and no repository at all', async (t) => {
  const { root, cwd, take } = folder(t);
  const empty = join(root, 'empty');
  mkdirSync(empty);
  assert.equal(await takeCheckpoint(empty, thread, join(root, 'tmp'), signal), undefined);
  git(empty, 'init', '-q');
  writeFileSync(join(empty, 'first.txt'), 'first\n');
  const first = (await takeCheckpoint(empty, thread, join(root, 'tmp'), signal))!;
  assert.deepEqual(files(empty, first), ['first.txt']);
  assert.equal(git(empty, 'log', '-1', '--format=%P', first), '');
  assert.equal(existsSync(join(empty, '.git/index')), false);
  // A folder inside a repository would carry files from outside the project.
  mkdirSync(join(cwd, 'inner'));
  assert.equal(await takeCheckpoint(join(cwd, 'inner'), thread, join(root, 'tmp'), signal), undefined);

  repository(join(cwd, 'nested'));
  mkdirSync(join(cwd, 'started'));
  git(join(cwd, 'started'), 'init', '-q');
  assert.deepEqual(files(cwd, (await take())!), ['.gitignore', 'gone.txt', 'kept.txt']);

  git(cwd, 'checkout', '-q', '-b', 'other');
  writeFileSync(join(cwd, 'kept.txt'), 'other\n');
  git(cwd, 'commit', '-q', '-am', 'Other');
  git(cwd, 'checkout', '-q', 'main');
  writeFileSync(join(cwd, 'kept.txt'), 'main\n');
  git(cwd, 'commit', '-q', '-am', 'Main');
  assert.throws(() => git(cwd, 'merge', '-q', 'other'));
  const before = state(cwd);
  const merge = (await take())!;
  assert.deepEqual(state(cwd), before);
  assert.match(git(cwd, 'show', merge + ':kept.txt'), /<<<<<<<[^]*main[^]*=======[^]*other/);
  assert.ok(existsSync(join(cwd, '.git/MERGE_HEAD')));
});

test('a bundle leaves out known commits and lands under one ref', async (t) => {
  const { root, cwd, take } = folder(t);
  const commit = (await take())!;
  const ref = checkpointRef(thread);
  const to = copyRef(host, thread);
  const full = join(root, 'full.bundle');
  await exportBundle(cwd, ref, commit, ['f'.repeat(40)], full, signal);
  const bare = join(root, 'bare.git');
  await bareRepository(bare, 'sha1', signal);
  assert.equal(await importBundle(bare, full, ref, to, signal), commit);
  assert.equal(git(bare, 'for-each-ref', '--format=%(refname)'), to);

  writeFileSync(join(cwd, 'kept.txt'), 'second\n');
  const next = (await take())!;
  const thin = join(root, 'thin.bundle');
  const have = await knownCommits(bare, ['refs/hive'], signal);
  assert.deepEqual(have, [commit]);
  await exportBundle(cwd, ref, next, have, thin, signal);
  assert.ok(statSync(thin).size < statSync(full).size);
  assert.equal(await importBundle(bare, thin, ref, to, signal), next);
  assert.equal(git(bare, 'show', to + ':kept.txt'), 'second');

  // Missing history, another ref and a damaged file all leave the repository as it was.
  const other = join(root, 'other.git');
  await bareRepository(other, 'sha1', signal);
  await assert.rejects(importBundle(other, thin, ref, to, signal));
  await assert.rejects(importBundle(bare, full, checkpointRef(host), to, signal));
  git(cwd, 'bundle', 'create', '-q', join(root, 'two.bundle'), ref, 'main');
  await assert.rejects(importBundle(bare, join(root, 'two.bundle'), ref, to, signal));
  const damaged = readFileSync(full);
  damaged.fill(7, damaged.length - 60);
  writeFileSync(join(root, 'damaged.bundle'), damaged);
  await assert.rejects(importBundle(other, join(root, 'damaged.bundle'), ref, to, signal));
  assert.equal(git(other, 'for-each-ref'), '');
  assert.equal(git(bare, 'rev-parse', to), next);
});

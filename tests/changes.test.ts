import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { changes } from '../apps/server/src/changes.ts';
test('review tracked and new files without following symlinks or broad pathspecs', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-git-'));
  ctx.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd });
  git('init', '-q');
  writeFileSync(join(cwd, '[draft].md'), 'old');
  git('add', '.');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '-qm',
    'base',
  );
  const nested = join(cwd, 'nested');
  mkdirSync(nested);
  await assert.rejects(changes(nested), /repository root/);
  writeFileSync(join(cwd, '[draft].md'), 'new');
  writeFileSync(join(cwd, 'new.txt'), 'added');
  writeFileSync(join(cwd, '.env.test'), 'ignored');
  let link = true;
  try {
    symlinkSync('new.txt', join(cwd, 'link'));
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    link = false;
  }
  assert.deepEqual((await changes(cwd)).paths, ['[draft].md', ...(link ? ['link'] : []), 'new.txt']);
  const stats = await changes(cwd, undefined, undefined, true);
  assert.equal(stats.added, 1);
  assert.equal(stats.deleted, 1);
  assert.match((await changes(cwd, '[draft].md')).patch!, /\+new/);
  assert.equal((await changes(cwd, 'new.txt')).patch, '+added');
  for (const path of ['link', '../new.txt', '*', '.env.test']) await assert.rejects(changes(cwd, path));
});

test('local delivery distinguishes competing commits and inclusion without fetching', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-delivery-'));
  ctx.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd },
    )
      .toString()
      .trim();
  git('init', '-q', '-b', 'main');
  const commit = (text: string) => {
    writeFileSync(join(cwd, 'sample.txt'), text);
    git('add', 'sample.txt');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  const base = commit('base');
  const newer = commit('newer');
  git('update-ref', 'refs/remotes/origin/main', newer);
  git('switch', '-qc', 'task', base);
  const head = commit('task');
  const read = async () => (await changes(cwd, undefined, base, true)).delivery;
  const info = await read();
  assert.equal(info?.commits, 1);
  assert.equal(info?.dirty, false);
  assert.deepEqual(info?.comparison, { target: 'origin/main', ahead: 1, behind: 1, overlap: 1 });
  git('update-ref', 'refs/remotes/origin/main', head);
  writeFileSync(join(cwd, 'sample.txt'), 'local edit');
  const included = await read();
  assert.equal(included?.dirty, true);
  assert.equal(included?.comparison?.ahead, 0);
});

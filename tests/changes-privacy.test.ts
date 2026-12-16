import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { changes } from '../apps/server/src/changes.ts';

// The desktop and paired Watch/Control routes share this exact response.
function project(ctx: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-filtered-diff-'));
  ctx.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 2 }));
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '--literal-pathspecs',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.hooksPath=/dev/null',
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
        windowsHide: true,
        timeout: 5000,
        encoding: 'utf8',
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_TERMINAL_PROMPT: '0',
        },
      },
    );
  git('init', '-q');
  const write = (path: string, text = randomUUID() as string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const commit = () => {
    git('add', '--force', '--all', '--', '.');
    git('commit', '-qm', 'Synthetic preview fixture');
    return git('rev-parse', 'HEAD').trim();
  };
  return { cwd, git, write, commit };
}

test('shared changes omit private files, directories, backups and token-shaped paths', async (ctx) => {
  const { cwd, write, commit } = project(ctx);
  const tracked = [
    'src/.NPMRC',
    'src/.aws/settings',
    '.docker/config.json',
    'src/.kube/config',
    'src/.gnupg/file',
    'src/id_ed25519',
    'src/id_ecdsa_sk',
    'src/id_dsa',
    'src/.env.dev',
    'src/credentials_backup',
    'src/signer.PFX',
    'src/client.key.old',
    'src/local.sqlite-wal',
  ];
  for (const name of tracked) write(name);
  write('src/report.md', 'before');
  commit();
  const loose = ['.git-credentials', '.netrc', '_netrc', '.pypirc', 'auth.json', 'id_ecdsa', '.npmrc.bak'];
  const tokenPath = ['gh', 'p_'].join('') + randomUUID().replaceAll('-', '') + '.txt';
  for (const name of [...tracked, ...loose, tokenPath]) write(name);
  write('src/report.md', 'after');
  write('public key notes.md', 'readable');
  const list = await changes(cwd);
  assert.deepEqual(list.paths, ['src/report.md', 'public key notes.md']);
  for (const name of ['src/.aws/settings', '.git-credentials', tokenPath])
    await assert.rejects(changes(cwd, name), /Unavailable path/);
  const result = await changes(cwd, 'src/report.md');
  assert.deepEqual(result.paths, list.paths);
  assert.match(result.patch!, /\+after/);
});

test('both sides of a sensitive rename stay hidden even against an earlier workspace base', async (ctx) => {
  const { cwd, write, git, commit } = project(ctx);
  write('.npmrc');
  write('before.txt');
  write('start.md', 'public revision');
  const base = commit();
  git('mv', '.npmrc', 'after.txt');
  git('mv', 'before.txt', '.pypirc');
  git('mv', 'start.md', 'finish.md');
  commit();
  assert.deepEqual((await changes(cwd, undefined, base)).paths.sort(), ['finish.md', 'start.md']);
  for (const name of ['after.txt', 'before.txt'])
    await assert.rejects(changes(cwd, name, base), /Unavailable path/);
  assert.match((await changes(cwd, 'finish.md', base)).patch!, /\+public revision/);
  assert.match((await changes(cwd, 'start.md', base)).patch!, /-public revision/);
});

test('an unstaged move of private content cannot be read as a new file', async (ctx) => {
  const { cwd, write, commit } = project(ctx);
  const marker = randomUUID();
  write('.netrc', marker + '\n');
  commit();
  renameSync(join(cwd, '.netrc'), join(cwd, 'notes.txt'));
  write('draft.txt', 'ordinary draft');
  await assert.rejects(changes(cwd, 'notes.txt'), /Unavailable path/);
  write('notes.txt', marker + '\r\n');
  await assert.rejects(changes(cwd, 'notes.txt'), /Unavailable path/);
  assert.equal((await changes(cwd, 'draft.txt')).patch, '+ordinary draft');
});

test('a tracked file cannot expose a hard link or a moved private file', async (ctx) => {
  const { cwd, write, commit } = project(ctx);
  const text = randomUUID();
  write('.env.local', text);
  write('public.txt', 'previous version');
  write('deleted.txt', 'obsolete');
  write('large.txt', 'unrelated');
  write('.env.private', text.repeat(3500));
  commit();
  const source = join(cwd, '.env.local');
  const destination = join(cwd, 'public.txt');
  rmSync(join(cwd, 'deleted.txt'));
  rmSync(join(cwd, '.env.private'));
  write('large.txt', text.repeat(3500));
  await assert.rejects(changes(cwd, 'large.txt'), /Unavailable path/);
  rmSync(destination);
  linkSync(source, destination);
  linkSync(source, join(cwd, 'alias.txt'));
  for (const file of ['alias.txt', 'public.txt']) {
    await assert.rejects(changes(cwd, file), /Unavailable path/);
  }
  rmSync(join(cwd, 'alias.txt'));
  rmSync(source);
  await assert.rejects(changes(cwd, 'public.txt'), /Unavailable path/);
  assert.match((await changes(cwd, 'deleted.txt')).patch!, /-obsolete/);
});

test('key previews are withheld even when the diff only touches the middle of a block', async (ctx) => {
  const { cwd, write, commit } = project(ctx);
  const delimiter = (side: string) => '-----' + side + ' OPENSSH PRIVATE KEY' + '-----';
  const lines = [delimiter('BEGIN'), ...Array.from({ length: 24 }, () => randomUUID()), delimiter('END')];
  write('tracked.txt', lines.join('\n'));
  write('old.txt', lines.join('\n'));
  commit();
  lines[12] = randomUUID();
  write('tracked.txt', lines.join('\n'));
  write('old.txt', 'ordinary replacement');
  write('loose.txt', lines.join('\n'));
  write('fragment.txt', lines.slice(-2).join('\n'));
  for (const name of ['tracked.txt', 'old.txt', 'loose.txt', 'fragment.txt'])
    await assert.rejects(changes(cwd, name), /Unavailable path/);
});

test('a deleted file path cannot preview its replacement directory or any child patch', async (ctx) => {
  const { cwd, write, commit, git } = project(ctx);
  write('report', 'public revision');
  commit();
  rmSync(join(cwd, 'report'));
  write('report/.env.local');
  write('report/public.md', 'safe sibling');
  git('add', '-f', '-A', '--', '.');
  assert.ok(!(await changes(cwd)).paths.includes('report/.env.local'));
  await assert.rejects(changes(cwd, 'report'), /Unavailable path/);
  assert.match((await changes(cwd, 'report/public.md')).patch!, /\+safe sibling/);
});

test('a normal diff masks credentials in indented values and database connection strings', async (ctx) => {
  const { cwd, write, commit } = project(ctx);
  const marker = randomUUID();
  write('options.yml', 'password:\n  ' + marker + '\n');
  commit();
  const replacement = randomUUID();
  write('options.yml', 'password:\n  ' + replacement + '\n');
  write(
    'setup.txt',
    'url=postgres://demo:' + marker + '@example.invalid/demo\nAWS_SECRET_ACCESS_KEY=' + marker,
  );
  for (const path of ['options.yml', 'setup.txt']) {
    const patch = (await changes(cwd, path)).patch!;
    assert.ok(!patch.includes(marker) && !patch.includes(replacement));
    assert.match(patch, /\[redacted\]/);
  }
});

test('a project without commits can preview safe lines around quoted assignments', async (ctx) => {
  const { cwd, git, write } = project(ctx);
  const marker = randomUUID();
  write('review.json', JSON.stringify({ label: 'public', password: marker, count: 2 }));
  write('id_ed25519');
  git('add', '--force', '--', 'review.json', 'id_ed25519');
  const preview = await changes(cwd, 'review.json');
  assert.deepEqual(preview.paths, ['review.json']);
  assert.ok(!JSON.stringify(preview).includes(marker));
  assert.match(preview.patch!, /public.*\[redacted\].*"count":2/);
});

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditSource } from '../scripts/release-source.ts';

const script = fileURLToPath(new URL('../scripts/release-source.ts', import.meta.url));
const author = 'SyntheticWriter481';
const message = 'private-commit-marker';
const filename = 'private-filename-marker.txt';
const snippet = 'private-content-marker';
// The fixture has credential-shaped text only after this test constructs it.
const token = ['gh', 'p_', 'aB13cz', '7dhK2p', 'NC41ts', '85Zxp3', 'kmY021', 'vw9Dsf'].join('');
const host = ['private-machine', 'mocktail1234', 'ts', 'net'].join('.');
const keyMaterial = Buffer.from('entirely synthetic material for the source audit').toString('base64');
const refreshValue = 'fixtureOnlyRefreshValue'.repeat(2);
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
type Scope = 'head' | 'index' | 'history';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-audit-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const cwd = join(root, 'repo');
  mkdirSync(cwd);
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: root,
    USERPROFILE: root,
    TMP: root,
    TEMP: root,
    TMPDIR: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.autocrlf',
    GIT_CONFIG_VALUE_0: 'false',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: author,
    GIT_AUTHOR_EMAIL: author + '@example.invalid',
    GIT_COMMITTER_NAME: author,
    GIT_COMMITTER_EMAIL: author + '@example.invalid',
  };
  function git(...args: string[]) {
    return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe', timeout: 10000 }).trim();
  }
  git('init', '--quiet', '--template=', '--initial-branch=main');
  function stage(files: Record<string, string | Buffer>) {
    for (const [name, data] of Object.entries(files)) writeFileSync(join(cwd, name), data);
    git('add', '--', ...Object.keys(files));
  }
  function audit(scope: Scope, dir = cwd) {
    // The synchronous library call spawns its own Git commands.
    const saved = process.env;
    try {
      process.env = env;
      return auditSource(dir, scope);
    } finally {
      process.env = saved;
    }
  }
  function cli(scope: Scope, status: 0 | 1 | 2, dir = cwd) {
    const child = spawnSync(process.execPath, [script, '--' + scope], {
      cwd: dir,
      env,
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
    });
    assert.equal(child.status, status);
    const output = (child.stdout + child.stderr).toLowerCase();
    const markers = [
      basename(root),
      author,
      message,
      filename,
      snippet,
      token,
      host,
      keyMaterial,
      refreshValue,
    ];
    for (const marker of markers) {
      assert.ok(!output.includes(marker.toLowerCase()), 'The scanner printed private fixture data');
    }
    if (status !== 2) {
      const report = JSON.parse(child.stdout);
      assert.equal(report.scope, scope);
      assert.equal(report.blocked, status === 1);
      assert.ok(Array.isArray(report.findings));
    }
  }
  return { root, cwd, git, stage, audit, cli };
}

function flagged(report: ReturnType<typeof auditSource>, oid: string) {
  assert.ok(report.blocked);
  assert.ok(
    report.findings.some(
      ({ kind, object }) => kind && /^[a-f0-9]{4,64}$/.test(object) && oid.startsWith(object),
    ),
    'Expected a finding for a committed object',
  );
}

test('HEAD inventories unique checked-in images and ignores staged and untracked private data', (t) => {
  const { root, cwd, git, stage, audit, cli } = fixture(t);
  // The shallow clone below must actually omit an ancestor.
  git('commit', '--allow-empty', '-qm', 'fixture root');
  stage({
    [filename]: snippet,
    'copy.txt': snippet,
    'icon.svg': '<?xml version="1.0"?>\n<!-- fixture icon -->\n<svg xmlns="http://www.w3.org/2000/svg"/>',
    'dot.webp': webp,
    'dot.png': png,
  });
  git('commit', '-qm', message);
  stage({ [filename]: token });
  writeFileSync(join(cwd, '.env'), host);
  const report = audit('head');
  assert.equal(report.blocked, false);
  assert.equal(report.commits, 1);
  assert.equal(report.blobs, 4);
  assert.equal(report.images, 3);
  assert.ok(report.identities > 0);
  cli('head', 0);

  const shallow = join(root, 'shallow');
  git('clone', '--quiet', '--no-local', '--depth=1', '.', shallow);
  assert.throws(() => audit('history', shallow));
  cli('history', 2, shallow);
});

test('index checks staged bytes before commit and ignores untracked and unstaged changes', (t) => {
  const { cwd, git, stage, audit, cli } = fixture(t);
  const subdir = join(cwd, 'project');
  mkdirSync(subdir);
  stage({ [filename]: snippet, 'project/public.txt': 'ordinary text' });
  git('commit', '-qm', message);
  writeFileSync(join(cwd, filename), token);
  writeFileSync(join(cwd, '.env'), host);
  assert.equal(audit('index').blocked, false);
  cli('index', 0);

  git('add', '--', filename);
  writeFileSync(join(cwd, filename), snippet);
  assert.equal(audit('head').blocked, false);
  // A scan started below the repository root must include its siblings too.
  const report = audit('index', subdir);
  assert.equal(report.blobs, 2);
  flagged(report, git('rev-parse', ':' + filename));
  cli('index', 1, subdir);

  // Stage the clean version again. Only the nested private directory should block.
  const nested = 'project/.hive/notes.txt';
  mkdirSync(join(subdir, '.hive'));
  stage({ [filename]: snippet, [nested]: 'ordinary notes' });
  flagged(audit('index'), git('rev-parse', ':' + nested));
});

test('escaped keys, refresh tokens, LFS pointers and credentials appended to images each block release', (t) => {
  const { git, stage, audit, cli } = fixture(t);
  const pem = ['-----BEGIN ' + 'PRIVATE KEY-----', keyMaterial, '-----END ' + 'PRIVATE KEY-----'].join('\n');
  const pointer = [
    'version https://' + 'git-lfs.github.com/spec/v1',
    'oid sha256:' + 'ab'.repeat(32),
    'size 4096',
  ];
  const suffix = Buffer.from('\n' + token + '\n');
  stage({
    'example.json': JSON.stringify({ sample: pem }),
    'settings.txt': 'refresh_' + 'token = "' + refreshValue + '"',
    'asset.dat': pointer.join('\n') + '\n',
    'extra.png': Buffer.concat([png, suffix]),
    'extra.webp': Buffer.concat([webp, suffix]),
  });
  git('commit', '-qm', message);
  const report = audit('head');
  for (const line of git('ls-tree', 'HEAD').split('\n')) flagged(report, line.split(/\s+/)[2]);
  cli('head', 1);
});

test('a sensitive annotated tag alone blocks the history of an otherwise clean repository', (t) => {
  const { git, stage, audit, cli } = fixture(t);
  stage({ [filename]: snippet });
  git('commit', '-qm', message);
  assert.equal(audit('history').blocked, false);
  git('tag', '-a', 'annotated-fixture', '-m', message + ' ' + token);
  assert.equal(audit('head').blocked, false);
  flagged(audit('history'), git('rev-parse', 'refs/tags/annotated-fixture'));
  cli('history', 1);
});

test('each sensitive path, private text, recording, large file, binary and symlink blocks release', (t) => {
  const { git, stage, audit, cli } = fixture(t);
  stage({
    '.env': 'settings',
    'credentials.json': '{}',
    'project.sqlite': 'database',
    'backup.hive': 'archive',
    'private.key': 'key material',
    [filename]: snippet + ' ' + token,
    'notes.md': 'https://' + host + '/path',
    'audio.wav': 'recording',
    'video.mp4': 'movie',
    'large.txt': 'x'.repeat(2 * 1024 ** 2 + 1),
    'unknown.bin': Buffer.from([0, 255, 1, 2]),
    shortcut: 'plain-target',
  });
  // Store the link in the index so Windows needs no symlink privileges.
  git('update-index', '--cacheinfo', '120000,' + git('rev-parse', ':shortcut') + ',shortcut');
  git('commit', '-qm', message);
  const report = audit('head');
  for (const line of git('ls-tree', 'HEAD').split('\n')) flagged(report, line.split(/\s+/)[2]);
  cli('head', 1);
});

test('history includes deleted files and commit messages reachable only from another branch or tag', (t) => {
  const { git, stage, audit, cli } = fixture(t);
  stage({ 'public.txt': 'ordinary', 'past.sqlite': snippet });
  git('commit', '-qm', message);
  const deleted = git('rev-parse', 'HEAD:past.sqlite');
  git('rm', '-q', 'past.sqlite');
  git('commit', '-qm', 'remove fixture');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const branch = git('commit-tree', tree, '-p', 'HEAD', '-m', message + ' ' + token);
  const tagged = git('commit-tree', tree, '-p', 'HEAD', '-m', message + ' ' + host);
  git('branch', 'old-work', branch);
  git('tag', 'old-snapshot', tagged);

  assert.equal(audit('head').blocked, false);
  const history = audit('history');
  assert.equal(history.commits, 4);
  assert.equal(history.blobs, 2);
  for (const oid of [deleted, branch, tagged]) flagged(history, oid);
  cli('history', 1);
});

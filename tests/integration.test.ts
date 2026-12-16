import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { integrationService } from '../apps/server/src/integration-service.ts';
import { createIntegration, previewIntegration } from '../packages/worker/src/integration.ts';

function git(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return execFileSync(
    'git',
    [
      '--no-optional-locks',
      '-c',
      'user.name=Hive fixture',
      '-c',
      'user.email=hive@example.invalid',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.hooksPath=/dev/null',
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
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-integration-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const project = join(root, 'shared project');
  mkdirSync(project);
  git(project, 'init', '-q', '-b', 'main');
  for (const name of ['shared.txt', 'feature.txt', 'notes.txt']) {
    writeFileSync(join(project, name), 'initial\n');
  }
  git(project, 'add', '.');
  git(project, 'commit', '-qm', 'baseline');
  const base = git(project, 'rev-parse', 'HEAD');
  function worker() {
    const id = randomUUID();
    const path = join(root, id);
    git(project, 'worktree', 'add', '-q', '--detach', path, base);
    return { id, path, base };
  }
  const branch = 'hive/review-' + randomUUID();
  const reviewRef = 'refs/heads/' + branch;
  const noBranch = () => assert.equal(git(project, 'for-each-ref', reviewRef), '');
  return { project, worker, branch, reviewRef, noBranch };
}

// Capture raw index bytes so an accidental staging operation cannot hide behind a clean diff.
function snapshot(cwd: string) {
  const dir = git(cwd, 'rev-parse', '--absolute-git-dir');
  return {
    head: readFileSync(join(dir, 'HEAD'), 'utf8'),
    commit: git(cwd, 'rev-parse', 'HEAD'),
    index: readFileSync(join(dir, 'index')),
    files: readdirSync(cwd)
      .filter((name) => name !== '.git')
      .sort()
      .map((name) => [name, readFileSync(join(cwd, name), 'utf8')]),
  };
}

test('review branch combines disjoint workers on current HEAD without touching checkouts or hooks', async (t) => {
  const { project, worker, branch, reviewRef, noBranch } = fixture(t);
  const a = worker();
  const b = worker();
  writeFileSync(join(a.path, 'feature.txt'), 'committed feature\n');
  git(a.path, 'commit', '-qam', 'worker feature');
  writeFileSync(join(a.path, 'new file.txt'), 'new loose file\n');
  writeFileSync(join(b.path, 'notes.txt'), 'intermediate\n');
  git(b.path, 'add', 'notes.txt');
  writeFileSync(join(b.path, 'notes.txt'), 'final notes\n');
  writeFileSync(join(project, 'shared.txt'), 'later unrelated change\n');
  git(project, 'commit', '-qam', 'advance shared branch');

  // An enabled reference-transaction hook would prevent publication of the new ref.
  const hooks = join(project, '.git', 'hooks');
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, 'reference-transaction'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  git(project, 'config', 'core.hooksPath', hooks);
  const dirs = [project, a.path, b.path];
  const before = dirs.map(snapshot);
  const preview = await previewIntegration(project, [a, b]);
  assert.equal(preview.blocker, undefined);
  assert.deepEqual(preview.conflicts, []);
  assert.equal(preview.target, before[0].commit);
  assert.deepEqual(
    preview.sources.map(({ id, base, head }) => ({ id, base, head })),
    [a, b].map(({ id, base }, i) => ({ id, base, head: before[i + 1].commit })),
  );
  assert.deepEqual([...preview.sources[0].paths].sort(), ['feature.txt', 'new file.txt']);
  assert.deepEqual(preview.sources[1].paths, ['notes.txt']);
  for (const text of ['committed feature', 'new loose file', 'final notes']) {
    assert.ok(preview.diff.includes('+' + text));
  }
  assert.doesNotMatch(preview.diff, /intermediate|later unrelated change/);
  noBranch();
  assert.deepEqual(dirs.map(snapshot), before);

  const result = await createIntegration(project, [a, b], preview, branch);
  assert.equal(result.branch, branch);
  assert.equal(git(project, 'rev-parse', reviewRef), result.commit);
  assert.equal(git(project, 'merge-base', reviewRef, preview.target), preview.target);
  assert.equal(git(project, 'show', reviewRef + ':shared.txt'), 'later unrelated change');
  assert.equal(git(project, 'show', reviewRef + ':feature.txt'), 'committed feature');
  assert.equal(git(project, 'show', reviewRef + ':new file.txt'), 'new loose file');
  assert.equal(git(project, 'show', reviewRef + ':notes.txt'), 'final notes');
  assert.deepEqual(dirs.map(snapshot), before);
});

for (const rival of ['another worker', 'new shared commit']) {
  test('an overlap with ' + rival + ' reports the path and blocks branch creation', async (t) => {
    const { project, worker, branch, noBranch } = fixture(t);
    const sources = [worker()];
    if (rival === 'another worker') sources.push(worker());
    const other = sources[1]?.path ?? project;
    writeFileSync(join(sources[0].path, 'shared.txt'), 'first\n');
    writeFileSync(join(other, 'shared.txt'), 'second\n');
    if (other === project) git(project, 'commit', '-qam', 'conflicting edit');
    const before = snapshot(project);
    const preview = await previewIntegration(project, sources);
    assert.deepEqual(preview.conflicts, ['shared.txt']);
    await assert.rejects(createIntegration(project, sources, preview, branch));
    noBranch();
    assert.deepEqual(snapshot(project), before);
    assert.equal(readFileSync(join(other, 'shared.txt'), 'utf8'), 'second\n');
    assert.equal(readFileSync(join(sources[0].path, 'shared.txt'), 'utf8'), 'first\n');
  });
}

test('untracked content, dirty shared files and any new shared HEAD invalidate review', async (t) => {
  const { project, worker, branch, noBranch } = fixture(t);
  const source = worker();
  const loose = join(source.path, 'loose.txt');
  writeFileSync(loose, 'reviewed\n');
  const preview = await previewIntegration(project, [source]);
  assert.equal(preview.blocker, undefined);
  assert.deepEqual(preview.conflicts, []);
  const create = () => createIntegration(project, [source], preview, branch);
  writeFileSync(loose, 'modified\n');
  await assert.rejects(create());
  noBranch();

  writeFileSync(loose, 'reviewed\n');
  writeFileSync(join(project, 'shared.txt'), 'local work\n');
  await assert.rejects(create());
  noBranch();
  assert.equal(readFileSync(join(project, 'shared.txt'), 'utf8'), 'local work\n');

  git(project, 'commit', '-qam', 'unrelated change after review');
  await assert.rejects(create());
  noBranch();
});

test('an existing branch is never replaced even when its name matches the review pattern', async (t) => {
  const { project, worker, branch, reviewRef } = fixture(t);
  const source = worker();
  writeFileSync(join(source.path, 'feature.txt'), 'ready\n');
  const preview = await previewIntegration(project, [source]);
  assert.equal(preview.blocker, undefined);
  assert.deepEqual(preview.conflicts, []);
  git(project, 'branch', branch, source.base);
  await assert.rejects(createIntegration(project, [source], preview, branch));
  assert.equal(git(project, 'rev-parse', reviewRef), source.base);
});

test('integration approval belongs to one session and revision and a replay returns the original branch', async (t) => {
  const { project, worker } = fixture(t);
  const source = worker();
  const file = join(source.path, 'notes.txt');
  let updated = 1,
    now = 0;
  const handle = integrationService(
    (id) => {
      if (id !== source.id) throw Error('Unknown workspace');
      return { ...source, updated };
    },
    () => now,
  );
  const request = { kind: 'preview', ids: [source.id] };
  const preview = async () => {
    const result = await handle(project, request, 'owner');
    assert.ok('token' in result && result.token);
    return { kind: 'create', token: result.token };
  };
  writeFileSync(file, 'notes\n');
  await assert.rejects(handle(project, { ...request, path: project }, 'owner'));
  await assert.rejects(handle(project, { kind: 'preview', ids: [source.id, source.id] }, 'owner'));
  const stale = await preview();
  updated++;
  await assert.rejects(handle(project, stale, 'owner'));
  const expired = await preview();
  now += 300001;
  await assert.rejects(handle(project, expired, 'owner'));
  const valid = await preview();
  await assert.rejects(handle(project, valid, 'other'));
  await assert.rejects(handle(project, { ...valid, branch: 'main' }, 'owner'));
  const created = await handle(project, valid, 'owner');
  assert.ok('branch' in created);
  assert.deepEqual(await handle(project, valid, 'owner'), created);
  assert.equal(git(project, 'branch', '--list', 'hive/review-*'), created.branch);
  writeFileSync(file, 'authorization: fixture-value\n');
  await assert.rejects(handle(project, request, 'owner'), /Unsafe patch/);
});

test('review orders selected worker checkouts by dependency and never adds an omitted input', async (t) => {
  const { project, worker } = fixture(t);
  const a = worker(),
    b = worker(),
    c = worker();
  const entries = [a, b, c].map((source, i) => {
    writeFileSync(join(source.path, 'part-' + i + '.md'), 'Change ' + i + '\n');
    return { ...source, updated: 1, workspaceInputs: [a, b, c].slice(0, i).map((s) => s.id) };
  });
  const handle = integrationService((id) => entries.find((s) => s.id === id)!, Date.now);
  const preview = await handle(project, { kind: 'preview', ids: [c.id, a.id] }, 'review');
  assert.ok('token' in preview && preview.token);
  assert.deepEqual(
    preview.sources.map((s) => s.id),
    [a.id, c.id],
  );
  const created = await handle(project, { kind: 'create', token: preview.token }, 'review');
  assert.ok('branch' in created);
  assert.deepEqual(git(project, 'diff', '--name-only', 'HEAD', created.branch).split('\n'), [
    'part-0.md',
    'part-2.md',
  ]);
  entries[0].workspaceInputs = [c.id];
  await assert.rejects(
    handle(project, { kind: 'preview', ids: [a.id, c.id] }, 'other'),
    /Invalid integration order/,
  );
});

test('a team review includes the last dependency, checks its bytes again and catches a late overlap', async (t) => {
  const { project, worker } = fixture(t);
  const before = snapshot(project);
  const sources = Array.from({ length: 4 }, worker);
  const entries = sources.map((source, i) => {
    writeFileSync(join(source.path, 'part-' + i + '.txt'), 'worker ' + i + '\n');
    return { ...source, updated: 1, workspaceInputs: sources.slice(0, i).map((s) => s.id) };
  });
  const handle = integrationService((id) => entries.find((s) => s.id === id)!, Date.now);
  const ids = sources.map((source) => source.id);
  const request = { kind: 'preview', ids: [...ids].reverse() };
  const preview = await handle(project, request, 'owner');
  assert.ok('token' in preview && preview.token);
  assert.deepEqual(
    preview.sources.map((s) => s.id),
    ids,
  );
  const create = { kind: 'create', token: preview.token };
  // External edits don't bump the engine's revision. Git still has to catch them.
  const last = sources[3].path;
  writeFileSync(join(last, 'part-3.txt'), 'external edit\n');
  await assert.rejects(handle(project, create, 'owner'), /reviewed inputs changed/);
  assert.equal(git(project, 'branch', '--list', 'hive/review-*'), '');

  writeFileSync(join(last, 'part-3.txt'), 'worker 3\n');
  const result = await handle(project, create, 'owner');
  assert.ok('branch' in result);
  assert.deepEqual(
    git(project, 'diff', '--name-only', 'HEAD', result.branch).split('\n'),
    ids.map((_, i) => 'part-' + i + '.txt'),
  );
  assert.equal(git(project, 'show', result.branch + ':part-3.txt'), 'worker 3');

  writeFileSync(join(last, 'part-0.txt'), 'disagrees with first worker\n');
  const overlap = await handle(project, request, 'owner');
  assert.ok('conflicts' in overlap);
  assert.deepEqual(overlap.conflicts, ['part-0.txt']);
  assert.equal(overlap.token, undefined);
  await assert.rejects(handle(project, create, 'owner'), /Preview expired/);
  assert.deepEqual(snapshot(project), before);
});

test('the service and worker both limit a review to 32 distinct workspace IDs', async (t) => {
  const { project, worker } = fixture(t);
  const sample = worker();
  const sources = Array.from({ length: 33 }, () => ({ ...sample, id: randomUUID() }));
  const handle = integrationService(() => {
    throw Error('Lookup reached');
  }, Date.now);
  const request = (count: number) => ({
    kind: 'preview',
    ids: sources.slice(0, count).map((s) => s.id),
  });
  await assert.rejects(handle(project, request(33), 'owner'), { name: 'ZodError' });
  await assert.rejects(handle(project, request(32), 'owner'), /Lookup reached/);
  await assert.rejects(previewIntegration(project, sources), /32 distinct/);
  await assert.rejects(previewIntegration(project, [...sources.slice(0, 31), sources[0]]), /32 distinct/);
});

for (const limit of ['bytes', 'paths']) {
  test('a review over the total ' + limit + ' limit returns no partial diff or approval', async (t) => {
    const { project, worker } = fixture(t);
    const entries = Array.from({ length: 9 }, (_, i) => {
      const source = worker();
      if (limit === 'bytes') {
        // Each 240,000-byte patch fits alone. Counting JS code units would miss this overflow.
        writeFileSync(join(source.path, 'part-' + i + '.txt'), '界'.repeat(80_000) + '\n');
      } else {
        // 800 paths fit, the last workspace contributes one more.
        for (let j = 0; j < (i === 8 ? 1 : 100); j++)
          writeFileSync(join(source.path, 'part-' + i + '-' + j + '.txt'), 'ok\n');
      }
      return { ...source, updated: 1 };
    });
    const handle = integrationService((id) => entries.find((s) => s.id === id)!, Date.now);
    const result = await handle(project, { kind: 'preview', ids: entries.map((s) => s.id) }, 'owner');
    assert.ok('blocker' in result);
    assert.match(result.blocker ?? '', limit === 'bytes' ? /2 MiB/ : /800 changed paths/);
    assert.equal(result.token, undefined);
    assert.equal(result.diff, '');
    assert.deepEqual(result.sources, []);
    assert.equal(git(project, 'branch', '--list', 'hive/review-*'), '');
  });
}

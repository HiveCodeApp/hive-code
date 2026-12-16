import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { serve } from '../apps/server/src/server.ts';
import type { Snapshot, Thread } from '../packages/contracts/src/index.ts';
import { demo } from '../packages/core/src/demo.ts';
import type { Library, PackageReview } from '../packages/extensions/src/api.ts';
import { extensionExport, issueReport } from '../packages/extensions/src/api.ts';
import { bundledExtensions, optionalExtensions } from '../packages/extensions/src/bundled.ts';
import { arcadeGames } from '../packages/extensions/src/games.ts';
import { extensionBytes, parseManifest } from '../packages/extensions/src/manifest.ts';
import { openRegistry } from '../packages/extensions/src/registry.ts';
import { digestManifest, fingerprint, signManifest } from '../packages/extensions/src/verification.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const id = 'lab.memory';
const planner = 'hive.parallel';
const pulse = 'hive.pulse-pairs';
function pairs(version = '1.0.0', activity = false) {
  return parseManifest({
    api: 1,
    id,
    name: 'Memory',
    author: 'Lab',
    summary: 'Match shapes',
    version,
    kind: 'game',
    permissions: activity ? ['activity'] : [],
    game: { template: 'pairs', seed: 42, pairs: 6, palette: 'mint' },
  });
}

async function fixture(ctx: TestContext, damaged = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-extension-service-')));
  const cwd = join(root, 'project');
  const accountRoot = join(root, 'home');
  const file = join(accountRoot, 'extensions.sqlite');
  let app: Awaited<ReturnType<typeof serve>> | undefined;
  let cookie = '';
  ctx.after(async () => {
    try {
      await app?.close();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  mkdirSync(cwd, { mode: 0o700 });
  mkdirSync(accountRoot, { mode: 0o700 });
  if (damaged) writeFileSync(file, 'private-marker', { mode: 0o600 });

  async function restart() {
    await app?.close();
    app = undefined;
    app = await serve({
      accountRoot,
      cwd,
      db: ':memory:',
      port: 0,
      limit: 1,
      available: ['demo'],
      simulation: demo(0),
      sampleHost: () => syntheticSample(),
      sampleGpu: async () => [],
      discover: async () => ({
        os: 'Synthetic',
        arch: 'x64',
        cpu: 'Fixture',
        physicalCores: 4,
        logicalCores: 8,
        memoryBytes: 16 * 2 ** 30,
        gpus: [],
        graphicsStatus: 'none',
        battery: null,
        warnings: [],
      }),
    });
    cookie = 'hive=' + app.createSession();
  }
  await restart();

  async function request<T>(
    path: string,
    body?: unknown,
    status = 200,
    access: 'owner' | 'anonymous' | 'foreign' = 'owner',
  ): Promise<T> {
    const { origin } = app!;
    const result = await fetch(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin: access === 'foreign' ? 'https://outside.invalid' : origin,
        'content-type': 'application/json',
        ...(access === 'anonymous' ? {} : { cookie }),
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const raw = await result.text();
    assert.equal(result.status, status, path);
    if (status !== 200) {
      assert.ok(!raw.includes(root));
      assert.doesNotMatch(raw, /private-marker|SQLITE_/);
    }
    return JSON.parse(raw);
  }
  const state = () => request<Snapshot>('state');
  const library = (action?: unknown) => request<Library>('extensions', action);
  const inspect = (manifest: unknown) => request<PackageReview>('extensions/inspect', manifest);
  const command = (command: unknown) => request<string>('command', { key: randomUUID(), command });
  async function until(thread: string, status: Thread['status']) {
    const deadline = performance.now() + 8000;
    while (performance.now() < deadline) {
      const item = (await state()).threads.find((t) => t.id === thread);
      if (item?.status === status) return item;
      await wait(25);
    }
    assert.fail('Demo did not reach ' + status);
  }
  const drain = (value: boolean) => app!.setDraining(value);
  return { file, request, state, library, inspect, command, until, restart, drain };
}

test('only the owner can review and install the exact package, at the current revision', async (ctx) => {
  const host = await fixture(ctx);
  const key = generateKeyPairSync('ed25519').privateKey;
  const manifest = signManifest(pairs(), key);
  const sha256 = digestManifest(manifest);
  const install = { kind: 'install', revision: 0, manifest, sha256 };
  await host.request('extensions', undefined, 401, 'anonymous');
  await host.request('extensions/inspect', manifest, 401, 'anonymous');
  await host.request('extensions', install, 401, 'anonymous');
  await host.request('extensions', install, 403, 'foreign');
  const original = await host.library();
  assert.equal(original.revision, 0);
  const review = await host.inspect(manifest);
  assert.deepEqual(review, { manifest, sha256, fingerprint: fingerprint(manifest.proof!.publisher) });
  const edited = { ...manifest, name: 'Changed' };
  for (const invalid of [
    edited,
    { ...manifest, proof: { ...manifest.proof, signature: 'A'.repeat(86) } },
    { ...pairs(), id: 'hive.other' },
    { ...pairs(), game: { template: 'bundled', game: 'roll' } },
    { ...pairs(), command: 'private-marker' },
  ])
    await host.request('extensions/inspect', invalid, 400);
  await host.request('extensions/inspect', { payload: 'é'.repeat(extensionBytes) }, 413);
  for (const action of [
    { kind: 'install', manifest, revision: 0 },
    { ...install, sha256: '0'.repeat(64) },
    { ...install, manifest: edited, sha256: digestManifest(edited) },
    { ...install, grants: [] },
    { ...install, revision: 1 },
  ])
    await host.request('extensions', action, 409);
  host.drain(true);
  await host.request('extensions', install, 409);
  host.drain(false);
  assert.deepEqual(await host.library(), original);
  const saved = await host.library(install);
  assert.deepEqual(
    saved.entries.find((e) => e.manifest.id === id),
    {
      ...review,
      enabled: false,
      grants: [],
      bundled: false,
    },
  );
  assert.equal(saved.revision, 1);
  await host.request('extensions', { kind: 'enable', revision: 0, id, grants: [] }, 409);
  await host.restart();
  assert.deepEqual(await host.library(), saved);
});

test('sharing serves only the installed package and a minimal report to its owner', async (ctx) => {
  const host = await fixture(ctx);
  const key = generateKeyPairSync('ed25519').privateKey;
  const review = await host.inspect(signManifest(pairs(), key));
  const path = 'extensions/' + review.sha256 + '/';
  assert.ok(extensionExport.test('/api/' + path + 'package.json'));
  for (const invalid of [
    'package.JSON',
    'package.json?x',
    'report.json/other',
    'report.json.exe',
    'library.json',
  ])
    assert.ok(!extensionExport.test('/api/' + path + invalid));
  await host.request(path + 'package.json', undefined, 404);
  const library = await host.library({
    kind: 'install',
    revision: 0,
    manifest: review.manifest,
    sha256: review.sha256,
  });
  for (const file of ['package.json', 'report.json']) {
    await host.request(path + file, undefined, 401, 'anonymous');
    await host.request(path + file, undefined, 403, 'foreign');
    await host.request('extensions/' + library.entries[0].sha256 + '/' + file, undefined, 404);
  }
  assert.deepEqual(await host.request(path + 'package.json'), review.manifest);
  assert.deepEqual(await host.request(path + 'report.json'), issueReport(review));
  const update = await host.inspect(signManifest(pairs('2.0.0'), key));
  await host.library({ kind: 'update', revision: 1, manifest: update.manifest, sha256: update.sha256 });
  await host.request(path + 'package.json', undefined, 404);
  await host.request(path + 'report.json', undefined, 404);
  await host.library({ kind: 'uninstall', revision: 2, id });
  await host.request('extensions/' + update.sha256 + '/package.json', undefined, 404);
});

test('a permission increase stops the game, and disabling it leaves a live demo approval intact', async (ctx) => {
  const host = await fixture(ctx);
  const initial = await host.inspect(pairs());
  assert.deepEqual(initial, { manifest: pairs(), sha256: digestManifest(pairs()) });
  await host.library({ ...initial, kind: 'install', revision: 0 });
  const game = async () => (await host.state()).extensions!.games.find((item) => item.id === id);
  assert.equal(await game(), undefined);
  await host.request('extensions', { kind: 'enable', revision: 1, id, grants: ['activity'] }, 409);
  await host.library({ kind: 'enable', revision: 1, id, grants: [] });
  assert.equal((await game())?.activity, false);
  const upgrade = await host.inspect(pairs('1.0.1', true));
  const update = { ...upgrade, kind: 'update', revision: 2 };
  await host.request('extensions', { ...update, sha256: initial.sha256 }, 409);
  const changed = await host.library(update);
  assert.deepEqual(changed.entries.find((e) => e.manifest.id === id)?.previous, initial.manifest);
  assert.equal(await game(), undefined);
  const enable = { kind: 'enable', revision: 3, id, grants: ['activity'] };
  await host.library(enable);
  assert.equal((await game())?.activity, true);

  const thread = await host.command({
    kind: 'create',
    provider: 'demo',
    prompt: '/approval',
    isolated: false,
  });
  const before = await host.until(thread, 'approval');
  assert.ok(before.approval && before.active);
  const decision = { kind: 'decide', id: thread, approval: before.approval.id, accept: false };
  await host.request('extensions', { ...decision, revision: 4 }, 409);
  const disabled = await host.library({ kind: 'disable', revision: 4, id });
  await host.request('extensions', enable, 409);
  const after = await host.state();
  const pending = after.threads.find((item) => item.id === thread);
  assert.equal(pending?.status, 'approval');
  assert.deepEqual(pending?.approval, before.approval);
  assert.equal(pending?.active?.id, before.active.id);
  assert.equal(after.extensions?.revision, disabled.revision);
  assert.equal(await game(), undefined);
  const published = JSON.stringify(after.extensions);
  assert.ok(!published.includes(thread) && !published.includes(before.approval.id));
  await host.command(decision);
  await host.until(thread, 'idle');
  await host.restart();
  assert.deepEqual(await host.library(), disabled);
  assert.equal(await game(), undefined);
  const restored = await host.library({ kind: 'rollback', revision: disabled.revision, id });
  assert.deepEqual(restored.entries.find((e) => e.manifest.id === id)?.manifest, initial.manifest);
  assert.equal(await game(), undefined);
});

test('optional games and the limited hardware sample follow their own grants', async (ctx) => {
  const host = await fixture(ctx);
  const initial = (await host.state()).extensions!;
  assert.equal(initial.games.length, arcadeGames.length);
  assert.deepEqual(initial.games.find((game) => game.id === 'hive.rush-league')?.game, {
    template: 'bundled',
    game: 'league',
  });
  assert.deepEqual(initial.games.find((game) => game.id === 'hive.tokenwild')?.game, {
    template: 'bundled',
    game: 'tokenwild',
  });
  assert.deepEqual(initial.games.find((game) => game.id === 'hive.stratos')?.game, {
    template: 'bundled',
    game: 'stratos',
  });
  assert.deepEqual(initial.games.find((game) => game.id === 'hive.rooftop-rhythm')?.game, {
    template: 'bundled',
    game: 'rhythm',
  });
  assert.deepEqual(initial.games.find((game) => game.id === 'hive.floe-fox')?.game, {
    template: 'bundled',
    game: 'floe',
  });
  assert.deepEqual(initial.games.find((game) => game.id === 'hive.vault-tanks')?.game, {
    template: 'bundled',
    game: 'vault',
  });
  assert.ok(initial.games.every((game) => game.bundled && game.id !== pulse));
  assert.equal(initial.sample, undefined);
  await host.library({ kind: 'enable', id: pulse, revision: 0, grants: ['activity'] });
  const arcade = (await host.state()).extensions!;
  assert.equal(arcade.games.length, arcadeGames.length + 1);
  assert.equal(arcade.games.find((g) => g.id === pulse)?.activity, true);
  assert.equal(arcade.sample, undefined);
  await host.request('extensions', { kind: 'enable', id: planner, revision: 1, grants: ['activity'] }, 409);
  await host.library({ kind: 'enable', id: planner, revision: 1, grants: ['hardware'] });
  const enabled = (await host.state()).extensions!;
  assert.deepEqual(enabled.games, arcade.games);
  assert.ok(enabled.sample);
  assert.deepEqual(Object.keys(enabled.sample).sort(), [
    'active',
    'availableMiB',
    'blocked',
    'cores',
    'cpuPercent',
    'diskMiB',
    'memoryMiB',
  ]);
  assert.equal(enabled.sample.cores, 8);
  assert.equal(enabled.sample.availableMiB, 12 * 1024);
  await host.library({ kind: 'disable', id: planner, revision: 2 });
  assert.equal((await host.state()).extensions?.sample, undefined);
  await host.library({ kind: 'disable', id: pulse, revision: 3 });
  assert.deepEqual((await host.state()).extensions?.games, initial.games);
});

test('owner snapshots and library reads observe revocations from a second connection', async (ctx) => {
  const host = await fixture(ctx);
  const other = openRegistry(host.file, bundledExtensions, optionalExtensions);
  try {
    const enable = { kind: 'enable', id: planner, revision: 0, grants: ['hardware'] };
    await host.library(enable);
    assert.ok((await host.state()).extensions?.sample);
    const revoked = other.apply({ kind: 'disable', id: planner, revision: 1 });
    const state = (await host.state()).extensions!;
    assert.equal(state.revision, revoked.revision);
    assert.equal(state.sample, undefined);
    await host.request('extensions', { ...enable, revision: 1 }, 409);
    const changed = other.apply({ kind: 'enable', id: pulse, revision: 2, grants: ['activity'] });
    const library = await host.library();
    assert.equal(library.revision, changed.revision);
    assert.equal(library.entries.find((item) => item.manifest.id === planner)?.enabled, false);
    assert.ok((await host.state()).extensions?.games.some((game) => game.id === pulse));
  } finally {
    other.close();
  }
});

test('a damaged extension library stays offline and the demo service can still finish a task', async (ctx) => {
  const host = await fixture(ctx, true);
  await host.request('extensions', undefined, 503);
  await host.request('extensions', { kind: 'disable', revision: 0, id: planner }, 503);
  const state = await host.state();
  assert.equal(state.extensions, undefined);
  assert.deepEqual(state.available, ['demo']);
  const id = await host.command({ kind: 'create', provider: 'demo', prompt: 'Demo task', isolated: false });
  await host.until(id, 'idle');
  assert.equal(readFileSync(host.file, 'utf8'), 'private-marker');
});

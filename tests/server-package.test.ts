import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { parseManifest } from '../apps/desktop/src/server-manifest.ts';
import { serverPackage, tarHeader } from '../apps/desktop/src/server-package.ts';
import { appFolder, folder, linux } from './fake-server.ts';

async function bytes(stream: AsyncIterable<Buffer>) {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part);
  return Buffer.concat(parts);
}

test('the package holds the server files and the app’s own web client, and is always the same', async (ctx) => {
  const app = await appFolder(folder(ctx), 7);
  const pack = (await serverPackage(app))!;
  assert.deepEqual([pack.version, pack.build, pack.api], ['0.1.7', 7, 'api-7']);
  const parts: number[] = [];
  const archive = await bytes(pack.open((part) => parts.push(part)));
  assert.equal(parts.at(-1), 1);
  assert.ok(parts.every((part, i) => part > 0 && part <= 1 && part >= (parts[i - 1] ?? 0)));
  const tar = gunzipSync(archive);
  assert.ok(tar.equals(gunzipSync(await bytes(pack.open()))));
  assert.equal(tar.length % 512, 0);
  if (!linux) return;
  const out = folder(ctx);
  writeFileSync(join(out, 'server.tar.gz'), archive);
  mkdirSync(join(out, 'files'));
  const run = spawnSync('tar', ['-xzmf', '../server.tar.gz'], { cwd: join(out, 'files'), encoding: 'utf8' });
  assert.deepEqual([run.status, run.stderr], [0, '']);
  const read = (path: string) => readFileSync(join(out, 'files', path));
  const { files } = parseManifest(read('manifest.json'));
  for (const path of Object.keys(files))
    assert.ok(
      read(path).equals(readFileSync(join(app, path.startsWith('web/') ? path : 'server/' + path))),
      path,
    );
  assert.deepEqual(readdirSync(join(out, 'files')).sort(), [
    'hive.mjs',
    'manifest.json',
    'service.mjs',
    'web',
  ]);
});

test('a build without a server package has none, and a damaged one is never sent whole', async (ctx) => {
  const app = await appFolder(folder(ctx), 1);
  writeFileSync(join(app, 'web/index.html'), 'changed');
  await assert.rejects(bytes((await serverPackage(app))!.open()), /damaged/);
  rmSync(join(app, 'server'), { recursive: true });
  assert.equal(await serverPackage(app), undefined);
});

test('a manifest and an archive refuse names that could leave their folder', () => {
  const hash = '0'.repeat(64);
  const manifest = (path: string, changes = {}) =>
    Buffer.from(
      JSON.stringify({
        format: 1,
        api: 'a',
        build: 1,
        version: '0.1.0',
        files: { 'hive.mjs': hash, 'service.mjs': hash, 'web/index.html': hash, [path]: hash },
        ...changes,
      }),
    );
  parseManifest(manifest('web/assets/a-b_c.js'));
  for (const path of [
    '../x',
    '/x',
    'web/../x',
    'web//x',
    'a b',
    'a\\b',
    '.hidden',
    'web/',
    'manifest.json',
    'x'.repeat(101),
  ])
    assert.throws(() => parseManifest(manifest(path)), /Invalid/, path);
  for (const changes of [{ format: 2 }, { version: '../../x' }, { build: -1 }, { api: 'a b' }, { files: {} }])
    assert.throws(() => parseManifest(manifest('x', changes)), /Invalid/);
  for (const [name, size] of [
    ['', 1],
    ['a b', 1],
    ['x'.repeat(101), 1],
    ['x', -1],
    ['x', 8 ** 11],
  ] as const)
    assert.throws(() => tarHeader(name, size), /Unsupported/);
});

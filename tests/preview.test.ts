import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Patch } from '../apps/desktop/src/feed.ts';
import { manifestBytes, previewSigner, signer } from '../apps/desktop/src/manifest.ts';
import { latestPreview, newest, openPreview, PreviewError } from '../apps/desktop/src/preview.ts';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const manifest = {
  version: '0.3.0-preview.1200',
  build: 1200,
  electron: '45.7.0',
  patch: 'c'.repeat(64),
  bytes: 50,
};
const signed = JSON.stringify({
  ...manifest,
  signature: sign(null, manifestBytes(manifest), privateKey).toString('base64'),
});
const release = (assets: { id: number; name: string }[]) =>
  JSON.stringify({ tag_name: 'preview-1200', draft: false, prerelease: false, assets });
const files = [
  { id: 1, name: 'update.json' },
  { id: 2, name: 'Hive-patch-win32-x64-45.7.0.zip' },
  { id: 3, name: 'Hive-Setup.exe' },
];
const from =
  (list = release(files)) =>
  async (path: string) =>
    path === 'latest'
      ? list
      : path === '?per_page=30'
        ? '[' + list + ']'
        : path === 'assets/1'
          ? signed
          : assert.fail('Unexpected request ' + path);
const failing = (stderr: string) => async () => {
  throw Object.assign(Error('gh failed'), { stderr });
};

test('preview builds come from a signed, newer release in the private repository', async () => {
  assert.deepEqual(await latestPreview(1199, '45.7.0', from(), key), {
    version: manifest.version,
    build: 1200,
    bytes: 50,
    digest: manifest.patch,
    source: { preview: 2 },
  });
  assert.equal(await latestPreview(1200, '45.7.0', from(), key), null);
  const manual = await latestPreview(1199, '45.8.0', from(), key);
  assert.ok(manual && 'page' in manual && manual.page.includes('hive-code-private'));
  await assert.rejects(latestPreview(1199, '45.7.0', from()), /not signed/);
  await assert.rejects(latestPreview(1199, '45.7.0', from(release([])), key), /Unexpected release files/);
  assert.notEqual(previewSigner, signer);
});

test('missing or stale latest pointers and removed manifests recover through published previews', async () => {
  const current = JSON.parse(release(files));
  const stale = { ...current, tag_name: 'preview-1199' };
  const list = JSON.stringify([stale, { ...current, tag_name: 'preview-1201', draft: true }, current]);
  for (const mode of ['missing', 'stale', 'removed']) {
    const request = async (path: string) => {
      if (path === '?per_page=30') return list;
      if (path === 'assets/1') return signed;
      if (path === 'latest' && mode === 'stale') return JSON.stringify(stale);
      if (path === 'latest' && mode === 'removed') return release([{ id: 4, name: 'update.json' }]);
      return failing('HTTP 404')();
    };
    assert.deepEqual(
      await latestPreview(1199, '45.7.0', request, key),
      await latestPreview(1199, '45.7.0', from(), key),
    );
  }
  await assert.rejects(
    latestPreview(1199, '45.7.0', from(release(files).replace('1200', '1201')), key),
    /disagree/,
  );
});

test('missing access, assets or sign-in never report that Hive is current', async () => {
  for (const status of [403, 404]) {
    await assert.rejects(
      newest(Promise.resolve(null), latestPreview(1, '45.7.0', failing('HTTP ' + status), key)),
      /GitHub CLI access/,
    );
  }
  await assert.rejects(
    latestPreview(
      1,
      '45.7.0',
      async (path) => (path.startsWith('assets/') ? failing('HTTP 404')() : from()(path)),
      key,
    ),
    PreviewError,
  );
  await assert.rejects(
    latestPreview(1, '45.7.0', async (path) => (path === 'latest' ? failing('HTTP 404')() : '[]'), key),
    PreviewError,
  );
  for (const text of ['To get started, please run: gh auth login', 'gh: Bad credentials (HTTP 401)'])
    await assert.rejects(latestPreview(1, '45.7.0', failing(text), key), PreviewError);
  await assert.rejects(
    latestPreview(1, '45.7.0', failing('no route to host'), key),
    (error) => !(error instanceof PreviewError),
  );
});

test('the newest offer wins, and a broken feed only matters when nothing else is offered', async () => {
  const patch = (build: number): Patch => ({
    version: '0.3.0',
    build,
    digest: 'c'.repeat(64),
    bytes: 1,
    source: { preview: 1 },
  });
  const ok = (offer: Patch | { page: string } | null) => Promise.resolve(offer);
  const broken = () => Promise.reject(new PreviewError('Sign in'));
  assert.deepEqual(await newest(ok(patch(3)), ok(patch(5))), patch(5));
  assert.deepEqual(await newest(ok(patch(3)), broken()), patch(3));
  assert.deepEqual(await newest(ok({ page: 'x' }), ok(null)), { page: 'x' });
  assert.equal(await newest(ok(null), ok(null)), null);
  await assert.rejects(newest(ok(null), broken()), PreviewError);
});

test('a preview download fails if the GitHub CLI does, and stops when cancelled', async () => {
  const run = async (code: string, signal = new AbortController().signal) => {
    let text = '';
    for await (const data of openPreview(1, signal, { file: process.execPath, args: ['-e', code] }))
      text += data;
    return text;
  };
  assert.equal(await run("process.stdout.write('hive')"), 'hive');
  await assert.rejects(run("process.stdout.write('hi'); process.exitCode = 1"), /Download stopped/);
  await assert.rejects(run('setTimeout(() => {}, 60000)', AbortSignal.timeout(300)));
});

test('only a push to main in the private repository can reach its build machine', () => {
  const read = (name: string) =>
    readFileSync(new URL('../.github/workflows/' + name, import.meta.url), 'utf8');
  const preview = read('preview.yml');
  const triggers = preview.slice(preview.indexOf('\non:'), preview.indexOf('\npermissions:'));
  assert.deepEqual(triggers.match(/^ {2}\w+/gm), ['  push', '  workflow_dispatch']);
  assert.match(
    preview,
    /if: github\.repository == 'HiveCodeApp\/hive-code-private' && github\.ref == 'refs\/heads\/main'/,
  );
  for (const name of ['checks.yml', 'windows-checks.yml', 'release.yml'])
    assert.doesNotMatch(read(name), /self-hosted|hive-build/, name);
});

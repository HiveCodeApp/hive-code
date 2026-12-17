import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createNotices } from '../scripts/notices.ts';
import { noticeDivider, noticeTitle, parseNotices } from '../packages/contracts/src/notices.ts';

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-notices-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const modules = join(root, 'node_modules');
  mkdirSync(modules);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '2.0.0' }));
  function dep(
    name: string,
    license: string | null = 'Copyright for this library',
    folder = join(modules, name),
    version = '1.0.0',
  ) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({
        name,
        version,
        license: 'MIT',
        author: 'ignored@example.invalid',
        repository: 'private-address',
      }),
    );
    if (license !== null) writeFileSync(join(folder, 'LICENSE'), license);
    return folder;
  }
  return { root, modules, dep };
}

test('the app catalog covers resolved and scoped worker inputs, deduplicates modules and omits local metadata', (t) => {
  const { root, dep, modules } = setup(t);
  const worker = dep(
    '@fixture/runtime',
    'copyright\r\n',
    join(modules, '.pnpm', 'extracted', 'node_modules', '@fixture', 'runtime'),
  );
  writeFileSync(join(worker, 'NOTICE.txt'), 'additional attribution');
  dep('foo');
  dep('bar');
  const tracker = createNotices(root);
  tracker.track(join(root, 'app.ts'));
  tracker.track('\0' + join(worker, 'a.js') + '?commonjs-proxy');
  tracker.track(join(worker, 'b.js'));
  tracker.track('node_modules/foo/index.js');
  tracker.include('bar');
  tracker.include('foo');
  const { inventory, text } = tracker.emit();
  const bom = JSON.parse(inventory);
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.6');
  assert.equal(bom.metadata.component.version, '2.0.0');
  assert.equal(bom.components.length, 3);
  const first = bom.components[0];
  assert.equal(first.purl, 'pkg:npm/%40fixture/runtime@1.0.0');
  assert.equal(first['bom-ref'], first.purl);
  assert.deepEqual(first.licenses, [{ expression: 'MIT' }]);
  assert.ok(text.includes('@fixture/runtime@1.0.0 (MIT)\n\ncopyright\n\nadditional attribution'));
  assert.equal(
    first.properties[0].value,
    createHash('sha256').update('copyright\n\nadditional attribution').digest('hex'),
  );
  assert.equal(text.split('Copyright for this library').length, 2);
  assert.equal(parseNotices(text).length, 3);
  for (const marker of [root, 'ignored@example.invalid', 'private-address', 'node_modules'])
    assert.ok(!(text + inventory).includes(marker));
  assert.deepEqual(tracker.emit(), { inventory, text });
});

test('desktop merges the worker, web and native inventories without conflicting copies', (t) => {
  const { root, dep } = setup(t);
  const folder = dep('shared');
  dep('native', 'native license');
  const web = createNotices(root);
  web.include('shared');
  const input = web.emit();
  const desktop = createNotices(root);
  desktop.include('shared');
  desktop.include('native');
  const result = desktop.emit(input);
  assert.equal(JSON.parse(result.inventory).components.length, 2);
  assert.equal(result.text.split('shared@').length, 2);
  assert.ok(result.text.includes('native license'));
  assert.throws(() => desktop.emit({ ...input, text: 'empty' }), /disagree/);
  assert.throws(() => desktop.emit({ ...input, text: input.text.replace('Copyright', 'Other') }), /disagree/);
  writeFileSync(join(folder, 'LICENSE'), 'different license');
  const altered = createNotices(root);
  altered.include('shared');
  assert.throws(() => altered.emit(input), /Inconsistent/);
});

test('package collection refuses missing licenses, changed attribution, invalid metadata and external directories', (t) => {
  const { root, modules, dep } = setup(t);
  const notices = createNotices(root);
  dep('missing', null);
  dep('empty', ' ');
  dep('private', 'test', join(modules, 'private'), 'not a version');
  dep('repeated');
  const other = dep('repeated', 'unexpected', join(modules, 'nested', 'node_modules', 'repeated'));
  const foreign = dep('elsewhere', 'text', join(root, 'elsewhere'));
  assert.throws(() => notices.include('missing'), /Missing license/);
  assert.throws(() => notices.include('empty'), /UTF-8/);
  assert.throws(() => notices.include('private'), /metadata/);
  assert.throws(() => notices.include('../elsewhere'), /package name/);
  assert.throws(() => notices.include('elsewhere', foreign), /location/);
  notices.include('repeated');
  assert.throws(() => notices.include('repeated', other), /Conflicting/);
  assert.throws(() => notices.include('alias', join(modules, 'repeated')), /metadata/);
});

test('the embedded Aim Relay icons keep their reviewed notice through desktop packaging', (t) => {
  const { root, dep } = setup(t);
  const dir = join(root, 'third-party', 'lucide');
  mkdirSync(dir, { recursive: true });
  const source = readFileSync(new URL('../third-party/lucide/LICENSE', import.meta.url), 'utf8');
  const file = join(dir, 'LICENSE');
  writeFileSync(file, source);
  dep('lucide-react', 'Separate icon component license');
  const web = createNotices(root);
  web.include('lucide-react');
  web.includeAimRelayIcons();
  const desktop = createNotices(root).emit(web.emit());
  const notices = parseNotices(desktop.text);
  assert.equal(notices.length, 2);
  assert.deepEqual(
    notices.find((item) => item.name === 'lucide'),
    {
      name: 'lucide',
      version: '0.468.0',
      license: 'ISC',
      text: source.trim(),
    },
  );
  writeFileSync(file, 'changed attribution');
  assert.throws(() => createNotices(root).includeAimRelayIcons(), /attribution changed/);
});

test('an unreviewed ONNX runtime cannot reuse the pinned attribution', (t) => {
  const { root, modules, dep } = setup(t);
  const dir = join(root, 'third-party', 'onnxruntime');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'LICENSE'), 'changed attribution');
  dep('onnxruntime-web', null, join(modules, 'onnxruntime-web'), '1.22.0-dev.20250409-89f8206ba4');
  dep('onnxruntime-common', null, join(modules, 'onnxruntime-common'), '2.0.0');
  const notices = createNotices(root);
  assert.throws(() => notices.include('onnxruntime-web'), /attribution changed/);
  assert.throws(() => notices.include('onnxruntime-common'), /Missing license/);
});

test('the reader supports multiple versions, keeps license text literal and rejects ambiguous notices', () => {
  const body = '<p>copyright</p>\n\nMore terms';
  const group = 'a@1.0.0 (MIT)\na@2.0.0 (MIT OR Apache-2.0)\n\n' + body;
  const input = noticeTitle + noticeDivider + group;
  assert.deepEqual(parseNotices(input), [
    { name: 'a', version: '1.0.0', license: 'MIT', text: body },
    { name: 'a', version: '2.0.0', license: 'MIT OR Apache-2.0', text: body },
  ]);
  for (const text of [
    '',
    noticeTitle,
    input + noticeDivider + group,
    input.replace('a@1.0.0', ''),
    input.replace(body, ''),
  ])
    assert.throws(() => parseNotices(text));
});

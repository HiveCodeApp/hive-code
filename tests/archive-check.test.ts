import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkArchive, ptyFiles } from '../scripts/archive-check.ts';

const terminalRuntime = [
  'LICENSE',
  'package.json',
  'lib/conpty_console_list_agent.js',
  'lib/eventEmitter2.js',
  'lib/index.js',
  'lib/interfaces.js',
  'lib/shared/conout.js',
  'lib/terminal.js',
  'lib/types.js',
  'lib/unixTerminal.js',
  'lib/utils.js',
  'lib/windowsConoutConnection.js',
  'lib/windowsPtyAgent.js',
  'lib/windowsTerminal.js',
  'lib/worker/conoutSocketWorker.js',
  'prebuilds/win32-x64/conpty.node',
  'prebuilds/win32-x64/conpty_console_list.node',
];
const fixed = [
  'koffi.node',
  'main.mjs',
  'package.json',
  'preload.cjs',
  'arcade-preload.cjs',
  'caption-preload.cjs',
  'caption.css',
  'caption.html',
  'icon.ico',
  'icon.png',
  'updateHelper.cjs',
  'console-runtime/host.cjs',
  ...terminalRuntime.map((name) => 'console-runtime/node_modules/node-pty/' + name),
  'server/hive.mjs',
  'server/manifest.json',
  'server/service.mjs',
  'terminal/link-panel-preload.cjs',
  'terminal/link-panel.html',
  'terminal/mono.woff2',
  'terminal/preload.cjs',
  'terminal/terminal.css',
  'terminal/link-menu.css',
  'terminal/terminal.html',
  'terminal/terminal.js',
  'terminal/xterm.css',
  'web/index.html',
  'web/phone.html',
  'web/arcade.html',
  'web/assets/components.json',
  'web/assets/hive-license.txt',
  'web/assets/third-party.txt',
];
const assets = [
  'index-Ab-12_cD.js',
  'phone-abcdefgh.css',
  'arcade-Abcdef9-.webp',
  'inter-latin-wght-normal-1a2b3c4d.woff2',
  'voiceWhisper.worker-ABCD1234.js',
  'deviceCheck.worker-ABCD1234.js',
  'extensions.worker-ABCD1234.js',
  'three.module-ABCD1234.js',
  'ort-wasm-simd-threaded.jsep-ABCD1234.wasm',
].map((name) => 'web/assets/' + name);
const files = [...fixed, ...assets].map((path) => ({ path, size: 1 }));

test('the archive accepts reviewed runtime files, packed native modules and hashed Vite assets', () => {
  assert.deepEqual([...ptyFiles].sort(), [...terminalRuntime].sort());
  checkArchive(files);
  checkArchive(files.map((file) => ({ ...file, unpacked: false, link: false })).reverse());
});

test('each fixed archive file, HTML entry point and notice is mandatory', () => {
  for (const path of fixed)
    assert.throws(() => checkArchive(files.filter((file) => file.path !== path)), /Incomplete/);
});

test('archive entries must be packed regular files with positive integral lengths', () => {
  const native = 'console-runtime/node_modules/node-pty/prebuilds/win32-x64/conpty.node';
  for (const invalid of [
    { link: true },
    { unpacked: true },
    { size: 0 },
    { size: -1 },
    { size: 1.5 },
    { size: NaN },
    { size: Infinity },
    { size: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const changed = files.map((file) => (file.path === native ? { ...file, ...invalid } : file));
    assert.throws(() => checkArchive(changed), /Invalid/);
  }
});

test('the archive rejects duplicate paths and Windows case collisions', () => {
  for (const path of ['main.mjs', assets[0], 'web/assets/Index-Ab-12_cD.js', 'web/assets/index-ab-12_cd.js'])
    assert.throws(() => checkArchive([...files, { path, size: 1 }]), /Duplicate/);
});

test('unexpected and unsafe paths fail without echoing archive members', () => {
  for (const path of [
    '',
    '/main.mjs',
    'web\\index.html',
    'web//index.html',
    'web/../main.mjs',
    'web/assets/../other-12345678.js',
    'web/assets/nested/other-12345678.js',
    'web/assets/.env-12345678.js',
    'web/assets/fake.worker-12345678.js',
    'web/assets/three.module-12345678.css',
    'web/assets/extra-1234567.js',
    'web/assets/extra-123456789.js',
    'web/assets/extra-abc.defg.js',
    'web/assets/extra-12345678.js.map',
    'web/assets/extra-12345678.json',
    'web/assets/extra-12345678.js:stream',
    'web/assets/extra-12345678.js\0',
    'console-runtime/node_modules/node-pty/lib/extra.js',
    'console-runtime/node_modules/node-pty/lib/index.test.js',
    'terminal/profile.db',
    'patch.zip',
  ])
    assert.throws(() => checkArchive([...files, { path, size: 1 }]), {
      message: 'Unexpected application archive entry.',
    });
});

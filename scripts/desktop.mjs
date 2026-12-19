import { build } from 'esbuild';
import { extractFile, getRawHeader } from '@electron/asar';
import { packager } from '@electron/packager';
import { Resvg } from '@resvg/resvg-js';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { checkArchive, ptyFiles } from './archive-check.ts';
import { licenseFile } from '../packages/contracts/src/notices.ts';
import { apiVersion, hostDefines } from './api-version.ts';
import { createNotices, noticeFile, inventoryFile } from './notices.ts';
import { bundleServer, writeServerManifest } from './server-files.ts';
const notices = createNotices(process.cwd());
function track(inputs) {
  if (!preview && inputs.includes('apps/desktop/src/preview.ts'))
    throw Error('A release bundle must not include the preview feed.');
  for (const path of inputs) notices.track(path);
}
async function bundle(options) {
  const result = await build({ ...options, metafile: true });
  track(Object.keys(result.metafile.inputs));
}
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
// Set by the release and preview workflows. Local builds have no updater.
const buildNumber = Number(process.env.HIVE_BUILD || 0);
const preview = process.env.HIVE_PREVIEW === 'yes';
const version = manifest.version + (preview ? '-preview.' + buildNumber : '');
const dir = resolve('apps/desktop/dist');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
cpSync('apps/web/dist', dir + '/web', { recursive: true });
if (!readFileSync(join(dir, 'web', licenseFile)).equals(readFileSync('LICENSE')))
  throw Error('Bundled Hive license does not match the source.');
cpSync('node_modules/koffi/build/koffi/win32_x64/koffi.node', dir + '/koffi.node');
cpSync('apps/desktop/src/updateHelper.cjs', dir + '/updateHelper.cjs');
writeFileSync(
  dir + '/package.json',
  JSON.stringify({
    name: 'hive',
    productName: 'Hive',
    license: manifest.license,
    version,
    main: 'main.mjs',
    private: true,
  }),
);
const options = { platform: 'node', target: 'node24', bundle: true, external: ['electron'] };
await bundle({
  ...options,
  entryPoints: ['apps/desktop/src/main.ts'],
  define: {
    __HIVE_BUILD__: String(buildNumber),
    __HIVE_PREVIEW__: String(preview),
    ...hostDefines(process.cwd(), buildNumber),
  },
  format: 'esm',
  outfile: dir + '/main.mjs',
});
await bundle({
  ...options,
  entryPoints: ['apps/desktop/src/preload.ts'],
  format: 'cjs',
  outfile: dir + '/preload.cjs',
});
await bundle({
  ...options,
  entryPoints: ['apps/desktop/src/arcade-preload.ts'],
  format: 'cjs',
  outfile: dir + '/arcade-preload.cjs',
});
for (const file of ['caption.css', 'caption.html']) cpSync('apps/desktop/src/' + file, dir + '/' + file);
await bundle({
  ...options,
  entryPoints: ['apps/desktop/src/caption-preload.ts'],
  format: 'cjs',
  outfile: dir + '/caption-preload.cjs',
});
// The updater replaces app.asar alone. Ship the Windows PTY helper
// inside it, including its worker and native modules, for every patch.
const terminal = dir + '/terminal';
mkdirSync(terminal);
for (const file of ['terminal.css', 'terminal.html', 'link-menu.css', 'link-panel.html'])
  cpSync('apps/desktop/src/' + file, terminal + '/' + file);
cpSync(
  'node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2',
  terminal + '/mono.woff2',
);
cpSync('node_modules/@xterm/xterm/css/xterm.css', terminal + '/xterm.css');
await bundle({
  bundle: true,
  entryPoints: ['apps/desktop/src/terminal-view.ts'],
  outfile: terminal + '/terminal.js',
});
await bundle({
  ...options,
  format: 'cjs',
  entryPoints: ['apps/desktop/src/terminal-preload.ts'],
  outfile: terminal + '/preload.cjs',
});
await bundle({
  ...options,
  format: 'cjs',
  entryPoints: ['apps/desktop/src/link-panel-preload.ts'],
  outfile: terminal + '/link-panel-preload.cjs',
});
const runtime = dir + '/console-runtime';
await bundle({
  ...options,
  format: 'cjs',
  external: ['node-pty'],
  entryPoints: ['apps/desktop/src/terminal-host.ts'],
  outfile: runtime + '/host.cjs',
});
const pty = 'node_modules/node-pty/';
for (const file of ptyFiles) {
  const output = join(runtime, 'node_modules/node-pty', file);
  mkdirSync(dirname(output), { recursive: true });
  cpSync(pty + file, output);
}
// What a Linux server needs besides the web client. The app installs it over SSH.
const server = dir + '/server';
track(await bundleServer(process.cwd(), server, buildNumber));
// These are delivered alongside the bundled modules. Electron also supplies
// the runtime license and Chromium notices in the portable directory.
for (const name of ['electron', 'koffi', 'node-pty', '@xterm/xterm']) notices.include(name);
const noticesPath = dir + '/web/' + noticeFile;
const inventoryPath = dir + '/web/' + inventoryFile;
const files = notices.emit({
  text: readFileSync(noticesPath, 'utf8'),
  inventory: readFileSync(inventoryPath, 'utf8'),
});
writeFileSync(noticesPath, files.text);
writeFileSync(inventoryPath, files.inventory);
writeServerManifest(server, dir + '/web', {
  api: apiVersion(process.cwd()),
  build: buildNumber,
  version,
});

// Use the same three honeycomb cells as the workspace header.
const cells = [
  [31, 24],
  [69, 24],
  [50, 57],
]
  .map(
    ([x, y], i) => `<g transform="translate(${x},${y})">
<path d="M0 -21 18 -10.5 18 10.5 0 21 -18 10.5 -18 -10.5Z" fill="#ffbf34"/>
<path d="M0 0 18 -10.5V10.5L0 21Z" fill="#ce7114"/>
<path d="M0 0 -18 -10.5 0 -21 18 -10.5Z" fill="${i === 1 ? '#ffc74a' : '#ffde7f'}"/></g>`,
  )
  .join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -10 100 100">${cells}</svg>`;
const sizes = [16, 24, 32, 48, 64, 128, 256];
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
const layers = sizes.map((size, i) => {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  const base = 6 + 16 * i;
  header[base] = header[base + 1] = size % 256;
  header.writeUInt16LE(1, base + 4);
  header.writeUInt16LE(32, base + 6);
  header.writeUInt32LE(png.length, base + 8);
  header.writeUInt32LE(offset, base + 12);
  offset += png.length;
  return png;
});
writeFileSync(dir + '/icon.png', layers.at(-1));
writeFileSync(dir + '/icon.ico', Buffer.concat([header, ...layers]));
if (process.argv.includes('--win')) {
  const paths = await packager({
    dir,
    out: resolve('release'),
    platform: 'win32',
    arch: 'x64',
    name: 'Hive',
    win32metadata: { CompanyName: 'Hive Code' },
    // Boolean true extracts native modules outside the only file Hive updates.
    // Our terminal copies them out itself before loading either library.
    asar: {},
    prune: false,
    icon: dir + '/icon.ico',
    overwrite: true,
    electronVersion: manifest.devDependencies.electron,
  });
  if (paths.length !== 1) throw Error('Expected one Windows app.');
  const file = join(paths[0], 'resources/app.asar');
  const entries = [];
  function inspect({ files }, base = '') {
    if (!Object.keys(files).length) throw Error('Unexpected empty archive directory.');
    for (const [name, entry] of Object.entries(files)) {
      if (!name || /[\\/]/.test(name) || name === '.' || name === '..' || entry.unpacked || 'link' in entry)
        throw Error('Unexpected archive structure.');
      const path = base + name;
      if ('files' in entry) inspect(entry, path + '/');
      else entries.push({ path, size: entry.size });
    }
  }
  inspect(getRawHeader(file).header);
  // The updater and About show this version.
  if (JSON.parse(extractFile(file, 'package.json')).version !== version)
    throw Error('Unexpected app version.');
  checkArchive(entries);
  // Check the critical bytes in the file that the updater will actually fetch.
  for (const path of [
    'koffi.node',
    ...ptyFiles.map((name) => 'console-runtime/node_modules/node-pty/' + name),
    'web/' + inventoryFile,
    'web/' + licenseFile,
    'web/' + noticeFile,
    'server/hive.mjs',
    'server/service.mjs',
    'server/manifest.json',
  ]) {
    if (!extractFile(file, join(path), false).equals(readFileSync(join(dir, path))))
      throw Error('Packaged runtime or notices do not match the build.');
  }
  console.log('Verified Windows archive with ' + entries.length + ' files.');
}

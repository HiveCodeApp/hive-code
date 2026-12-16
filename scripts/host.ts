import { build } from 'esbuild';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join, resolve } from 'node:path';
import { hostDefines } from './api-version.ts';
import { createNotices } from './notices.ts';

// Build on a development machine. The destination needs only Node, plus
// whichever external provider tools the owner chooses to install.
const directory = resolve('release/Hive-host');
const result = await build({
  entryPoints: ['apps/server/src/main.ts'],
  platform: 'node',
  target: 'node24',
  format: 'esm',
  bundle: true,
  define: { __HIVE_HEADLESS__: 'true', ...hostDefines(process.cwd()) },
  minify: true,
  metafile: true,
  write: false,
});
const notices = createNotices(process.cwd());
for (const path of Object.keys(result.metafile.inputs)) {
  if (
    /^(?:apps\/(?:web|desktop|mobile)\/|apps\/server\/src\/(?:web|extensions|rhythm-import)\.ts$|packages\/extensions\/|packages\/contracts\/src\/rhythm\.ts$)/.test(
      path,
    )
  )
    throw Error('Unexpected client module in the host package.');
  notices.track(path);
}
const [output] = Object.values(result.metafile.outputs);
if (result.outputFiles.length !== 1 || output.imports.some((item) => !isBuiltin(item.path)))
  throw Error('Hive host must run without installed packages.');
const { inventory, text } = notices.emit(undefined, 'Hive host');
const license = readFileSync('LICENSE');
rmSync(directory, { recursive: true, force: true });
mkdirSync(directory, { recursive: true });
const script = result.outputFiles[0].contents;
writeFileSync(join(directory, 'host.mjs'), script);
writeFileSync(join(directory, 'LICENSE'), license);
writeFileSync(join(directory, 'components.json'), inventory);
writeFileSync(join(directory, 'third-party.txt'), text);
const bytes = script.length + license.length + Buffer.byteLength(inventory) + Buffer.byteLength(text);
console.log('Built release/Hive-host · ' + bytes + ' bytes including notices');

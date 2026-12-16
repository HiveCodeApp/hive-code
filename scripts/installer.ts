// Wrap an extracted Windows build in a one-click setup program:
//   node scripts/installer.ts <app folder> <build number> <output.exe>
// Needs makensis 3 (the Ubuntu nsis package). Set HIVE_MAKENSIS if it is not on PATH.
import { extractFile } from '@electron/asar';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [folder, build, output] = process.argv.slice(2);
// Windows stores each part of a file version in 16 bits.
if (!folder || !output || !/^[1-9]\d{0,4}$/.test(build ?? '') || Number(build) > 65535)
  throw Error('Usage: node scripts/installer.ts <app folder> <build number> <output.exe>');
const app = resolve(folder);
const archive = join(app, 'resources/app.asar');
if (!statSync(join(app, 'Hive.exe')).isFile() || !statSync(archive).isFile())
  throw Error('Expected an extracted Hive build.');
const { version } = JSON.parse(extractFile(archive, 'package.json').toString('utf8')) as { version: string };
// Windows file versions are numbers only, so a preview suffix is for display.
const number = /^(\d{1,4}\.\d{1,4}\.\d{1,4})(?:-preview\.\d+)?$/.exec(version)?.[1];
if (!number) throw Error('Unexpected version in the Hive build.');
const bytes = readdirSync(app, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0);

const temp = mkdtempSync(join(tmpdir(), 'hive-installer-'));
try {
  const icon = join(temp, 'icon.ico');
  writeFileSync(icon, extractFile(archive, 'icon.ico'));
  const defines = {
    APP: app,
    BUILD: build,
    VERSION: version,
    NUMBER: number,
    ICON: icon,
    OUT: resolve(output),
    SIZE_KB: Math.ceil(bytes / 1024),
  };
  execFileSync(
    process.env.HIVE_MAKENSIS || 'makensis',
    [
      '-V2',
      '-WX',
      ...Object.entries(defines).map(([key, value]) => `-D${key}=${value}`),
      resolve(import.meta.dirname, '../apps/desktop/installer/hive.nsi'),
    ],
    { stdio: 'inherit' },
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}

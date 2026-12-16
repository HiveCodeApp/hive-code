import { createHash } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

// Review the outer layout when changing Electron. The patch replaces only app.asar.
const runtime = [
  'Hive.exe',
  'LICENSE',
  'LICENSES.chromium.html',
  'chrome_100_percent.pak',
  'chrome_200_percent.pak',
  'd3dcompiler_47.dll',
  'dxcompiler.dll',
  'electron_wer.dll',
  'ffmpeg.dll',
  'icudtl.dat',
  'resources.pak',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'version',
  'vk_swiftshader.dll',
  'vk_swiftshader_icd.json',
  'vulkan-1.dll',
];
const localeFiles = (
  'af am ar bg bn ca cs da de el en-GB en-US es-419 es et fa fi fil fr gu he hi hr hu id it ja kn ko ' +
  'lt lv ml mr ms nb nl pl pt-BR pt-PT ro ru sk sl sr sv sw ta te th tr uk ur vi zh-CN zh-TW'
)
  .split(' ')
  .map((code) => code + '.pak');
const mib = 1024 * 1024;

class InventoryError extends Error {}

function requireCheck(ok: boolean, reason: string) {
  if (!ok) throw new InventoryError(reason);
}

function directory(path: string) {
  requireCheck(
    lstatSync(path).isDirectory() && relative(path, realpathSync.native(path)) === '',
    'Unexpected portable directory type.',
  );
  return path;
}

// Read exactly three directories. Never descend into unexpected entries, even hidden ones.
function names(path: string) {
  const dir = opendirSync(path);
  const entries: string[] = [];
  try {
    for (let item = dir.readSync(); item; item = dir.readSync()) {
      requireCheck(entries.length < 128, 'Too many portable entries.');
      entries.push(item.name);
    }
  } finally {
    dir.closeSync();
  }
  return entries;
}

function regularFile(path: string) {
  const stat = lstatSync(path);
  requireCheck(
    stat.isFile() && stat.nlink === 1 && relative(path, realpathSync.native(path)) === '',
    'Unexpected portable file type or link.',
  );
  return stat;
}

function fingerprint(root: string) {
  const top = names(root);
  const expected = [...runtime, 'resources', 'locales'];
  requireCheck(
    top.length === expected.length && expected.every((name) => top.includes(name)),
    'Unexpected portable layout or missing runtime notices.',
  );
  const resources = names(directory(join(root, 'resources')));
  requireCheck(resources.length === 1 && resources[0] === 'app.asar', 'Unexpected portable resources.');
  const locales = names(directory(join(root, 'locales')));
  requireCheck(
    locales.includes('en-US.pak') && locales.every((name) => localeFiles.includes(name)),
    'Unexpected portable locales.',
  );

  // Hash sorted names, lengths and exactly that many bytes. Timestamps change on patch replacement.
  const digest = createHash('sha256');
  const chunk = Buffer.allocUnsafe(256 * 1024);
  let total = 0;
  for (const name of [...runtime, 'resources/app.asar', ...locales.map((s) => 'locales/' + s)].sort()) {
    const path = join(root, name);
    const { size, dev, ino } = regularFile(path);
    total += size;
    requireCheck(size > 0 && size <= 512 * mib && total <= 1024 * mib, 'Invalid portable size.');
    const fd = openSync(path, 'r');
    try {
      const file = fstatSync(fd);
      requireCheck(file.dev === dev && file.ino === ino && file.size === size, 'Portable file changed.');
      digest.update(JSON.stringify([name, size]));
      for (let left = size; left > 0;) {
        const read = readSync(fd, chunk, 0, Math.min(left, chunk.length), null);
        requireCheck(read > 0, 'Short portable file read.');
        digest.update(chunk.subarray(0, read));
        left -= read;
      }
      requireCheck(fstatSync(fd).size === size, 'Portable file changed.');
    } finally {
      closeSync(fd);
    }
  }
  return digest.digest();
}

export function checkPortable(phase: 'before' | 'after', workspace: string, runnerTemp: string) {
  try {
    const release = directory(join(realpathSync.native(workspace), 'release'));
    const root = directory(join(release, 'Hive-win32-x64'));
    const temp = realpathSync.native(runnerTemp);
    const rel = relative(release, temp);
    requireCheck(isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep), 'Invalid baseline location.');
    const baseline = join(temp, 'hive-portable.sha256');
    const digest = fingerprint(root);
    if (phase === 'before') {
      writeFileSync(baseline, digest, { flag: 'wx', mode: 0o600 });
    } else {
      requireCheck(
        regularFile(baseline).size === digest.length && digest.equals(readFileSync(baseline)),
        'Portable inventory changed during Windows checks.',
      );
    }
  } catch (error) {
    // Native filesystem errors can include unreviewed paths. Never forward their text.
    if (error instanceof InventoryError) throw error;
    throw new InventoryError('Could not access the portable inventory or baseline.');
  }
}

if (import.meta.main) {
  try {
    const phase = process.argv[2];
    const temp = process.env.RUNNER_TEMP;
    if (
      process.env.GITHUB_ACTIONS !== 'true' ||
      !temp ||
      !isAbsolute(temp) ||
      process.argv.length !== 3 ||
      (phase !== 'before' && phase !== 'after')
    )
      throw new InventoryError('Expected before or after on a CI runner.');
    checkPortable(phase, resolve(import.meta.dirname, '..'), temp);
    console.log(phase === 'before' ? 'Portable inventory recorded.' : 'Portable inventory verified.');
  } catch (error) {
    console.error(error instanceof InventoryError ? error.message : 'Portable inventory failed.');
    process.exitCode = 1;
  }
}

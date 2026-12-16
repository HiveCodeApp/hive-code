import { createHash } from 'node:crypto';
import {
  accessSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readlinkSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { gpuBackend, type RuntimeEvidence } from './runtime-evidence.ts';
import { checkCards, gpuVisibility, outside, runCheck } from './runtime-probe.ts';

const windows = process.platform === 'win32';
const configLimit = 8192;

// Read only a small configuration file or the native executable signature.
// Avoid following a replacement link or blocking on a pipe on POSIX.
function prefix(path: string, length: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw Error();
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, readSync(fd, buffer, 0, length, 0));
  } finally {
    closeSync(fd);
  }
}

function native(path: string) {
  accessSync(path, constants.X_OK);
  const start = prefix(path, 4);
  if (windows) return start.readUInt16BE() === 0x4d5a;
  const magic = start.readUInt32BE();
  return process.platform === 'darwin'
    ? [0xcffaedfe, 0xfeedfacf, 0xcafebabe, 0xcafebabf].includes(magic)
    : magic === 0x7f454c46;
}

function config(bytes: Buffer) {
  if (bytes.length > configLimit || bytes.includes(0)) return null;
  const fields = new Map<string, string>();
  for (const line of new TextDecoder('utf8', { fatal: true }).decode(bytes).split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const match = /^\s*([\w.-]+)\s*=(.*)$/.exec(line);
    if (!match) return null;
    const key = match[1].toLowerCase();
    if (fields.has(key)) return null;
    fields.set(key, match[2].trim());
  }
  const home = fields.get('home');
  const version = fields.get('version') ?? fields.get('version_info');
  const minor = version?.match(/^(3\.\d{1,2})(?:\.\d{1,3}(?:\.final\.0)?)?$/)?.[1];
  if (
    !home ||
    !minor ||
    (fields.get('implementation') ?? 'cpython').toLowerCase() !== 'cpython' ||
    fields.get('include-system-site-packages')?.toLowerCase() !== 'false'
  )
    return null;
  return { home, version: minor };
}

// Limit enumeration to the two PyTorch directories containing native modules.
// A package manager normally replaces the package directory on upgrade. Also
// track in-place changes to the extension and shared libraries it loads.
function binaries(dir: string) {
  const entries = opendirSync(dir);
  const names: string[] = [];
  try {
    for (let i = 0; i < 512; i++) {
      const entry = entries.readSync();
      if (!entry) return names.sort();
      if (/\.(?:so(?:\.[\d.]+)?|pyd|dll|dylib)$/i.test(entry.name)) {
        if (names.length >= 64) throw Error();
        names.push(entry.name);
      }
    }
    throw Error();
  } finally {
    entries.closeSync();
  }
}

// A local invalidation key, never an attestation or a digest of all dependencies.
// A deliberate check requires trust in the interpreter, packages and native code.
function inspect(cwd: string) {
  try {
    if (!lstatSync(cwd).isDirectory()) return null;
    const root = realpathSync.native(cwd);
    const hash = createHash('sha256');
    const note = (path: string, type: 'dir' | 'file' | 'link', optional = false) => {
      const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (optional && !info) return false;
      if (
        !info ||
        (type === 'dir' && !info.isDirectory()) ||
        (type === 'file' && !info.isFile()) ||
        (type === 'link' && !info.isSymbolicLink())
      )
        throw Error();
      hash.update([path, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('\0') + '\0');
      return true;
    };
    const exists = (path: string) => !!lstatSync(path, { throwIfNoEntry: false });
    const env = join(root, '.venv');
    const cfg = join(env, 'pyvenv.cfg');
    note(env, 'dir');
    note(cfg, 'file');
    const bytes = prefix(cfg, configLimit + 1);
    const settings = config(bytes);
    if (!settings || exists(join(env, 'EXTERNALLY-MANAGED'))) return null;
    hash.update(bytes);

    const { home, version } = settings;
    if (
      !isAbsolute(home) ||
      !outside(root, home) ||
      home.split(/[\\/]/).includes('..') ||
      (windows && (!/^[a-z]:[\\/]/i.test(home) || /[\\/]WindowsApps(?:[\\/]|$)/i.test(home)))
    )
      return null;
    const base = realpathSync.native(join(home, windows ? 'python.exe' : 'python' + version));
    if (!outside(root, realpathSync.native(home)) || !outside(root, base)) return null;
    if (!/^python(?:3(?:\.\d{1,2})?)?(?:\.exe)?$/i.test(basename(base))) return null;
    note(base, 'file');
    if (!native(base)) return null;

    const bin = join(env, windows ? 'Scripts' : 'bin');
    const python = join(bin, windows ? 'python.exe' : 'python');
    note(bin, 'dir');
    if (exists(join(bin, 'pyvenv.cfg'))) return null;
    // A ._pth file can replace the interpreter's search path even in isolated mode.
    const names = windows
      ? ['python', 'python' + version.replace('.', '')]
      : ['python', 'python3', 'python' + version];
    for (const dir of new Set([bin, home, dirname(base)]))
      if (names.some((name) => exists(join(dir, name + '._pth')))) return null;
    if (windows) {
      note(python, 'file');
      if (!native(python)) return null;
    } else {
      // Allow python -> python3 -> python3.X -> external interpreter, without
      // using a checkout-controlled alias elsewhere as an intermediate hop.
      let path = python;
      for (let i = 0; !outside(root, path); i++) {
        if (i >= names.length || dirname(path) !== bin || !names.includes(basename(path))) return null;
        note(path, 'link');
        path = resolve(bin, readlinkSync(path));
      }
      if (realpathSync.native(python) !== base) return null;
    }

    let lib = join(env, windows ? 'Lib' : 'lib');
    note(lib, 'dir');
    if (!windows) {
      lib = join(lib, 'python' + version);
      note(lib, 'dir');
    }
    const site = join(lib, 'site-packages');
    note(site, 'dir');
    if (exists(join(lib, 'EXTERNALLY-MANAGED')) || exists(join(site, 'EXTERNALLY-MANAGED'))) return null;
    const torch = join(site, 'torch');
    note(torch, 'dir');
    note(join(torch, '__init__.py'), 'file');
    note(join(torch, 'version.py'), 'file', true);
    for (const module of ['cuda', 'mps']) {
      const dir = join(torch, module);
      if (note(dir, 'dir', true)) note(join(dir, '__init__.py'), 'file', true);
    }
    for (const dir of [torch, join(torch, 'lib')]) {
      if (dir !== torch && !note(dir, 'dir', true)) continue;
      for (const name of binaries(dir)) note(join(dir, name), 'file');
    }
    hash.update(JSON.stringify(gpuVisibility.map((key) => process.env[key])));
    return { root, python, version, stamp: hash.digest('hex') };
  } catch {
    return null;
  }
}

export function projectRuntimeStamp(cwd: string): string | null {
  return inspect(cwd)?.stamp ?? null;
}

export async function probeProjectRuntime(
  cwd: string,
  gpus: { name: string }[],
  signal: AbortSignal,
  run = runCheck,
): Promise<{ stamp: string; evidence: RuntimeEvidence } | null> {
  if (signal.aborted || gpus.length > 16 || !gpus.some((g) => gpuBackend(g.name))) return null;
  const env = inspect(cwd);
  if (!env) return null;
  let dir: string | undefined;
  let cards: RuntimeEvidence['cards'];
  try {
    const temp = realpathSync.native(tmpdir());
    if (!outside(env.root, temp)) return null;
    dir = await mkdtemp(join(temp, 'hive-project-runtime-'));
    cards = await checkCards(
      gpus.map((g) => g.name),
      signal,
      async (step, s) => {
        if (step !== 'torch' || projectRuntimeStamp(cwd) !== env.stamp) return '[]';
        return run(env.python, dir!, step, s, env.root, env.version);
      },
    );
  } catch {
    return null;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
  }
  if (signal.aborted || !cards.some(Boolean) || projectRuntimeStamp(cwd) !== env.stamp) return null;
  return { stamp: env.stamp, evidence: { checkedAt: Date.now(), cards } };
}

import { DatabaseSync } from 'node:sqlite';
import {
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  readFileSync,
  writeFileSync,
  existsSync,
  lstatSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join, relative, resolve, posix, win32 } from 'node:path';
import { maxTurns, type PermissionMode } from '../../../packages/contracts/src/index.ts';

export type Project = {
  cwd: string;
  db: string;
  scratchWorkspace?: (id: string) => string;
};

export function projectFile(cwd: string) {
  return createHash('sha256').update(cwd).digest('hex') + '.sqlite';
}

function prepareScratch(root: string, id: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw Error('Invalid thread ID');
  const folder = join(root, id);
  if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 });
  if (!lstatSync(folder).isDirectory() || relative(folder, realpathSync(folder)) !== '')
    throw Error('Invalid scratch folder');
  return folder;
}

export function defaultHome() {
  if (process.env.HIVE_HOME) return resolve(process.env.HIVE_HOME);
  if (process.platform === 'win32')
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Hive', 'state');
  return join(homedir(), '.local/share/hive');
}

export function checkProject(
  cwd: string,
  root: string,
  home: string,
  windows = process.platform === 'win32',
) {
  const path = windows ? win32 : posix;
  const within = (dir: string, child: string) => {
    const rel = path.relative(dir, child);
    return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
  };
  if (
    !path.isAbsolute(cwd) ||
    path.dirname(cwd) === cwd ||
    within(cwd, home) ||
    within(cwd, root) ||
    (within(root, cwd) && path.relative(path.join(root, 'scratch'), cwd) !== '')
  ) {
    throw Error('Choose a dedicated project folder outside Hive storage');
  }
}
export const restoreFolder = 'before-update.restore';

export function openHome(directory = defaultHome(), initialPermission?: PermissionMode) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const root = realpathSync(directory);
  // Windows synthesizes POSIX mode bits. The default lives in the user's private LocalAppData profile.
  if (process.platform !== 'win32' && (statSync(root).mode & 0o077) !== 0)
    throw Error('Hive state directory must be private (0700)');
  // Older installations may have used Auto for years without a permission file.
  // Check before creating Scratch or the lock, then seed only under the home lock.
  const fresh = initialPermission && readdirSync(root).length === 0;
  const scratch = join(root, 'scratch');
  mkdirSync(scratch, { recursive: true });
  const lock = new DatabaseSync(join(root, 'host-lock.sqlite'));
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch {
    lock.close();
    throw Error('This Hive home already has a running service');
  }
  // A crash can leave only part of a database and its journal in place. Check
  // under the lock so a waiting process cannot race a failed restore.
  try {
    if (lstatSync(join(root, restoreFolder), { throwIfNoEntry: false }))
      throw Error('An update could not restore Hive’s databases. Recover them from before-update first');
    if (fresh) writeFileSync(join(root, 'permission'), initialPermission, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    lock.close();
    throw error;
  }
  return {
    root,
    scratch,
    close: () => lock.close(),
    project: (path = scratch): Project => {
      const cwd = realpathSync(path);
      if (!statSync(cwd).isDirectory()) throw Error('Choose an existing folder');
      checkProject(cwd, root, homedir());
      return {
        cwd,
        db: join(root, projectFile(cwd)),
        scratchWorkspace: relative(scratch, cwd) === '' ? (id) => prepareScratch(cwd, id) : undefined,
      };
    },
  };
}
export function browserAccess(root: string) {
  const access = join(root, 'access');
  if (!existsSync(access))
    writeFileSync(access, randomBytes(24).toString('base64url'), { mode: 0o600, flag: 'wx' });
  const secret = readFileSync(access, 'utf8').trim();
  if (secret.length < 24) throw Error('Invalid access file');
  return { secret, access };
}
export function turnLimit(value = process.env.HIVE_LIMIT) {
  const limit = Number(value ?? 8);
  if (!Number.isInteger(limit) || limit < 1 || limit > maxTurns) throw Error('Invalid turn limit');
  return limit;
}

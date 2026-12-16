import { randomUUID } from 'node:crypto';
import {
  constants,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Capabilities, MachineActivity, SignedEnvelope } from '../../../packages/worker/src/pairing.ts';
import type { openDeviceLink } from './device-link.ts';
import { coordinator } from './pool.ts';

const maxBytes = 64 * 1024;
const unavailable = 'Check the shared folder and its access permissions.';
const invalid = 'A machine report could not be read or published. Check the shared folder.';
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT';
const inside = (base: string, path: string) => {
  const rel = relative(base, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};

function folderPath(root: string, raw: string, project?: string) {
  if (!raw) return '';
  if (
    !isAbsolute(raw) ||
    raw.length > 4096 ||
    /[\p{Cc}]/u.test(raw) ||
    /^[/\\]{2}/.test(raw) ||
    (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(raw))
  )
    throw Error(unavailable);
  // Windows may give Node a DOS 8.3 alias for an otherwise ordinary directory.
  // Validate the path components before resolving aliases, then perform all
  // containment checks and future reads against the same native spelling.
  const requested = resolve(raw);
  for (let part = requested; part !== dirname(part); part = dirname(part)) {
    const entry = lstatSync(part);
    if (!entry.isDirectory() || entry.isSymbolicLink()) throw Error(unavailable);
  }
  const path = realpathSync.native(requested);
  const home = realpathSync.native(root);
  if (path === dirname(path) || inside(home, path) || inside(path, home)) throw Error(unavailable);
  if (project) {
    const active = realpathSync.native(project);
    if (inside(active, path) || inside(path, active)) throw Error(unavailable);
  }
  return path;
}

function reportPath(folder: string, target: string, device: string) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(target) || !/^[a-zA-Z0-9_-]{43}$/.test(device))
    throw Error(invalid);
  return join(folder, `hive-v1-${target}-${device}.json`);
}

// Never enumerate the shared folder. Bound the read even if a file grows after lstat.
async function readReport(path: string): Promise<unknown> {
  const entry = await lstat(path).catch((e) => {
    if (!missing(e)) throw e;
  });
  if (!entry) return undefined;
  if (!entry.isFile() || entry.nlink !== 1 || entry.size > maxBytes) throw Error(invalid);
  const flags =
    constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const file = await open(path, flags);
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.ino !== entry.ino ||
      stat.dev !== entry.dev ||
      stat.size > maxBytes
    )
      throw Error(invalid);
    const data = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(data);
    if (bytesRead !== stat.size) throw Error(invalid);
    return JSON.parse(data.toString('utf8', 0, bytesRead));
  } finally {
    await file.close();
  }
}

type Link = Pick<ReturnType<typeof openDeviceLink>, 'request' | 'report' | 'accept' | 'deviceId' | 'owns'>;
type Status = { folder: string; error?: string; lastSync: number | null };

export function openDeviceSync(
  root: string,
  link: Link,
  sample: () => { capabilities: Capabilities; activity: MachineActivity },
  project?: string,
) {
  const local = coordinator(root);
  const config = join(root, 'device-sync.json');
  let status: Status = { folder: '', lastSync: null };
  let closed = false;
  let active: Promise<void> | undefined;
  try {
    const info = lstatSync(config);
    if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes) throw Error(unavailable);
    const raw = JSON.parse(readFileSync(config, 'utf8'));
    if (typeof raw !== 'string') throw Error(unavailable);
    status.folder = folderPath(root, raw, project);
  } catch (e) {
    if (!missing(e) || (e as NodeJS.ErrnoException)?.path !== config) status.error = unavailable;
  }

  function configure(raw: string) {
    if (closed || typeof raw !== 'string') throw Error(unavailable);
    const temp = config + '.' + randomUUID();
    let created = false;
    try {
      const folder = folderPath(root, raw.trim(), project);
      writeFileSync(temp, JSON.stringify(folder), { flag: 'wx', mode: 0o600 });
      created = true;
      renameSync(temp, config);
      status = { folder, lastSync: null };
    } catch {
      if (created) {
        try {
          unlinkSync(temp);
        } catch {
          /* No recursive cleanup. */
        }
      }
      throw Error(unavailable);
    }
  }

  async function exchange(state: Status) {
    const { folder } = state;
    const current = () => !closed && status === state;
    const check = async () => {
      if (relative(folder, await realpath(folder)) || !(await lstat(folder)).isDirectory() || !current())
        throw Error(unavailable);
    };
    await check();
    const { devices, targets } = link.request({ kind: 'state' });
    let failed = false,
      changed = false;
    for (const device of devices) {
      if (!current()) return;
      if (device.status !== 'trusted') continue;
      try {
        const envelope = await readReport(reportPath(folder, local, device.id));
        if (!current()) return;
        if (envelope === undefined) continue;
        const body = JSON.parse((envelope as SignedEnvelope).payload);
        if (body.deviceId !== device.id || body.coordinatorId !== local) throw Error(invalid);
        // Only the trust store can accept a signed envelope. Repeated or stale files are normal.
        if (link.accept(envelope)) changed = true;
      } catch {
        failed = true;
      }
    }
    for (const target of targets) {
      if (!current()) return;
      try {
        const path = reportPath(folder, target, link.deviceId);
        await check();
        const { capabilities, activity } = sample();
        const report = link.report(target, capabilities, activity);
        const data = JSON.stringify(report);
        if (Buffer.byteLength(data) > maxBytes) throw Error(invalid);
        const temp = join(folder, `.hive-${randomUUID()}.tmp`);
        const file = await open(temp, 'wx', 0o600);
        let committed = false;
        try {
          try {
            await file.writeFile(data);
          } finally {
            await file.close();
          }
          await check();
          const old = await readReport(path);
          if (!current()) return;
          if (old !== undefined && !link.owns(old, target)) throw Error(invalid);
          if (!link.request({ kind: 'state' }).targets.includes(target)) continue;
          await rename(temp, path);
          committed = true;
          changed = true;
        } finally {
          if (!committed) await unlink(temp).catch(() => {});
        }
      } catch {
        failed = true;
      }
    }
    if (failed) state.error = invalid;
    else delete state.error;
    if (changed) state.lastSync = Date.now();
  }

  return {
    configure,
    status: (): Status => ({ ...status }),
    tick(): Promise<void> {
      if (closed || !status.folder) return Promise.resolve();
      const state = status;
      active ??= exchange(state)
        .catch(() => {
          state.error = unavailable;
        })
        .finally(() => {
          active = undefined;
        });
      return active;
    },
    close() {
      closed = true;
    },
  };
}

import { createHash, randomUUID } from 'node:crypto';
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { z } from 'zod';
import { retentionDays } from '../../../packages/contracts/src/workspaces.ts';

export const policy = z.strictObject({ auto: z.boolean(), days: z.literal(retentionDays) });
export type Retention = z.infer<typeof policy>;
const windows = process.platform === 'win32';
const maxBytes = 256;

function owned(stat: BigIntStats, mask: number) {
  return windows || (stat.uid === BigInt(process.getuid!()) && !(Number(stat.mode) & mask));
}

function same(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino;
}

function directory(root: string) {
  const stat = lstatSync(root, { bigint: true });
  if (!isAbsolute(root) || !stat.isDirectory() || !owned(stat, 0o077) || relative(root, realpathSync(root)))
    throw Error('Unsafe state directory');
  return stat;
}

function regular(stat: BigIntStats) {
  return stat.isFile() && stat.nlink === 1n && owned(stat, 0o022);
}

export function openRetention(root: string, project: string) {
  const digest = createHash('sha256').update(project).digest('hex');
  const file = join(root, 'cleanup-' + digest);
  let home: BigIntStats | undefined;
  try {
    home = directory(root);
  } catch {
    // Shared projects must remain usable when private storage isn't available.
  }

  function check(path: string) {
    if (!home || !same(home, directory(root))) throw Error('State directory changed');
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (stat && !regular(stat)) throw Error('Unsafe cleanup setting');
    return stat;
  }

  // Always replace the legacy flag in place. A downgraded Hive only opts in
  // for the exact string "enabled", so it cannot apply its shorter deadline.
  function encode({ auto, days }: Retention) {
    return JSON.stringify({ v: 1, project: digest, auto, days });
  }

  function readValid(): Retention | undefined {
    const off: Retention = { auto: false, days: 7 };
    try {
      const before = check(file);
      if (!before) return off;
      if (before.size > maxBytes) return;
      const flags = windows
        ? constants.O_RDONLY
        : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
      const fd = openSync(file, flags);
      try {
        const opened = fstatSync(fd, { bigint: true });
        if (!same(before, opened) || !regular(opened)) return;
        const data = Buffer.alloc(maxBytes + 1);
        const count = readSync(fd, data);
        const after = check(file);
        if (
          !after ||
          !same(before, after) ||
          before.mtimeNs !== after.mtimeNs ||
          before.size !== BigInt(count) ||
          before.size !== after.size
        )
          return;
        const raw = data.toString('utf8', 0, count);
        if (raw === 'enabled' || raw === 'disabled') return { auto: raw === 'enabled', days: 7 };
        const value = JSON.parse(raw);
        const next = policy.parse({ auto: value.auto, days: value.days });
        // Exact encoding also rejects duplicate keys, other projects and unknown versions.
        return raw === encode(next) ? next : undefined;
      } finally {
        closeSync(fd);
      }
    } catch {
      return;
    }
  }
  function read(): Retention {
    return readValid() ?? { auto: false, days: 7 };
  }

  function save(next: Retention): Retention {
    const value = policy.parse(next);
    check(file);
    const temp = join(root, '.cleanup-' + randomUUID() + '.tmp');
    const fd = openSync(temp, 'wx', 0o600);
    let staged: BigIntStats | undefined;
    try {
      try {
        staged = fstatSync(fd, { bigint: true });
        writeFileSync(fd, encode(value));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      const current = check(temp);
      if (!current || !same(staged, current)) throw Error('Cleanup setting changed');
      check(file);
      renameSync(temp, file);
    } catch (error) {
      try {
        const current = check(temp);
        if (staged && current && same(staged, current)) unlinkSync(temp);
      } catch {
        // Leave a replaced or inaccessible file alone.
      }
      throw error;
    }
    if (!windows) {
      try {
        const dir = openSync(root, 'r');
        try {
          fsyncSync(dir);
        } finally {
          closeSync(dir);
        }
      } catch {
        // Some filesystems do not support directory fsync. The rename already committed.
      }
    }
    return value;
  }

  return { read, readValid, save };
}

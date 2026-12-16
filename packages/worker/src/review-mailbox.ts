import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export type ReviewLane = 'out' | 'back';
export type ReviewMailboxFailure = 'unavailable' | 'invalid' | 'conflict';

/** Messages are fixed. They never contain packet contents or folder paths. */
export class ReviewMailboxError extends Error {
  readonly code: ReviewMailboxFailure;
  constructor(code: ReviewMailboxFailure) {
    super(messages[code]);
    this.name = 'ReviewMailboxError';
    this.code = code;
  }
}

export type ReviewMailbox = {
  put(transferId: string, lane: ReviewLane, index: number, packet: string): void;
  get(transferId: string, lane: ReviewLane, index: number): string | null;
  remove(transferId: string, lane: ReviewLane, index: number, packet: string): boolean;
};

export const maxReviewPacketBytes = 512 * 1024;
export const maxReviewPacketIndex = 63;

const messages: Record<ReviewMailboxFailure, string> = {
  unavailable: 'Check the shared review folder and its access permissions.',
  invalid: 'A review packet could not be read or published. Check the shared review folder.',
  conflict: 'A different review packet already occupies this step.',
};
const fail = (code: ReviewMailboxFailure) => new ReviewMailboxError(code);
const errno = (e: unknown) => (e as NodeJS.ErrnoException)?.code;
const windows = process.platform === 'win32';
const inside = (base: string, path: string) => {
  const rel = relative(base, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
};
const plain = (raw: unknown): raw is string =>
  typeof raw === 'string' &&
  isAbsolute(raw) &&
  raw.length <= 4096 &&
  !/[\p{Cc}]/u.test(raw) &&
  !/^[/\\]{2}/.test(raw) &&
  (!windows || /^[A-Za-z]:[\\/]/.test(raw));

function rootPath(raw: string, privatePaths: string[]) {
  if (!plain(raw) || !Array.isArray(privatePaths) || !privatePaths.every(plain)) throw fail('unavailable');
  try {
    // Windows may give Node a DOS 8.3 alias for an ordinary temporary directory.
    // Validate each component before resolving aliases, then compare native spellings.
    const requested = resolve(raw);
    for (let part = requested; part !== dirname(part); part = dirname(part)) {
      const entry = lstatSync(part);
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw fail('unavailable');
    }
    const path = realpathSync.native(requested);
    if (path === dirname(path)) throw fail('unavailable');
    for (const item of privatePaths) {
      // A private path that cannot be resolved cannot be compared, so it fails closed.
      const owned = realpathSync.native(item);
      if (inside(owned, path) || inside(path, owned)) throw fail('unavailable');
    }
    return path;
  } catch {
    throw fail('unavailable');
  }
}

function slotName(transferId: string, lane: ReviewLane, index: number) {
  if (
    typeof transferId !== 'string' ||
    !/^[0-9a-f]{32}$/.test(transferId) ||
    (lane !== 'out' && lane !== 'back') ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > maxReviewPacketIndex
  )
    throw fail('invalid');
  return `hive-review-v1-${transferId}-${lane}-${String(index).padStart(2, '0')}.packet`;
}

function encode(packet: string) {
  // Lone surrogates would be replaced during encoding and change the packet.
  if (typeof packet !== 'string' || !packet || packet.length > maxReviewPacketBytes) throw fail('invalid');
  if (/\p{Cs}/u.test(packet)) throw fail('invalid');
  const data = Buffer.from(packet, 'utf8');
  if (data.byteLength > maxReviewPacketBytes) throw fail('invalid');
  return data;
}

type Slot = { data: Buffer; ino: number; dev: number };

// Never enumerate the shared folder. Bound the read even if a file grows after lstat.
function readSlot(path: string): Slot | undefined {
  let entry;
  try {
    entry = lstatSync(path);
  } catch (e) {
    if (errno(e) === 'ENOENT') return undefined;
    throw fail('unavailable');
  }
  if (!entry.isFile() || entry.size > maxReviewPacketBytes) throw fail('invalid');
  // Never block the desktop event loop waiting for a second link to disappear.
  if (entry.nlink !== 1) throw fail('invalid');
  let file: number;
  try {
    file = openSync(path, constants.O_RDONLY | (windows ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  } catch (e) {
    if (errno(e) === 'ENOENT') return undefined;
    throw fail(errno(e) === 'ELOOP' ? 'invalid' : 'unavailable');
  }
  try {
    const stat = fstatSync(file);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.ino !== entry.ino ||
      stat.dev !== entry.dev ||
      stat.size > maxReviewPacketBytes
    )
      throw fail('invalid');
    const data = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < data.byteLength) {
      const count = readSync(file, data, length, data.byteLength - length, length);
      if (!count) break;
      length += count;
    }
    if (length !== stat.size) throw fail('invalid');
    return { data: data.subarray(0, length), ino: stat.ino, dev: stat.dev };
  } catch (e) {
    throw e instanceof ReviewMailboxError ? e : fail('unavailable');
  } finally {
    closeSync(file);
  }
}

/**
 * Local-file transport for encrypted, opaque review packets inside an existing private sync folder.
 * The sync client delivers the files. This module never lists, watches or polls the folder.
 */
export function openReviewMailbox(folder: string, privatePaths: string[]): ReviewMailbox {
  const root = rootPath(folder, privatePaths);
  const check = () => {
    try {
      if (relative(root, realpathSync.native(root)) || !lstatSync(root).isDirectory())
        throw fail('unavailable');
    } catch {
      throw fail('unavailable');
    }
  };
  const slot = (transferId: string, lane: ReviewLane, index: number) =>
    join(root, slotName(transferId, lane, index));
  const settle = (path: string, data: Buffer) => {
    const current = readSlot(path);
    if (!current) return false;
    if (!current.data.equals(data)) throw fail('conflict');
    return true;
  };

  return {
    put(transferId, lane, index, packet) {
      const path = slot(transferId, lane, index);
      const data = encode(packet);
      check();
      if (settle(path, data)) return;
      const temp = join(root, `.hive-review-${randomUUID()}.tmp`);
      let file: number;
      try {
        file = openSync(temp, 'wx', 0o600);
      } catch {
        throw fail('unavailable');
      }
      try {
        try {
          for (let sent = 0; sent < data.byteLength;)
            sent += writeSync(file, data, sent, data.byteLength - sent);
          fsyncSync(file);
        } finally {
          closeSync(file);
        }
        check();
        // A hard link either creates the final name with complete contents or fails.
        // Unlike rename, it can never replace a file another writer published first.
        linkSync(temp, path);
      } catch (e) {
        if (e instanceof ReviewMailboxError) throw e;
        if (errno(e) !== 'EEXIST') throw fail('unavailable');
        if (!settle(path, data)) throw fail('unavailable');
      } finally {
        try {
          unlinkSync(temp);
        } catch {
          /* No recursive cleanup. */
        }
      }
    },

    get(transferId, lane, index) {
      const path = slot(transferId, lane, index);
      check();
      const current = readSlot(path);
      if (!current) return null;
      if (!current.data.byteLength) throw fail('invalid');
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(current.data);
      } catch {
        throw fail('invalid');
      }
    },

    remove(transferId, lane, index, packet) {
      const path = slot(transferId, lane, index);
      const data = encode(packet);
      check();
      const current = readSlot(path);
      if (!current || !current.data.equals(data)) return false;
      try {
        const entry = lstatSync(path);
        if (!entry.isFile() || entry.ino !== current.ino || entry.dev !== current.dev) return false;
        unlinkSync(path);
        return true;
      } catch (e) {
        if (errno(e) === 'ENOENT') return false;
        throw fail('unavailable');
      }
    },
  };
}

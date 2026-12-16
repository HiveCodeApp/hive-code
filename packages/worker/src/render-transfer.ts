// One binary clip moved through a review mailbox in encrypted chunks, one transfer per
// direction. Synchronous and quiet: no timers, no logging, no folder listing. The caller
// authenticates both channel keys in the signed handshake, uses a fresh transfer ID and key
// pair per trial, and carries the clip's size and hash to the receiver in signed metadata.
import { createHash } from 'node:crypto';
import { openPacket, sealPacket } from './review-channel.ts';
import type { ReviewMailbox } from './review-mailbox.ts';

export type TransferOptions = {
  box: ReviewMailbox;
  transfer: string;
  lane: 'out' | 'back';
  privateKey: string;
  peerKey: string;
};

export type ClipTransferFailure = 'invalid' | 'unavailable' | 'corrupt';

const messages: Record<ClipTransferFailure, string> = {
  invalid: 'The clip or its transfer settings are not valid.',
  unavailable: 'The clip could not be published or removed. Check the shared review folder.',
  corrupt: 'The received clip does not match its expected fingerprint.',
};

/** Messages are fixed. They never contain clip bytes, keys, packets or folder paths. */
export class ClipTransferError extends Error {
  readonly code: ClipTransferFailure;
  constructor(code: ClipTransferFailure) {
    super(messages[code]);
    this.name = 'ClipTransferError';
    this.code = code;
  }
}

const fail = (code: ClipTransferFailure) => new ClipTransferError(code);

const CONTEXT = 'hive/render-transfer/v1';
const MAX_BYTES = 10 * 1024 * 1024;
const CHUNK_BYTES = 240 * 1024;
// Slots 0, 1 and 61..63 belong to the caller's handshake and control packets.
const FIRST_INDEX = 2;
const LAST_INDEX = 60;
/** The envelope's signature field. The AEAD authenticates a chunk; this only marks its kind. */
const MARK = 'clip';
const TRANSFER = /^[0-9a-f]{32}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const PROBE = '0'.repeat(32);

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const sized = (bytes: unknown): bytes is number =>
  typeof bytes === 'number' && Number.isInteger(bytes) && bytes >= 1 && bytes <= MAX_BYTES;

type Meta = { bytes: number; sha256: string };
type Settings = TransferOptions;

/** Copies the options, so a later change to the caller's object cannot redirect a transfer. */
function settings(opts: TransferOptions): Settings {
  if (!opts || typeof opts !== 'object') throw fail('invalid');
  const { box, transfer, lane, privateKey, peerKey } = opts;
  if (
    !box ||
    typeof box.put !== 'function' ||
    typeof box.get !== 'function' ||
    typeof box.remove !== 'function' ||
    typeof transfer !== 'string' ||
    !TRANSFER.test(transfer) ||
    (lane !== 'out' && lane !== 'back') ||
    typeof privateKey !== 'string' ||
    typeof peerKey !== 'string'
  )
    throw fail('invalid');
  try {
    // openPacket only ever answers null for a bad key pair, which would look like a clip
    // that never arrives. Sealing a throwaway packet rejects such a pair up front.
    sealPacket(privateKey, peerKey, PROBE, { payload: 'ok', signature: MARK });
  } catch {
    throw fail('invalid');
  }
  return { box, transfer, lane, privateKey, peerKey };
}

/**
 * The channel transfer ID for one chunk. It binds the transfer, the lane, the chunk's place
 * and the whole clip's size and hash into the chunk's key, so a packet opens in exactly one
 * slot of one clip and nowhere else.
 */
const chunkId = (s: Settings, meta: Meta, index: number) =>
  sha256([CONTEXT, s.transfer, s.lane, index, meta.bytes, meta.sha256].join('\n')).slice(0, 32);

const chunkCount = (bytes: number) => Math.ceil(bytes / CHUNK_BYTES);
const chunkBytes = (bytes: number, chunk: number) => Math.min(CHUNK_BYTES, bytes - chunk * CHUNK_BYTES);

/** The size and SHA-256 the sender puts in its signed metadata. Throws on an empty or oversized clip. */
export function describeClip(data: Buffer): { bytes: number; sha256: string } {
  if (!Buffer.isBuffer(data) || !sized(data.byteLength)) throw fail('invalid');
  return { bytes: data.byteLength, sha256: sha256(data) };
}

/**
 * Encrypts the clip and publishes every chunk. If a chunk cannot be published, the chunks
 * already published are removed again and the call throws.
 *
 * `repair()` republishes any chunk that went missing, with the ciphertext it had before.
 * `cleanup()` removes this clip's chunks and ends the transfer: later repairs do nothing.
 * Both only ever remove a file that holds exactly the bytes published here, both try every
 * chunk, and both throw afterwards if a chunk could not be handled.
 */
export function publishClip(
  opts: TransferOptions,
  data: Buffer,
): { cleanup(): void; wireBytes: number; repair(): void } {
  const s = settings(opts);
  const meta = describeClip(data);
  const count = chunkCount(meta.bytes);
  const packets: string[] = [];
  let wireBytes = 0;
  try {
    for (let chunk = 0; chunk < count; chunk++) {
      const index = FIRST_INDEX + chunk;
      const payload = data
        .subarray(chunk * CHUNK_BYTES, chunk * CHUNK_BYTES + chunkBytes(meta.bytes, chunk))
        .toString('base64url');
      const packet = sealPacket(s.privateKey, s.peerKey, chunkId(s, meta, index), {
        payload,
        signature: MARK,
      });
      packets.push(packet);
      wireBytes += packet.length;
    }
  } catch {
    throw fail('invalid');
  }

  /** Guarded removal of the first `upTo` chunks. True when none of them raised an error. */
  const removeChunks = (upTo: number) => {
    let clean = true;
    for (let chunk = 0; chunk < upTo; chunk++) {
      try {
        s.box.remove(s.transfer, s.lane, FIRST_INDEX + chunk, packets[chunk]!);
      } catch {
        clean = false;
      }
    }
    return clean;
  };

  for (let chunk = 0; chunk < count; chunk++) {
    try {
      s.box.put(s.transfer, s.lane, FIRST_INDEX + chunk, packets[chunk]!);
    } catch {
      // The failed chunk is included: its file may exist even though the call threw.
      removeChunks(chunk + 1);
      throw fail('unavailable');
    }
  }

  let closed = false;
  return {
    wireBytes,
    repair() {
      if (closed) return;
      let clean = true;
      for (let chunk = 0; chunk < count; chunk++) {
        try {
          // Publishing is a no-op for a chunk still in place and refuses to replace anything else.
          s.box.put(s.transfer, s.lane, FIRST_INDEX + chunk, packets[chunk]!);
        } catch {
          clean = false;
        }
      }
      if (!clean) throw fail('unavailable');
    },
    cleanup() {
      closed = true;
      if (!removeChunks(count)) throw fail('unavailable');
    },
  };
}

/**
 * Collects the clip described by `meta`, which must come from the sender's signed metadata.
 *
 * `read()` looks for the chunks still missing and returns null until all of them have
 * arrived, in any order and however often. A chunk that passed its check is kept, so it may
 * vanish from the folder afterwards. Anything else in a slot is ignored and never removed.
 * `read()` throws only if the assembled clip does not match the expected hash.
 * `progress()` is the fraction of chunks held after the last `read()`; it reads nothing.
 */
export function receiveClip(
  opts: TransferOptions,
  meta: { bytes: number; sha256: string },
): { read(): Buffer | null; progress(): number } {
  const s = settings(opts);
  if (!meta || typeof meta !== 'object' || !sized(meta.bytes)) throw fail('invalid');
  if (typeof meta.sha256 !== 'string' || !SHA256.test(meta.sha256)) throw fail('invalid');
  const expected: Meta = { bytes: meta.bytes, sha256: meta.sha256 };
  const count = chunkCount(expected.bytes);
  if (FIRST_INDEX + count - 1 > LAST_INDEX) throw fail('invalid');
  const ids = Array.from({ length: count }, (_, chunk) => chunkId(s, expected, FIRST_INDEX + chunk));
  let chunks: (Buffer | undefined)[] | null = new Array(count).fill(undefined);
  let held = 0;
  let clip: Buffer | null = null;
  let corrupt = false;

  const fetch = (chunk: number): Buffer | undefined => {
    let packet: string | null;
    try {
      packet = s.box.get(s.transfer, s.lane, FIRST_INDEX + chunk);
    } catch {
      // An unreadable slot is the same as an empty one: the real chunk may still arrive.
      return undefined;
    }
    if (typeof packet !== 'string') return undefined;
    const opened = openPacket(s.privateKey, s.peerKey, ids[chunk]!, packet);
    if (!opened || opened.signature !== MARK) return undefined;
    const size = chunkBytes(expected.bytes, chunk);
    // Checked before decoding, so an oversized payload is never expanded.
    if (opened.payload.length !== Math.ceil((size * 4) / 3)) return undefined;
    const bytes = Buffer.from(opened.payload, 'base64url');
    // Canonical base64url only, so one chunk has one spelling.
    if (bytes.byteLength !== size || bytes.toString('base64url') !== opened.payload) return undefined;
    return bytes;
  };

  return {
    read() {
      if (corrupt) throw fail('corrupt');
      if (clip) return Buffer.from(clip);
      if (!chunks) return null;
      for (let chunk = 0; chunk < count; chunk++) {
        if (chunks[chunk]) continue;
        const bytes = fetch(chunk);
        if (!bytes) continue;
        chunks[chunk] = bytes;
        held++;
      }
      if (held < count) return null;
      const whole = Buffer.concat(chunks as Buffer[]);
      chunks = null;
      if (whole.byteLength !== expected.bytes || sha256(whole) !== expected.sha256) {
        corrupt = true;
        throw fail('corrupt');
      }
      clip = whole;
      // A copy, so a caller that edits its buffer cannot change what later reads return.
      return Buffer.from(clip);
    },
    progress() {
      return held / count;
    },
  };
}

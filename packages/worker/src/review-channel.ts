// Confidential packets for one review transfer between two devices. Pure and offline:
// no sockets, no timers, no disk. Callers authenticate both channel keys in the signed
// device handshake, move the packets and refuse replays.
// See docs/review-channel.md for the format and its limits.
import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import type { SignedEnvelope } from './pairing.ts';

const CONTEXT = 'hive/review-channel/v1';
const PREFIX = 'hrc1';
/** Largest packet, in UTF-8 bytes. A packet is ASCII, so this is also its longest length. */
const MAX_PACKET = 512 * 1024;
const MAX_SIGNATURE = 128;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

// DER wrappers around a raw 32-byte X25519 key (RFC 8410).
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI = Buffer.from('302a300506032b656e032100', 'hex');

const TRANSFER_ID = /^[0-9a-f]{32}$/;
const SIGNATURE = /^[A-Za-z0-9_-]+$/;
const PACKET = /^hrc1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]+)$/;

const b64 = (bytes: Buffer) => bytes.toString('base64url');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Decodes canonical base64url only, so one byte string has one spelling. */
function decode(text: string, bytes?: number): Buffer | null {
  const raw = Buffer.from(text, 'base64url');
  return (bytes === undefined || raw.length === bytes) && b64(raw) === text ? raw : null;
}

function privateKeyOf(key: string): KeyObject | null {
  const raw = typeof key === 'string' ? decode(key, KEY_BYTES) : null;
  return raw && createPrivateKey({ key: Buffer.concat([PKCS8, raw]), format: 'der', type: 'pkcs8' });
}

function publicKeyOf(peer: string): KeyObject | null {
  const raw = typeof peer === 'string' ? decode(peer, KEY_BYTES) : null;
  return raw && createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' });
}

const publicText = (key: KeyObject) => createPublicKey(key).export({ format: 'jwk' }).x as string;

/** A fresh X25519 key pair for one transfer. Both values are base64url of the raw 32 bytes. */
export function generateChannelKey(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('x25519');
  return {
    privateKey: privateKey.export({ format: 'jwk' }).d as string,
    publicKey: publicKey.export({ format: 'jwk' }).x as string,
  };
}

/** The public key to send to the other device inside the signed handshake. */
export function channelPublicKey(privateKey: string): string {
  const key = privateKeyOf(privateKey);
  if (!key) throw new Error('channel private key must be 32 bytes of canonical base64url');
  return publicText(key);
}

interface Session {
  key: Buffer;
  aad: Buffer;
}

/**
 * The key and associated data for one direction of one transfer. `sending` picks which
 * of the two directions: the sender's public key always comes first, so a packet never
 * opens under the key of the opposite direction.
 */
function session(key: string, peer: string, transferId: string, sending: boolean): Session | null {
  if (typeof transferId !== 'string' || !TRANSFER_ID.test(transferId)) return null;
  const local = privateKeyOf(key);
  const remote = publicKeyOf(peer);
  if (!local || !remote) return null;
  const own = publicText(local);
  // The same key at both ends has no directions to tell apart, so it gets no channel.
  if (own === peer) return null;
  const secret = diffieHellman({ privateKey: local, publicKey: remote });
  // A low-order peer key forces a known secret. OpenSSL already refuses it; keep the check explicit.
  if (secret.every((byte) => byte === 0)) return null;
  const [sender, recipient] = sending ? [own, peer] : [peer, own];
  const direction =
    Buffer.compare(Buffer.from(sender), Buffer.from(recipient)) < 0 ? 'low-to-high' : 'high-to-low';
  // Every field has a fixed alphabet without a newline, so the joined text is unambiguous.
  const aad = Buffer.from([CONTEXT, direction, sender, recipient, transferId].join('\n'));
  const derived = hkdfSync('sha256', secret, Buffer.from(transferId, 'hex'), aad, KEY_BYTES);
  return { key: Buffer.from(derived), aad };
}

/**
 * Encrypts a signed message for the device that owns `peer`. Throws on a malformed key or
 * transfer ID, on a message that is not a signed envelope, and on a packet over the limit.
 */
export function sealPacket(key: string, peer: string, transferId: string, message: SignedEnvelope): string {
  const { payload, signature } = message ?? {};
  if (typeof payload !== 'string' || typeof signature !== 'string')
    throw new Error('message is not a signed envelope');
  if (payload.length < 2 || !SIGNATURE.test(signature) || signature.length > MAX_SIGNATURE)
    throw new Error('message is not a signed envelope');
  if (payload.length > MAX_PACKET) throw new Error('packet too large');
  const text = Buffer.from(payload);
  // A lone surrogate would be replaced on encoding and the signature would no longer match.
  if (text.toString() !== payload) throw new Error('payload is not well-formed text');
  const keys = session(key, peer, transferId, true);
  if (!keys) throw new Error('invalid channel key, peer key or transfer ID');
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keys.key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(keys.aad);
  const sealed = Buffer.concat([
    cipher.update(Buffer.from(`${signature}\n`)),
    cipher.update(text),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const packet = `${PREFIX}.${b64(nonce)}.${b64(sealed)}`;
  if (packet.length > MAX_PACKET) throw new Error('packet too large');
  return packet;
}

/**
 * Decrypts a packet sent by the device that owns `peer` for this transfer. Returns null for
 * anything else: a packet of our own, another peer or transfer, a changed, malformed or
 * oversized packet. The envelope's signature is still the caller's to verify, and so are replays.
 */
export function openPacket(
  key: string,
  peer: string,
  transferId: string,
  packet: string,
): SignedEnvelope | null {
  try {
    if (typeof packet !== 'string' || packet.length > MAX_PACKET) return null;
    const parts = PACKET.exec(packet);
    if (!parts) return null;
    const nonce = decode(parts[1]!, NONCE_BYTES);
    const sealed = decode(parts[2]!);
    // Room for the tag, a one-character signature, the separator and a two-character payload.
    if (!nonce || !sealed || sealed.length < TAG_BYTES + 4) return null;
    const keys = session(key, peer, transferId, false);
    if (!keys) return null;
    const decipher = createDecipheriv('aes-256-gcm', keys.key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(keys.aad);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    const plain = Buffer.concat([
      decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]);
    const split = plain.indexOf(0x0a);
    if (split < 1 || split > MAX_SIGNATURE) return null;
    const signature = plain.toString('latin1', 0, split);
    const payload = utf8.decode(plain.subarray(split + 1));
    if (!SIGNATURE.test(signature) || payload.length < 2) return null;
    return { payload, signature };
  } catch {
    return null;
  }
}

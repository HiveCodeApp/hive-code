import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { generateDeviceIdentity, type SignedEnvelope } from '../packages/worker/src/pairing.ts';
import {
  channelPublicKey,
  generateChannelKey,
  openPacket,
  sealPacket,
} from '../packages/worker/src/review-channel.ts';
import { signPilotMessage } from '../packages/worker/src/review-pilot.ts';

const LIMIT = 512 * 1024;
const coordinator = generateChannelKey();
const host = generateChannelKey();
const stranger = generateChannelKey();
const transfer = () => randomBytes(16).toString('hex');
const transferId = transfer();

const identity = generateDeviceIdentity();
const result: SignedEnvelope = signPilotMessage(identity, {
  v: 1,
  coordinatorId: 'home',
  workerId: identity.deviceId,
  leaseId: 'lease-1',
  seq: 3,
  type: 'result',
  fence: 1,
  outcome: 'succeeded',
  result: {
    jobId: 'job-1',
    inputDigest: 'digest',
    filesReviewed: 1,
    findings: [
      { path: 'src/größe.ts', line: 2, rule: 'todo', message: 'Später erledigen: 後で 🐝 "quoted"\n' },
    ],
  },
});

/** Replaces one character of a packet part with a different one of the same alphabet. */
function flip(packet: string, part: number, index: number): string {
  const parts = packet.split('.');
  const text = parts[part]!;
  const at = index < 0 ? text.length + index : index;
  parts[part] = text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1);
  return parts.join('.');
}

test('generates raw base64url X25519 keys and derives the public key', () => {
  for (const pair of [coordinator, host]) {
    assert.match(pair.privateKey, /^[A-Za-z0-9_-]{43}$/);
    assert.match(pair.publicKey, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(channelPublicKey(pair.privateKey), pair.publicKey);
  }
  assert.notEqual(coordinator.privateKey, host.privateKey);
  for (const bad of [
    '',
    'AAAA',
    `${host.privateKey}A`,
    `${host.privateKey.slice(0, 42)}=`,
    host.privateKey.slice(1),
  ])
    assert.throws(() => channelPublicKey(bad));
});

test('a signed review-pilot message with non-ASCII text survives both directions', () => {
  const up = sealPacket(host.privateKey, coordinator.publicKey, transferId, result);
  assert.match(up, /^hrc1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
  assert.ok(!up.includes(result.signature));
  assert.deepEqual(openPacket(coordinator.privateKey, host.publicKey, transferId, up), result);

  const down = sealPacket(coordinator.privateKey, host.publicKey, transferId, result);
  assert.deepEqual(openPacket(host.privateKey, coordinator.publicKey, transferId, down), result);
});

test('every packet uses a fresh nonce', () => {
  const first = sealPacket(host.privateKey, coordinator.publicKey, transferId, result);
  const second = sealPacket(host.privateKey, coordinator.publicKey, transferId, result);
  assert.notEqual(first.split('.')[1], second.split('.')[1]);
  assert.notEqual(first.split('.')[2], second.split('.')[2]);
});

test('a reflected packet does not open for its sender', () => {
  const packet = sealPacket(host.privateKey, coordinator.publicKey, transferId, result);
  assert.equal(openPacket(host.privateKey, coordinator.publicKey, transferId, packet), null);
  // A device gets no channel to its own key, in either call.
  assert.throws(() => sealPacket(host.privateKey, host.publicKey, transferId, result));
  assert.equal(openPacket(host.privateKey, host.publicKey, transferId, packet), null);
});

test('a packet opens only for its peer and its transfer', () => {
  const packet = sealPacket(host.privateKey, coordinator.publicKey, transferId, result);
  assert.equal(openPacket(coordinator.privateKey, stranger.publicKey, transferId, packet), null);
  assert.equal(openPacket(stranger.privateKey, host.publicKey, transferId, packet), null);
  assert.equal(openPacket(coordinator.privateKey, host.publicKey, transfer(), packet), null);

  const fromStranger = sealPacket(stranger.privateKey, coordinator.publicKey, transferId, result);
  assert.equal(openPacket(coordinator.privateKey, host.publicKey, transferId, fromStranger), null);
});

test('a changed packet does not open', () => {
  const packet = sealPacket(host.privateKey, coordinator.publicKey, transferId, result);
  const open = (changed: string) => openPacket(coordinator.privateKey, host.publicKey, transferId, changed);
  assert.equal(open(flip(packet, 1, 0)), null, 'nonce');
  assert.equal(open(flip(packet, 2, 0)), null, 'ciphertext');
  assert.equal(open(flip(packet, 2, -2)), null, 'tag');
  const [prefix, nonce, body] = packet.split('.') as [string, string, string];
  assert.equal(open(`${prefix}.${nonce}.${body.slice(0, -4)}`), null, 'truncated');
  assert.equal(open(`${prefix}.${nonce}.${body}AAAA`), null, 'extended');
  const other = sealPacket(host.privateKey, coordinator.publicKey, transferId, result).split('.');
  assert.equal(open(`${prefix}.${other[1]}.${body}`), null, 'nonce from another packet');
  assert.deepEqual(open(packet), result);
});

test('malformed packets, keys and transfer IDs are refused', () => {
  const packet = sealPacket(host.privateKey, coordinator.publicKey, transferId, result);
  const [, nonce, body] = packet.split('.') as [string, string, string];
  const open = (value: unknown) =>
    openPacket(coordinator.privateKey, host.publicKey, transferId, value as string);
  for (const bad of [
    '',
    'hrc1',
    'hrc1..',
    `hrc2.${nonce}.${body}`,
    `hrc1.${nonce}.`,
    `hrc1.${nonce}.AAAA`,
    `hrc1.${nonce.slice(1)}.${body}`,
    `hrc1.${nonce}.${body}.`,
    `hrc1.${nonce}.${body}=`,
    `hrc1.${nonce}.${body.replace(/[-_A-Za-z]/, '+')}`,
    ` ${packet}`,
    `${packet}\n`,
    `${packet}é`,
    null,
    undefined,
    42,
    { packet },
  ])
    assert.equal(open(bad), null);

  for (const id of [
    '',
    'ABCDEF0123456789'.repeat(2),
    transferId.slice(1),
    `${transferId}0`,
    `${transferId.slice(1)}g`,
  ]) {
    assert.throws(() => sealPacket(host.privateKey, coordinator.publicKey, id, result));
    assert.equal(openPacket(coordinator.privateKey, host.publicKey, id, packet), null);
  }

  const zero = Buffer.alloc(32).toString('base64url');
  for (const key of ['', 'not a key', host.publicKey.slice(1), `${host.publicKey}A`, zero]) {
    assert.throws(() => sealPacket(host.privateKey, key, transferId, result));
    assert.equal(openPacket(coordinator.privateKey, key, transferId, packet), null);
  }
  for (const key of ['', 'not a key', host.privateKey.slice(1)]) {
    assert.throws(() => sealPacket(key, coordinator.publicKey, transferId, result));
    assert.equal(openPacket(key, host.publicKey, transferId, packet), null);
  }
});

test('only a signed envelope can be sealed', () => {
  const seal = (message: unknown) =>
    sealPacket(host.privateKey, coordinator.publicKey, transferId, message as SignedEnvelope);
  for (const bad of [
    null,
    'text',
    {},
    { payload: '{}' },
    { payload: '', signature: 'AAAA' },
    { payload: '{}', signature: '' },
    { payload: '{}', signature: 'AA\nAA' },
    { payload: '{}', signature: 'A'.repeat(129) },
    { payload: '{"a":"\ud800"}', signature: 'AAAA' },
  ])
    assert.throws(() => seal(bad));
});

test('packets are limited to 512 KiB', () => {
  const seal = (payload: string) =>
    sealPacket(host.privateKey, coordinator.publicKey, transferId, { payload, signature: result.signature });
  const open = (packet: string) => openPacket(coordinator.privateKey, host.publicKey, transferId, packet);

  // The largest review-pilot payload in plain ASCII, and a large one of three-byte characters.
  for (const payload of [JSON.stringify('a'.repeat(128 * 1024 - 2)), JSON.stringify('後'.repeat(100_000))]) {
    const packet = seal(payload);
    assert.ok(Buffer.byteLength(packet) <= LIMIT);
    assert.equal(open(packet)?.payload, payload);
  }

  assert.throws(() => seal(JSON.stringify('a'.repeat(400 * 1024))), /too large/);
  assert.throws(() => seal(JSON.stringify('a'.repeat(LIMIT))), /too large/);

  const packet = seal('{}');
  assert.equal(open(packet + 'A'.repeat(LIMIT)), null);
  assert.equal(open(`hrc1.${'A'.repeat(16)}.${'A'.repeat(LIMIT)}`), null);
});

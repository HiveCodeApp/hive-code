import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import {
  ClipTransferError,
  describeClip,
  publishClip,
  receiveClip,
  type TransferOptions,
} from '../packages/worker/src/render-transfer.ts';
import { generateChannelKey, sealPacket } from '../packages/worker/src/review-channel.ts';
import {
  maxReviewPacketBytes,
  ReviewMailboxError,
  type ReviewMailbox,
} from '../packages/worker/src/review-mailbox.ts';

const id = '0123456789abcdef0123456789abcdef';
const other = 'fedcba9876543210fedcba9876543210';
const CHUNK = 240 * 1024;
const code = (expected: string) => (e: unknown) =>
  e instanceof ClipTransferError && e.code === expected && !/[0-9a-f]{16}/.test(e.message);

const slot = (transfer: string, lane: string, index: number) => `${transfer}/${lane}/${index}`;

/** An in-memory mailbox with the real one's rules: no overwrite, exact-bytes removal. */
function mailbox() {
  const files = new Map<string, string>();
  const box: ReviewMailbox = {
    put(transfer, lane, index, packet) {
      const key = slot(transfer, lane, index);
      const current = files.get(key);
      if (current === undefined) files.set(key, packet);
      else if (current !== packet) throw new ReviewMailboxError('conflict');
    },
    get: (transfer, lane, index) => files.get(slot(transfer, lane, index)) ?? null,
    remove(transfer, lane, index, packet) {
      const key = slot(transfer, lane, index);
      if (files.get(key) !== packet) return false;
      files.delete(key);
      return true;
    },
  };
  return { files, box };
}

function pair(transfer = id, lane: 'out' | 'back' = 'out') {
  const a = generateChannelKey();
  const b = generateChannelKey();
  const near = mailbox();
  const far = mailbox();
  const send: TransferOptions = {
    box: near.box,
    transfer,
    lane,
    privateKey: a.privateKey,
    peerKey: b.publicKey,
  };
  const receive: TransferOptions = {
    box: far.box,
    transfer,
    lane,
    privateKey: b.privateKey,
    peerKey: a.publicKey,
  };
  /** The sync client: copies one published slot to the receiving side. */
  const deliver = (index: number, from = transfer, fromLane: string = lane) => {
    const packet = near.files.get(slot(from, fromLane, index));
    assert.ok(packet);
    far.files.set(slot(transfer, lane, index), packet);
  };
  return { a, b, near, far, send, receive, deliver };
}

test('a clip arrives whole from chunks delivered out of order and more than once', () => {
  const h = pair();
  const data = randomBytes(CHUNK * 2 + 1000);
  const meta = describeClip(data);
  assert.deepEqual(meta, {
    bytes: data.byteLength,
    sha256: createHash('sha256').update(data).digest('hex'),
  });
  const sent = publishClip(h.send, data);
  assert.deepEqual(
    [...h.near.files.keys()].sort(),
    [2, 3, 4].map((i) => slot(id, 'out', i)),
  );
  assert.equal(
    sent.wireBytes,
    [...h.near.files.values()].reduce((sum, packet) => sum + packet.length, 0),
  );
  for (const packet of h.near.files.values()) {
    assert.ok(packet.length <= maxReviewPacketBytes);
    assert.ok(!packet.includes(data.subarray(0, 24).toString('base64url')));
  }

  const got = receiveClip(h.receive, meta);
  assert.equal(got.progress(), 0);
  assert.equal(got.read(), null);
  h.deliver(4);
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 1 / 3);
  h.deliver(4);
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 1 / 3);
  h.deliver(2);
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 2 / 3);
  h.deliver(3);
  const clip = got.read();
  assert.ok(clip && clip.equals(data));
  assert.equal(got.progress(), 1);
  // A caller that edits its copy does not change later reads, and the folder is no longer needed.
  clip.fill(0);
  h.far.files.clear();
  assert.ok(got.read()?.equals(data));
});

test('a one-byte clip and the largest clip both fit the reserved slot range', () => {
  const small = pair();
  const one = Buffer.from([7]);
  publishClip(small.send, one);
  assert.deepEqual([...small.near.files.keys()], [slot(id, 'out', 2)]);
  small.deliver(2);
  assert.ok(receiveClip(small.receive, describeClip(one)).read()?.equals(one));

  const big = pair(other, 'back');
  const data = randomBytes(10 * 1024 * 1024);
  publishClip(big.send, data);
  const indices = [...big.near.files.keys()].map((key) => Number(key.split('/')[2]));
  assert.equal(indices.length, 43);
  assert.equal(Math.min(...indices), 2);
  assert.equal(Math.max(...indices), 44);
  for (const packet of big.near.files.values()) assert.ok(packet.length <= maxReviewPacketBytes);
  const got = receiveClip(big.receive, describeClip(data));
  for (const index of indices.reverse()) big.deliver(index);
  assert.ok(got.read()?.equals(data));
});

test('a checked chunk survives the loss of its file', () => {
  const h = pair();
  const data = randomBytes(CHUNK + 5);
  publishClip(h.send, data);
  const got = receiveClip(h.receive, describeClip(data));
  h.deliver(2);
  assert.equal(got.read(), null);
  h.far.files.delete(slot(id, 'out', 2));
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 0.5);
  h.deliver(3);
  assert.ok(got.read()?.equals(data));
});

test('moved, foreign, reflected and malformed packets are ignored and left in place', () => {
  const h = pair();
  const data = randomBytes(CHUNK * 2 + 9);
  const meta = describeClip(data);
  publishClip(h.send, data);
  const got = receiveClip(h.receive, meta);
  const set = (index: number, packet: string) => h.far.files.set(slot(id, 'out', index), packet);
  const real = (index: number) => h.near.files.get(slot(id, 'out', index))!;

  // A genuine chunk in the wrong slot.
  set(2, real(3));
  set(3, real(2));
  // The same clip under another transfer ID, and on the other lane.
  const otherBox = mailbox();
  publishClip({ ...h.send, box: otherBox.box, transfer: other }, data);
  set(4, otherBox.files.get(slot(other, 'out', 4))!);
  assert.equal(got.read(), null);
  const backBox = mailbox();
  publishClip({ ...h.send, box: backBox.box, lane: 'back' }, data);
  set(4, backBox.files.get(slot(id, 'back', 4))!);
  assert.equal(got.read(), null);
  // The receiver's own packets for the same transfer, lane and clip, reflected back.
  const ownBox = mailbox();
  publishClip({ ...h.receive, box: ownBox.box }, data);
  set(4, ownBox.files.get(slot(id, 'out', 4))!);
  assert.equal(got.read(), null);
  // Garbage, an oversized packet and a truncated one.
  set(2, 'not a packet');
  set(3, 'A'.repeat(maxReviewPacketBytes + 1));
  set(4, real(4).slice(0, -8));
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 0);
  assert.equal(h.far.files.get(slot(id, 'out', 2)), 'not a packet');

  // A different clip of the same size from the same sender does not open for this one.
  const decoyBox = mailbox();
  publishClip({ ...h.send, box: decoyBox.box }, randomBytes(data.byteLength));
  for (const index of [2, 3, 4]) set(index, decoyBox.files.get(slot(id, 'out', index))!);
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 0);

  for (const index of [2, 3, 4]) h.deliver(index);
  assert.ok(got.read()?.equals(data));
});

test('a well-keyed chunk of the wrong length or spelling is refused', () => {
  const h = pair();
  const data = randomBytes(100);
  const meta = describeClip(data);
  const chunkId = createHash('sha256')
    .update(['hive/render-transfer/v1', id, 'out', 2, meta.bytes, meta.sha256].join('\n'))
    .digest('hex')
    .slice(0, 32);
  const seal = (payload: string, signature = 'clip') =>
    sealPacket(h.a.privateKey, h.b.publicKey, chunkId, { payload, signature });
  const got = receiveClip(h.receive, meta);
  const set = (packet: string) => h.far.files.set(slot(id, 'out', 2), packet);
  const good = data.toString('base64url');

  set(seal(randomBytes(99).toString('base64url')));
  assert.equal(got.read(), null);
  set(seal(randomBytes(101).toString('base64url')));
  assert.equal(got.read(), null);
  set(seal(good, 'other'));
  assert.equal(got.read(), null);
  set(seal(`${good.slice(0, -1)}!`));
  assert.equal(got.read(), null);
  // 100 bytes end in a two-character group with four spare bits: a non-canonical spelling.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const loose = good.slice(0, -1) + alphabet[alphabet.indexOf(good.at(-1)!) + 1];
  assert.ok(Buffer.from(loose, 'base64url').equals(data));
  set(seal(loose));
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 0);

  // Right length, right key, wrong bytes: only a sender that lies about its own hash gets here.
  set(seal(randomBytes(100).toString('base64url')));
  assert.throws(() => got.read(), code('corrupt'));
  set(seal(good));
  assert.throws(() => got.read(), code('corrupt'));
});

test('an unreadable folder reads as nothing arrived and keeps what was checked', () => {
  const h = pair();
  const data = randomBytes(CHUNK + 1);
  publishClip(h.send, data);
  let broken = false;
  const box: ReviewMailbox = {
    ...h.far.box,
    get(transfer, lane, index) {
      if (broken) throw new ReviewMailboxError(index % 2 ? 'invalid' : 'unavailable');
      return h.far.box.get(transfer, lane, index);
    },
  };
  const got = receiveClip({ ...h.receive, box }, describeClip(data));
  h.deliver(3);
  assert.equal(got.read(), null);
  broken = true;
  h.deliver(2);
  assert.equal(got.read(), null);
  assert.equal(got.progress(), 0.5);
  broken = false;
  assert.ok(got.read()?.equals(data));
});

test('repair republishes missing chunks with the same ciphertext and never replaces a file', () => {
  const h = pair();
  const data = randomBytes(CHUNK * 2 + 3);
  const sent = publishClip(h.send, data);
  const before = new Map(h.near.files);
  h.near.files.delete(slot(id, 'out', 3));
  sent.repair();
  assert.deepEqual(h.near.files, before);
  sent.repair();
  assert.deepEqual(h.near.files, before);

  // Someone else's file in a slot stays, the other missing chunks still come back.
  h.near.files.set(slot(id, 'out', 2), 'someone else');
  h.near.files.delete(slot(id, 'out', 4));
  assert.throws(() => sent.repair(), code('unavailable'));
  assert.equal(h.near.files.get(slot(id, 'out', 2)), 'someone else');
  assert.equal(h.near.files.get(slot(id, 'out', 4)), before.get(slot(id, 'out', 4)));
});

test('cleanup removes exactly the published chunks and ends the transfer', () => {
  const h = pair();
  const data = randomBytes(CHUNK * 2 + 3);
  const sent = publishClip(h.send, data);
  h.near.files.set(slot(id, 'out', 3), 'someone else');
  h.near.files.set(slot(id, 'out', 0), 'handshake');
  h.near.files.set(slot(id, 'back', 2), 'reply');
  h.near.files.set(slot(other, 'out', 2), 'elsewhere');
  sent.cleanup();
  assert.deepEqual(
    [...h.near.files].sort(),
    [
      [slot(id, 'back', 2), 'reply'],
      [slot(id, 'out', 0), 'handshake'],
      [slot(id, 'out', 3), 'someone else'],
      [slot(other, 'out', 2), 'elsewhere'],
    ].sort(),
  );
  sent.cleanup();
  sent.repair();
  assert.equal(h.near.files.size, 4);

  // A folder that fails mid-cleanup is reported after every chunk was tried.
  const again = pair();
  let calls = 0;
  const box: ReviewMailbox = {
    ...again.near.box,
    remove(transfer, lane, index, packet) {
      if (++calls === 1) throw new ReviewMailboxError('unavailable');
      return again.near.box.remove(transfer, lane, index, packet);
    },
  };
  const flaky = publishClip({ ...again.send, box }, data);
  assert.throws(() => flaky.cleanup(), code('unavailable'));
  assert.deepEqual([...again.near.files.keys()], [slot(id, 'out', 2)]);
});

test('a failed publish takes back its own chunks and nothing else', () => {
  const data = randomBytes(CHUNK * 3 + 3);

  // Another packet already sits in a later slot.
  const taken = pair();
  taken.near.files.set(slot(id, 'out', 4), 'someone else');
  taken.near.files.set(slot(id, 'out', 1), 'handshake');
  assert.throws(() => publishClip(taken.send, data), code('unavailable'));
  assert.deepEqual(
    [...taken.near.files].sort(),
    [
      [slot(id, 'out', 1), 'handshake'],
      [slot(id, 'out', 4), 'someone else'],
    ].sort(),
  );

  // The folder fails on the third chunk, once before and once after the file landed.
  for (const landed of [false, true]) {
    const h = pair();
    let calls = 0;
    const box: ReviewMailbox = {
      ...h.near.box,
      put(transfer, lane, index, packet) {
        if (++calls === 3) {
          if (landed) h.near.box.put(transfer, lane, index, packet);
          throw new ReviewMailboxError('unavailable');
        }
        h.near.box.put(transfer, lane, index, packet);
      },
    };
    assert.throws(() => publishClip({ ...h.send, box }, data), code('unavailable'));
    assert.equal(calls, 3);
    assert.equal(h.near.files.size, 0);
  }

  // A cleanup that fails as well still surfaces the same fixed error.
  const h = pair();
  const box: ReviewMailbox = {
    put(transfer, lane, index, packet) {
      if (index === 3) throw new Error(`secret ${packet}`);
      h.near.box.put(transfer, lane, index, packet);
    },
    get: h.near.box.get,
    remove() {
      throw new Error('secret path');
    },
  };
  assert.throws(() => publishClip({ ...h.send, box }, data), code('unavailable'));
});

test('invalid clips, settings and metadata are refused before anything is published', () => {
  const h = pair();
  const data = randomBytes(64);
  const meta = describeClip(data);
  const invalid = code('invalid');

  assert.throws(() => describeClip(Buffer.alloc(0)), invalid);
  assert.throws(() => describeClip(Buffer.alloc(10 * 1024 * 1024 + 1)), invalid);
  assert.throws(() => describeClip('text' as unknown as Buffer), invalid);
  assert.throws(() => describeClip(new Uint8Array(4) as unknown as Buffer), invalid);
  assert.throws(() => publishClip(h.send, Buffer.alloc(0)), invalid);
  assert.throws(() => publishClip(h.send, Buffer.alloc(10 * 1024 * 1024 + 1)), invalid);

  const bad: Partial<TransferOptions>[] = [
    { transfer: id.toUpperCase() },
    { transfer: id.slice(1) },
    { transfer: `${id}0` },
    { lane: 'up' as 'out' },
    { privateKey: '' },
    { privateKey: h.a.privateKey.slice(1) },
    { peerKey: `${h.b.publicKey}A` },
    { peerKey: h.a.publicKey },
    { peerKey: Buffer.alloc(32).toString('base64url') },
    { peerKey: 7 as unknown as string },
    { box: undefined as unknown as ReviewMailbox },
    { box: {} as ReviewMailbox },
  ];
  for (const change of bad) {
    assert.throws(() => publishClip({ ...h.send, ...change }, data), invalid);
    assert.throws(() => receiveClip({ ...h.send, ...change }, meta), invalid);
  }
  assert.throws(() => publishClip(null as unknown as TransferOptions, data), invalid);
  assert.equal(h.near.files.size, 0);

  const metas: unknown[] = [
    null,
    { bytes: 0, sha256: meta.sha256 },
    { bytes: 1.5, sha256: meta.sha256 },
    { bytes: 10 * 1024 * 1024 + 1, sha256: meta.sha256 },
    { bytes: '64', sha256: meta.sha256 },
    { bytes: Number.NaN, sha256: meta.sha256 },
    { bytes: 64, sha256: meta.sha256.toUpperCase() },
    { bytes: 64, sha256: meta.sha256.slice(1) },
    { bytes: 64, sha256: `${meta.sha256}\n` },
    { bytes: 64 },
  ];
  for (const item of metas)
    assert.throws(() => receiveClip(h.receive, item as { bytes: number; sha256: string }), invalid);
});

test('settings are fixed when a transfer starts', () => {
  const h = pair();
  const data = randomBytes(CHUNK + 1);
  const sendOpts = { ...h.send };
  const receiveOpts = { ...h.receive };
  const meta = describeClip(data);
  const sent = publishClip(sendOpts, data);
  const got = receiveClip(receiveOpts, meta);
  sendOpts.transfer = other;
  sendOpts.lane = 'back';
  receiveOpts.transfer = other;
  receiveOpts.peerKey = h.b.publicKey;
  meta.bytes = 1;
  meta.sha256 = '0'.repeat(64);
  h.near.files.delete(slot(id, 'out', 3));
  sent.repair();
  h.deliver(2);
  h.deliver(3);
  assert.ok(got.read()?.equals(data));
  sent.cleanup();
  assert.equal(h.near.files.size, 0);
});

import assert from 'node:assert/strict';
import { randomBytes, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import { generateDeviceIdentity, type DeviceIdentity } from '../packages/worker/src/pairing.ts';
import { renderHandshake } from '../packages/worker/src/render-handshake.ts';

const alice = generateDeviceIdentity();
const bob = generateDeviceIdentity();
const hubA = randomUUID();
const hubB = randomUUID();
const pub = (d: DeviceIdentity) => ({ deviceId: d.deviceId, publicKey: d.publicKey });
const newCode = () => randomBytes(6).toString('hex');
const FAILED = { message: 'Render handshake failed' };
const REJECTED = { message: 'Render message rejected' };
const BAD = { message: 'Invalid render handshake options' };

type Batch = { count: number; index: number };
const send = (code: string, batch?: Batch) =>
  renderHandshake({
    identity: alice,
    hub: hubA,
    joined: (h) => h === hubB,
    peer: pub(bob),
    sender: true,
    code,
    batch,
  });
const receive = (code: string, batch?: Batch) =>
  renderHandshake({
    identity: bob,
    hub: hubB,
    joined: (h) => h === hubA,
    peer: pub(alice),
    sender: false,
    code,
    batch,
  });

function pair(code: string, batch?: Batch) {
  const a = send(code, batch);
  const b = receive(code, batch);
  b.accept(a.hello());
  a.accept(b.hello());
  return { a, b };
}

/** Re-signs a changed hello with `signer`, as a device holding that key could. */
function forge(packet: string, signer: DeviceIdentity, change: (ad: Record<string, unknown>) => void) {
  const ad = JSON.parse(JSON.parse(packet).payload);
  change(ad);
  const payload = JSON.stringify(ad);
  const signature = sign(null, Buffer.from('hive/render/hello/v1\n' + payload), signer.privateKey);
  return JSON.stringify({ payload, signature: signature.toString('base64url') });
}

const purposeOf = (packet: string) => JSON.parse(JSON.parse(packet).payload).purpose;

test('every index of a batch is its own handshake under one code', () => {
  const code = newCode();
  const count = 5;
  const transfers = new Set<string>([send(code).transfer]);
  const keys = new Set<string>();
  for (let index = 0; index < count; index++) {
    const a = send(code, { count, index });
    const b = receive(code, { count, index });
    assert.match(a.transfer, /^[0-9a-f]{32}$/);
    assert.equal(a.transfer, b.transfer);
    const first = a.hello();
    assert.equal(purposeOf(first), 'render-batch');
    b.accept(first);
    a.accept(b.hello());
    transfers.add(a.transfer);
    keys.add(a.peerKey()).add(b.peerKey());
    for (const step of [1, 61, 62, 63]) {
      assert.deepEqual(b.open('out', step, a.seal('out', step, { index, step })), { index, step });
      assert.deepEqual(a.open('back', step, b.seal('back', step, { index, step })), { index, step });
    }
  }
  // The single trial and each index have distinct transfers and fresh channel keys.
  assert.equal(transfers.size, count + 1);
  assert.equal(keys.size, count * 2);
  // The count is part of the transfer too, as are the roles.
  assert.notEqual(send(code, { count: 2, index: 0 }).transfer, send(code, { count: 3, index: 0 }).transfer);
  assert.notEqual(send(code, { count: 1, index: 0 }).transfer, send(code).transfer);
});

test('a single trial keeps its transfer and purpose', () => {
  const code = newCode();
  const a = send(code);
  assert.equal(
    a.transfer,
    renderHandshake({
      identity: alice,
      hub: hubA,
      joined: () => true,
      peer: pub(bob),
      sender: true,
      code,
    }).transfer,
  );
  const packet = a.hello();
  const ad = JSON.parse(JSON.parse(packet).payload);
  assert.equal(ad.purpose, 'render-trial');
  assert.deepEqual(Object.keys(ad), [
    'purpose',
    'role',
    'from',
    'to',
    'transfer',
    'hub',
    'key',
    'echo',
    'at',
    'expires',
  ]);
  receive(code).accept(packet);
});

test('rejects malformed batches', () => {
  const code = newCode();
  const bad: unknown[] = [
    { count: 0, index: 0 },
    { count: 6, index: 0 },
    { count: -1, index: 0 },
    { count: 2.5, index: 0 },
    { count: NaN, index: 0 },
    { count: Infinity, index: 0 },
    { count: '3', index: 0 },
    { count: 3, index: 3 },
    { count: 3, index: -1 },
    { count: 3, index: 0.5 },
    { count: 3, index: NaN },
    { count: 3, index: '1' },
    { count: 1, index: 1 },
    { count: 3 },
    { index: 0 },
    { count: 3, index: 0, extra: 1 },
    {},
    null,
    [3, 0],
    'batch',
    3,
    true,
  ];
  for (const batch of bad) {
    assert.throws(() => send(code, batch as Batch), BAD, JSON.stringify(batch));
    assert.throws(() => receive(code, batch as Batch), BAD, JSON.stringify(batch));
  }
  for (const batch of [
    { count: 1, index: 0 },
    { count: 5, index: 0 },
    { count: 5, index: 4 },
  ])
    pair(code, batch);
});

test('hellos do not cross between a single trial and a batch', () => {
  const code = newCode();
  const single = send(code).hello();
  const batched = send(code, { count: 1, index: 0 }).hello();
  assert.throws(() => receive(code, { count: 1, index: 0 }).accept(single), FAILED);
  assert.throws(() => receive(code).accept(batched), FAILED);
  // The receiver's reply does not cross either, even echoing the right key.
  const a = send(code);
  const first = a.hello();
  const b = receive(code);
  b.accept(first);
  const reply = b.hello();
  const batchSender = send(code, { count: 1, index: 0 });
  batchSender.hello();
  assert.throws(() => batchSender.accept(reply), FAILED);
  a.accept(reply);
});

test('the signed purpose and the transfer are both checked', () => {
  const code = newCode();
  const batch = { count: 3, index: 1 };
  const single = send(code);
  const batched = send(code, batch);
  const singleHello = single.hello();
  const batchHello = batched.hello();
  // The peer itself re-signing one kind of hello for the other transfer still fails on purpose.
  assert.throws(
    () => receive(code, batch).accept(forge(singleHello, alice, (ad) => (ad.transfer = batched.transfer))),
    FAILED,
  );
  assert.throws(
    () => receive(code).accept(forge(batchHello, alice, (ad) => (ad.transfer = single.transfer))),
    FAILED,
  );
  // And the right purpose on the wrong transfer fails on the transfer.
  assert.throws(
    () => receive(code, batch).accept(forge(singleHello, alice, (ad) => (ad.purpose = 'render-batch'))),
    FAILED,
  );
  assert.throws(
    () => receive(code).accept(forge(batchHello, alice, (ad) => (ad.purpose = 'render-trial'))),
    FAILED,
  );
  assert.throws(
    () => receive(code, batch).accept(forge(batchHello, alice, (ad) => (ad.purpose = 'render'))),
    FAILED,
  );
  // Batch fields are not part of the hello: they ride in the transfer.
  assert.throws(() => receive(code, batch).accept(forge(batchHello, alice, (ad) => (ad.index = 1))), FAILED);
  receive(code, batch).accept(batchHello);
});

test('hellos do not cross between indexes or counts of a batch', () => {
  const code = newCode();
  const hello = send(code, { count: 3, index: 1 }).hello();
  for (const batch of [
    { count: 3, index: 0 },
    { count: 3, index: 2 },
    { count: 2, index: 1 },
    { count: 4, index: 1 },
    { count: 5, index: 1 },
  ])
    assert.throws(() => receive(code, batch).accept(hello), FAILED, JSON.stringify(batch));
  // Another code is another batch.
  assert.throws(() => receive(newCode(), { count: 3, index: 1 }).accept(hello), FAILED);
  // A recorded reply for one index does not answer the sender of another.
  const a1 = send(code, { count: 3, index: 1 });
  const b1 = receive(code, { count: 3, index: 1 });
  b1.accept(a1.hello());
  const reply = b1.hello();
  const a2 = send(code, { count: 3, index: 2 });
  a2.hello();
  assert.throws(() => a2.accept(reply), FAILED);
  // Nor a fresh sender of the same index.
  const again = send(code, { count: 3, index: 1 });
  again.hello();
  assert.throws(() => again.accept(reply), FAILED);
  a1.accept(reply);
  assert.throws(() => a1.accept(reply), FAILED);
});

test('control messages do not cross between indexes, counts or a single trial', () => {
  const code = newCode();
  const one = pair(code, { count: 3, index: 1 });
  const packet = one.a.seal('out', 61, { stop: true });
  const back = one.b.seal('back', 61, { ok: true });
  for (const other of [
    pair(code, { count: 3, index: 0 }),
    pair(code, { count: 3, index: 2 }),
    pair(code, { count: 4, index: 1 }),
    pair(code, { count: 3, index: 1 }),
    pair(code),
  ]) {
    assert.throws(() => other.b.open('out', 61, packet), REJECTED);
    assert.throws(() => other.a.open('back', 61, back), REJECTED);
    assert.throws(() => one.b.open('out', 61, other.a.seal('out', 61, { stop: true })), REJECTED);
  }
  // A batch step is not another step's packet either.
  for (const step of [1, 62, 63]) assert.throws(() => one.b.open('out', step, packet), REJECTED);
  assert.deepEqual(one.b.open('out', 61, packet), { stop: true });
  assert.deepEqual(one.a.open('back', 61, back), { ok: true });
});

import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import { generateDeviceIdentity, type DeviceIdentity } from '../packages/worker/src/pairing.ts';
import { renderHandshake } from '../packages/worker/src/render-handshake.ts';
import { sealPacket } from '../packages/worker/src/review-channel.ts';

const alice = generateDeviceIdentity();
const bob = generateDeviceIdentity();
const mallory = generateDeviceIdentity();
const hubA = randomUUID();
const hubB = randomUUID();
const pub = (d: DeviceIdentity) => ({ deviceId: d.deviceId, publicKey: d.publicKey });
const newCode = () => randomBytes(6).toString('hex');
const FAILED = { message: 'Render handshake failed' };
const NOT_READY = { message: 'Render channel is not ready' };
const REJECTED = { message: 'Render message rejected' };

type Extra = Partial<Parameters<typeof renderHandshake>[0]>;
const send = (code: string, extra: Extra = {}) =>
  renderHandshake({
    identity: alice,
    hub: hubA,
    joined: (h) => h === hubB,
    peer: pub(bob),
    sender: true,
    code,
    ...extra,
  });
const receive = (code: string, extra: Extra = {}) =>
  renderHandshake({
    identity: bob,
    hub: hubB,
    joined: (h) => h === hubA,
    peer: pub(alice),
    sender: false,
    code,
    ...extra,
  });

function pair(code = newCode()) {
  const a = send(code);
  const b = receive(code);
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

test('both sides derive the transfer, exchange keys and pass control messages', () => {
  const code = newCode();
  const a = send(code);
  const b = receive(code);
  assert.match(a.transfer, /^[0-9a-f]{32}$/);
  assert.equal(a.transfer, b.transfer);
  assert.notEqual(a.transfer, send(newCode()).transfer);
  // Roles are part of the transfer: the same pair and code the other way round differs.
  assert.notEqual(a.transfer, receive(code, { sender: true }).transfer);
  assert.throws(() => b.hello(), NOT_READY);
  assert.throws(() => a.peerKey(), NOT_READY);
  assert.throws(() => a.seal('out', 1, {}), NOT_READY);
  b.accept(a.hello());
  // The receiver has the key but has not answered yet.
  assert.throws(() => b.seal('back', 1, {}), NOT_READY);
  a.accept(b.hello());
  assert.notEqual(a.peerKey(), b.peerKey());
  assert.notEqual(a.privateKey, b.privateKey);
  for (const index of [1, 61, 62, 63]) {
    const body = { index, text: 'größe 🐝', nested: [1, null, true] };
    assert.deepEqual(b.open('out', index, a.seal('out', index, body)), body);
    assert.deepEqual(a.open('back', index, b.seal('back', index, body)), body);
  }
});

test('rejects bad options with one error', () => {
  const bad = { message: 'Invalid render handshake options' };
  assert.throws(() => send('ABCDEF012345'), bad);
  assert.throws(() => send('abc'), bad);
  assert.throws(() => send(newCode(), { hub: 'not-a-hub' }), bad);
  assert.throws(() => send(newCode(), { peer: pub(alice) }), bad);
  assert.throws(
    () => send(newCode(), { peer: { deviceId: bob.deviceId, publicKey: mallory.publicKey } }),
    bad,
  );
});

test('spoofed hellos fail', () => {
  const code = newCode();
  const a = send(code);
  const b = receive(code);
  const real = a.hello();
  // Another device, even a paired one, cannot speak as the sender.
  const other = renderHandshake({
    identity: mallory,
    hub: hubA,
    joined: () => true,
    peer: pub(bob),
    sender: true,
    code,
  });
  assert.throws(() => b.accept(other.hello()), FAILED);
  assert.throws(() => b.accept(forge(real, mallory, () => {})), FAILED);
  assert.throws(() => b.accept(forge(real, mallory, (ad) => (ad.from = alice.deviceId))), FAILED);
  // Every signed field is checked even under the right key.
  assert.throws(() => b.accept(forge(real, alice, (ad) => (ad.to = mallory.deviceId))), FAILED);
  assert.throws(() => b.accept(forge(real, alice, (ad) => (ad.hub = randomUUID()))), FAILED);
  assert.throws(() => b.accept(forge(real, alice, (ad) => (ad.role = 'receiver'))), FAILED);
  assert.throws(() => b.accept(forge(real, alice, (ad) => (ad.purpose = 'snippet'))), FAILED);
  assert.throws(() => b.accept(forge(real, alice, (ad) => (ad.transfer = 'f'.repeat(32)))), FAILED);
  assert.throws(
    () => b.accept(forge(real, alice, (ad) => (ad.expires = (ad.expires as number) + 1))),
    FAILED,
  );
  assert.throws(() => b.accept(forge(real, alice, (ad) => (ad.extra = 1))), FAILED);
  // A wrong code is a different transfer.
  assert.throws(() => receive(newCode()).accept(real), FAILED);
  // A hello signed under another domain is not a render hello.
  const payload = JSON.parse(real).payload;
  const snippet = sign(null, Buffer.from('hive/snippet/hello/v1\n' + payload), alice.privateKey);
  assert.throws(
    () => b.accept(JSON.stringify({ payload, signature: snippet.toString('base64url') })),
    FAILED,
  );
  for (const junk of ['', '{}', 'null', '[]', 'x'.repeat(4096)]) assert.throws(() => b.accept(junk), FAILED);
  b.accept(real);
});

test('tampered hellos fail', () => {
  const code = newCode();
  const a = send(code);
  const b = receive(code);
  const real = JSON.parse(a.hello());
  const evil = generateDeviceIdentity();
  const swapped = JSON.stringify({ ...real, payload: real.payload.replace(hubA, hubB) });
  assert.notEqual(swapped, JSON.stringify(real));
  assert.throws(() => b.accept(swapped), FAILED);
  const key = JSON.parse(real.payload).key;
  assert.throws(
    () => b.accept(JSON.stringify({ ...real, payload: real.payload.replace(key, evil.publicKey) })),
    FAILED,
  );
  const sig = real.signature.slice(0, -2) + (real.signature.endsWith('AA') ? 'BB' : 'AA');
  assert.throws(() => b.accept(JSON.stringify({ ...real, signature: sig })), FAILED);
  assert.throws(() => b.accept(JSON.stringify({ ...real, more: 1 })), FAILED);
});

test('replayed hellos fail', () => {
  const code = newCode();
  const a1 = send(code);
  const b1 = receive(code);
  b1.accept(a1.hello());
  const reply = b1.hello();
  a1.accept(reply);
  // Accepting twice cannot swap the channel key.
  assert.throws(() => a1.accept(reply), FAILED);
  // A recorded reply answers one sender key only, even for the same code.
  const a2 = send(code);
  a2.hello();
  assert.throws(() => a2.accept(reply), FAILED);
  // A sender that has not sent a hello has nothing to be answered.
  assert.throws(() => send(code).accept(reply), FAILED);
  // A recorded sender hello gives a receiver a channel only its real sender can use.
  const first = send(code);
  const recorded = first.hello();
  const b2 = receive(code);
  b2.accept(recorded);
  b2.hello();
  assert.throws(() => b2.open('out', 1, a1.seal('out', 1, { n: 1 })), REJECTED);
});

test('hellos expire after three minutes and must come from a joined hub', () => {
  let time = 1_000_000;
  const now = () => time;
  const code = newCode();
  const a = send(code, { now });
  const stale = a.hello();
  time += 179_999;
  receive(code, { now }).accept(stale);
  time += 1;
  assert.throws(() => receive(code, { now }).accept(stale), FAILED);
  // Far in the future is no better.
  time -= 180_000 + 180_001;
  assert.throws(() => receive(code, { now }).accept(stale), FAILED);
  time = 1_000_000;
  assert.throws(() => receive(code, { now, joined: () => false }).accept(stale), FAILED);
  // The sender checks the receiver's hub in turn.
  const strict = send(code, { now, joined: () => false });
  const b = receive(code, { now });
  b.accept(strict.hello());
  assert.throws(() => strict.accept(b.hello()), FAILED);
});

test('reflected packets fail', () => {
  const code = newCode();
  const a = send(code);
  const b = receive(code);
  const first = a.hello();
  // A device never accepts its own hello.
  assert.throws(() => a.accept(first), FAILED);
  b.accept(first);
  const reply = b.hello();
  assert.throws(() => b.accept(reply), FAILED);
  a.accept(reply);
  const packet = a.seal('out', 1, { n: 1 });
  // Our own packet does not open as the peer's, on either lane.
  assert.throws(() => a.open('back', 1, packet), REJECTED);
  assert.throws(() => a.open('out', 1, packet), REJECTED);
  assert.deepEqual(b.open('out', 1, packet), { n: 1 });
});

test('control messages are bound to lane, step, transfer and session', () => {
  const { a, b } = pair();
  const packet = a.seal('out', 61, { stop: true });
  assert.throws(() => a.seal('back', 61, {}), REJECTED);
  assert.throws(() => b.seal('out', 61, {}), REJECTED);
  assert.throws(() => b.open('back', 61, packet), REJECTED);
  for (const index of [1, 62, 63]) assert.throws(() => b.open('out', index, packet), REJECTED);
  for (const index of [0, 2, 60, 64, -1, 1.5, NaN]) {
    assert.throws(() => a.seal('out', index, {}), REJECTED);
    assert.throws(() => b.open('out', index, packet), REJECTED);
  }
  assert.throws(() => a.seal('side' as 'out', 1, {}), REJECTED);
  assert.throws(() => b.open('side' as 'out', 61, packet), REJECTED);
  // Another transfer between the same devices has other keys and another slot.
  const next = pair();
  assert.throws(() => next.b.open('out', 61, packet), REJECTED);
  const dot = packet.lastIndexOf('.') + 5;
  const flipped = packet.slice(0, dot) + (packet[dot] === 'A' ? 'B' : 'A') + packet.slice(dot + 1);
  assert.throws(() => b.open('out', 61, flipped), REJECTED);
  for (const junk of ['', 'hrc1.x.y', packet + 'A', null as unknown as string])
    assert.throws(() => b.open('out', 61, junk), REJECTED);
  assert.deepEqual(b.open('out', 61, packet), { stop: true });
});

test('a packet with the right channel keys still needs the device signature and domain', () => {
  const code = newCode();
  const a = send(code);
  const b = receive(code);
  b.accept(a.hello());
  a.accept(b.hello());
  const lane = 'out';
  const index = 1;
  const slot = createHash('sha256')
    .update(JSON.stringify(['hive-render-control-v1', a.transfer, lane, index]))
    .digest('hex')
    .slice(0, 32);
  const payload = JSON.stringify({ transfer: a.transfer, lane, index, body: '{"n":1}' });
  const wrap = (signer: DeviceIdentity, domain: string) =>
    sealPacket(a.privateKey, a.peerKey(), slot, {
      payload,
      signature: sign(null, Buffer.from(domain + payload), signer.privateKey).toString('base64url'),
    });
  assert.deepEqual(b.open(lane, index, wrap(alice, 'hive/render/control/v1\n')), { n: 1 });
  assert.throws(() => b.open(lane, index, wrap(mallory, 'hive/render/control/v1\n')), REJECTED);
  assert.throws(() => b.open(lane, index, wrap(alice, 'hive/render/hello/v1\n')), REJECTED);
  assert.throws(() => b.open(lane, index, wrap(alice, '')), REJECTED);
  // The signed step must match the slot it arrived in.
  const moved = JSON.stringify({ transfer: a.transfer, lane, index: 63, body: '{}' });
  const packet = sealPacket(a.privateKey, a.peerKey(), slot, {
    payload: moved,
    signature: sign(null, Buffer.from('hive/render/control/v1\n' + moved), alice.privateKey).toString(
      'base64url',
    ),
  });
  assert.throws(() => b.open(lane, index, packet), REJECTED);
});

test('control bodies are JSON of at most 4096 bytes', () => {
  const { a, b } = pair();
  const fits = 'x'.repeat(4094);
  assert.equal(b.open('out', 1, a.seal('out', 1, fits)), fits);
  assert.throws(() => a.seal('out', 1, 'x'.repeat(4095)), REJECTED);
  // Bytes, not characters.
  assert.throws(() => a.seal('out', 1, 'é'.repeat(2048)), REJECTED);
  assert.throws(() => a.seal('out', 1, undefined), REJECTED);
  assert.throws(() => a.seal('out', 1, () => 1), REJECTED);
  assert.throws(() => a.seal('out', 1, 1n), REJECTED);
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  assert.throws(() => a.seal('out', 1, loop), REJECTED);
  assert.equal(b.open('out', 1, a.seal('out', 1, null)), null);
});

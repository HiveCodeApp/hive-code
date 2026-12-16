import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import { generateDeviceIdentity, type DeviceIdentity } from '../packages/worker/src/pairing.ts';
import { renderHandshake } from '../packages/worker/src/render-handshake.ts';
import { sealPacket } from '../packages/worker/src/review-channel.ts';
import { TASK_MAX_BODY, taskChannel } from '../packages/worker/src/task-channel.ts';

const alice = generateDeviceIdentity();
const bob = generateDeviceIdentity();
const mallory = generateDeviceIdentity();
const hubA = randomUUID();
const hubB = randomUUID();
const pub = (d: DeviceIdentity) => ({ deviceId: d.deviceId, publicKey: d.publicKey });
const newCode = () => randomBytes(6).toString('hex');
const OPTIONS = { message: 'Invalid task channel options' };
const FAILED = { message: 'Task channel handshake failed' };
const NOT_READY = { message: 'Task channel is not ready' };
const REJECTED = { message: 'Task message rejected' };

type Options = Parameters<typeof taskChannel>[0];
const senderOf = (code: string, extra: Partial<Options> = {}): Options => ({
  identity: alice,
  hub: hubA,
  joined: (h) => h === hubB,
  peer: pub(bob),
  sender: true,
  code,
  ...extra,
});
const workerOf = (code: string, extra: Partial<Options> = {}): Options => ({
  identity: bob,
  hub: hubB,
  joined: (h) => h === hubA,
  peer: pub(alice),
  sender: false,
  code,
  ...extra,
});
const send = (code: string, extra?: Partial<Options>) => taskChannel(senderOf(code, extra));
const work = (code: string, extra?: Partial<Options>) => taskChannel(workerOf(code, extra));

function pair(code = newCode()) {
  const a = send(code);
  const b = work(code);
  b.accept(a.hello());
  a.accept(b.hello());
  return { a, b };
}

/** Re-signs a changed hello with `signer`, as a device holding that key could. */
function forge(packet: string, signer: DeviceIdentity, change: (ad: Record<string, unknown>) => void) {
  const ad = JSON.parse(JSON.parse(packet).payload);
  change(ad);
  const payload = JSON.stringify(ad);
  const signature = sign(null, Buffer.from('hive/task/hello/v1\n' + payload), signer.privateKey);
  return JSON.stringify({ payload, signature: signature.toString('base64url') });
}

/** Flips one character in the sealed part of a packet. */
function flip(packet: string) {
  const at = packet.length - 10;
  return packet.slice(0, at) + (packet[at] === 'A' ? 'B' : 'A') + packet.slice(at + 1);
}

test('the sender starts, the worker replies and tasks pass both ways', () => {
  const code = newCode();
  const a = send(code);
  const b = work(code);
  assert.match(a.transfer, /^[0-9a-f]{32}$/);
  assert.equal(a.transfer, b.transfer);
  assert.notEqual(a.transfer, send(newCode()).transfer);
  // The worker has no hello until it has accepted the sender's.
  assert.throws(() => b.hello(), NOT_READY);
  assert.throws(() => a.seal('out', 1, {}), NOT_READY);
  assert.throws(() => a.accept('{}'), FAILED);
  const hello = a.hello();
  assert.equal(JSON.parse(JSON.parse(hello).payload).purpose, 'project-task');
  b.accept(hello);
  assert.throws(() => b.open('out', 1, 'x'), NOT_READY);
  a.accept(b.hello());
  assert.equal(a.peerKey().length, 43);

  const task = { prompt: 'héllo "world"\n', files: ['a.ts'] };
  assert.deepEqual(b.open('out', 1, a.seal('out', 1, task)), task);
  assert.deepEqual(a.open('back', 1, b.seal('back', 1, { ok: true })), { ok: true });
  assert.deepEqual(b.open('out', 63, a.seal('out', 63, null)), null);
});

test('each side seals only its own lane and opens only the other', () => {
  const { a, b } = pair();
  assert.throws(() => a.seal('back', 1, {}), REJECTED);
  assert.throws(() => b.seal('out', 1, {}), REJECTED);
  const out = a.seal('out', 2, { n: 2 });
  const back = b.seal('back', 2, { n: 2 });
  assert.throws(() => a.open('out', 2, out), REJECTED);
  assert.throws(() => b.open('back', 2, back), REJECTED);
  // A packet opens only at its own index and never as the other lane.
  assert.throws(() => b.open('out', 3, out), REJECTED);
  assert.throws(() => a.open('back', 2, out), REJECTED);
  assert.throws(() => b.open('sideways' as 'out', 2, out), REJECTED);
});

test('control indices are 1 to 63', () => {
  const { a, b } = pair();
  for (const index of [1, 2, 31, 62, 63])
    assert.deepEqual(b.open('out', index, a.seal('out', index, { index })), { index });
  const good = a.seal('out', 1, {});
  for (const index of [0, -1, 64, 1.5, NaN, Infinity, '1' as unknown as number]) {
    assert.throws(() => a.seal('out', index, {}), REJECTED);
    assert.throws(() => b.open('out', index, good), REJECTED);
  }
});

test('a body is capped at 192 KiB of UTF-8', () => {
  const { a, b } = pair();
  assert.equal(TASK_MAX_BODY, 192 * 1024);
  // The JSON text of a string is the string plus two quotes.
  const largest = 'x'.repeat(TASK_MAX_BODY - 2);
  assert.equal(b.open('out', 1, a.seal('out', 1, largest)), largest);
  assert.throws(() => a.seal('out', 1, largest + 'x'), REJECTED);
  // Bytes count, not characters: 'é' is two.
  const wide = 'é'.repeat(TASK_MAX_BODY / 2 - 1);
  assert.equal(a.open('back', 1, b.seal('back', 1, wide)), wide);
  assert.throws(() => b.seal('back', 1, wide + 'é'), REJECTED);
  // A 32k-character prompt of the widest characters still fits.
  const prompt = { prompt: '€'.repeat(32_000) };
  assert.deepEqual(b.open('out', 2, a.seal('out', 2, prompt)), prompt);
  assert.throws(() => a.seal('out', 1, undefined), REJECTED);
  assert.throws(() => a.seal('out', 1, 1n), REJECTED);
});

test('tampered and foreign packets are refused', () => {
  const { a, b } = pair();
  const packet = a.seal('out', 1, { prompt: 'p' });
  assert.throws(() => b.open('out', 1, flip(packet)), REJECTED);
  assert.throws(() => b.open('out', 1, packet + 'A'), REJECTED);
  assert.throws(() => b.open('out', 1, packet.slice(0, -4)), REJECTED);
  assert.throws(() => b.open('out', 1, ''), REJECTED);
  assert.throws(() => b.open('out', 1, 42 as unknown as string), REJECTED);
  assert.deepEqual(b.open('out', 1, packet), { prompt: 'p' });
  // Another session under the same code has other channel keys.
  const other = pair();
  assert.throws(() => other.b.open('out', 1, packet), REJECTED);
});

test('a tampered or re-signed hello is refused', () => {
  const code = newCode();
  const hello = send(code).hello();
  const parsed = JSON.parse(hello);
  assert.throws(
    () => work(code).accept(JSON.stringify({ ...parsed, payload: parsed.payload.replace(hubA, hubB) })),
    FAILED,
  );
  assert.throws(() => work(code).accept(JSON.stringify({ ...parsed, extra: 1 })), FAILED);
  assert.throws(() => work(code).accept(hello.slice(1)), FAILED);
  // Mallory copies the hello and signs it with her own key.
  assert.throws(() => work(code).accept(forge(hello, mallory, () => {})), FAILED);
  // Alice herself cannot change what the hello binds.
  for (const change of [
    (ad: Record<string, unknown>) => (ad.purpose = 'render-trial'),
    (ad: Record<string, unknown>) => (ad.role = 'receiver'),
    (ad: Record<string, unknown>) => (ad.to = mallory.deviceId),
    (ad: Record<string, unknown>) => (ad.transfer = 'f'.repeat(32)),
    (ad: Record<string, unknown>) => (ad.hub = randomUUID()),
    (ad: Record<string, unknown>) => (ad.expires = (ad.expires as number) + 1),
    (ad: Record<string, unknown>) => (ad.echo = ad.key),
  ])
    assert.throws(() => work(code).accept(forge(hello, alice, change)), FAILED);
  work(code).accept(forge(hello, alice, () => {}));
});

test('the wrong identity, peer or code gets no channel', () => {
  const code = newCode();
  const hello = send(code).hello();
  // The worker expects Alice; Mallory's own valid hello is not hers.
  const hers = taskChannel(senderOf(code, { identity: mallory })).hello();
  assert.throws(() => work(code).accept(hers), FAILED);
  // A worker that trusts Mallory as the peer refuses Alice's hello.
  assert.throws(() => work(code, { peer: pub(mallory) }).accept(hello), FAILED);
  // Alice's hello was addressed to Bob, not to Mallory.
  assert.throws(() => taskChannel(workerOf(code, { identity: mallory })).accept(hello), FAILED);
  assert.throws(() => work(newCode()).accept(hello), FAILED);
  assert.throws(() => work(code, { joined: () => false }).accept(hello), FAILED);

  // The worker's reply must echo this sender's fresh key.
  const a = send(code);
  const b = work(code);
  b.accept(a.hello());
  const reply = b.hello();
  const later = send(code);
  later.hello();
  assert.throws(() => later.accept(reply), FAILED);
  a.accept(reply);
  assert.throws(() => a.accept(reply), FAILED);
});

test('a control message must carry the peer signature under the task domain', () => {
  const { a, b } = pair();
  const slot = createHash('sha256')
    .update(JSON.stringify(['hive-task-control-v1', a.transfer, 'out', 1]))
    .digest('hex')
    .slice(0, 32);
  // Seals with the sender's real channel key, so only the signed content is in question.
  const craft = (signer: DeviceIdentity, domain: string, fields: Record<string, unknown> = {}) => {
    const payload = JSON.stringify({ transfer: a.transfer, lane: 'out', index: 1, body: '{}', ...fields });
    const signature = sign(null, Buffer.from(domain + payload), signer.privateKey).toString('base64url');
    return sealPacket(a.privateKey, a.peerKey(), slot, { payload, signature });
  };
  const DOMAIN = 'hive/task/control/v1\n';
  assert.deepEqual(b.open('out', 1, craft(alice, DOMAIN)), {});
  assert.throws(() => b.open('out', 1, craft(mallory, DOMAIN)), REJECTED);
  assert.throws(() => b.open('out', 1, craft(bob, DOMAIN)), REJECTED);
  assert.throws(() => b.open('out', 1, craft(alice, 'hive/render/control/v1\n')), REJECTED);
  // Signed fields must match the slot the packet arrived in.
  assert.throws(() => b.open('out', 1, craft(alice, DOMAIN, { index: 2 })), REJECTED);
  assert.throws(() => b.open('out', 1, craft(alice, DOMAIN, { lane: 'back' })), REJECTED);
  assert.throws(() => b.open('out', 1, craft(alice, DOMAIN, { transfer: 'f'.repeat(32) })), REJECTED);
  assert.throws(() => b.open('out', 1, craft(alice, DOMAIN, { extra: 1 })), REJECTED);
  assert.throws(() => b.open('out', 1, craft(alice, DOMAIN, { body: '{' })), REJECTED);
  // The cap holds on open too, whatever the sender's code allowed.
  const edge = JSON.stringify('x'.repeat(TASK_MAX_BODY - 2));
  assert.equal(b.open('out', 1, craft(alice, DOMAIN, { body: edge })), 'x'.repeat(TASK_MAX_BODY - 2));
  const over = JSON.stringify('x'.repeat(TASK_MAX_BODY - 1));
  assert.throws(() => b.open('out', 1, craft(alice, DOMAIN, { body: over })), REJECTED);
});

test('a hello expires and options are checked', () => {
  const code = newCode();
  let time = 1_000_000;
  const hello = send(code, { now: () => time }).hello();
  time += 180_000;
  assert.throws(() => work(code, { now: () => time }).accept(hello), FAILED);
  work(code, { now: () => time - 1 }).accept(hello);
  assert.throws(() => work(code, { now: () => 1_000_000 - 180_001 }).accept(hello), FAILED);

  for (const bad of ['', 'ABCDEF012345', '0123456789a', '0123456789abc', 'g'.repeat(12)])
    assert.throws(() => send(bad), OPTIONS);
  assert.throws(() => send(code, { hub: 'hub' }), OPTIONS);
  assert.throws(() => send(code, { peer: pub(alice) }), OPTIONS);
  assert.throws(
    () => send(code, { peer: { deviceId: bob.deviceId, publicKey: mallory.publicKey } }),
    OPTIONS,
  );
  assert.throws(() => send(code, { sender: 1 as unknown as boolean }), OPTIONS);
});

test('nothing crosses between a task and a render trial or batch', () => {
  const code = newCode();
  const batch = { count: 2, index: 0 };
  const task = send(code);
  const taskWorker = work(code);
  const trial = renderHandshake(senderOf(code));
  const trialReceiver = renderHandshake(workerOf(code));
  const batchSender = renderHandshake({ ...senderOf(code), batch });
  const batchReceiver = renderHandshake({ ...workerOf(code), batch });
  assert.equal(new Set([task.transfer, trial.transfer, batchSender.transfer]).size, 3);

  // Hellos: same devices, hub and code, different purpose.
  const taskHello = task.hello();
  const trialHello = trial.hello();
  const batchHello = batchSender.hello();
  const RENDER_FAILED = { message: 'Render handshake failed' };
  assert.throws(() => trialReceiver.accept(taskHello), RENDER_FAILED);
  assert.throws(() => batchReceiver.accept(taskHello), RENDER_FAILED);
  assert.throws(() => taskWorker.accept(trialHello), FAILED);
  assert.throws(() => taskWorker.accept(batchHello), FAILED);
  // The task hello's exact payload, signed by Alice under the render domain, is still refused.
  const { payload } = JSON.parse(taskHello);
  const signature = sign(null, Buffer.from('hive/render/hello/v1\n' + payload), alice.privateKey);
  assert.throws(
    () => taskWorker.accept(JSON.stringify({ payload, signature: signature.toString('base64url') })),
    FAILED,
  );

  taskWorker.accept(taskHello);
  trialReceiver.accept(trialHello);
  const trialReply = trialReceiver.hello();
  assert.throws(() => task.accept(trialReply), FAILED);
  const taskReply = taskWorker.hello();
  assert.throws(() => trial.accept(taskReply), RENDER_FAILED);
  trial.accept(trialReply);
  task.accept(taskReply);

  // Controls: index 1 is valid in both, yet neither opens the other's.
  const taskPacket = task.seal('out', 1, { a: 1 });
  const trialPacket = trial.seal('out', 1, { a: 1 });
  assert.throws(() => trialReceiver.open('out', 1, taskPacket), { message: 'Render message rejected' });
  assert.throws(() => taskWorker.open('out', 1, trialPacket), REJECTED);
  assert.deepEqual(taskWorker.open('out', 1, taskPacket), { a: 1 });
  assert.deepEqual(trialReceiver.open('out', 1, trialPacket), { a: 1 });

  // The render channel keeps its own smaller bounds and slots.
  const RENDER_REJECTED = { message: 'Render message rejected' };
  assert.throws(() => trial.seal('out', 2, {}), RENDER_REJECTED);
  assert.throws(() => trial.seal('out', 1, 'x'.repeat(4095)), RENDER_REJECTED);
  assert.equal(trialReceiver.open('out', 61, trial.seal('out', 61, 'x'.repeat(4094))), 'x'.repeat(4094));
  assert.deepEqual(taskWorker.open('out', 2, task.seal('out', 2, 'x'.repeat(4095))), 'x'.repeat(4095));
});

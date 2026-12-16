import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openPhones, PhoneFault } from '../apps/server/src/phones.ts';
import { phoneTranscription } from '../apps/server/src/phone-transcription.ts';
import type { PhoneRole } from '../apps/server/src/phone-trust.ts';
import type { PhoneSnapshot } from '../packages/contracts/src/phone.ts';
import { Engine } from '../packages/core/src/engine.ts';

const sample = Buffer.from([1, 2, 3, 4]).toString('base64');
const text = 'Review the release notes.';
const chunk = (offer: string, index = 0, final = false, audio = sample) => ({
  kind: 'voice' as const,
  offer,
  index,
  final,
  audio,
});
const refused = (request: Promise<unknown>) => assert.rejects(request, PhoneFault);

// Only a valid final chunk may wait for the host. Check every other response
// after signing, without waiting for a real recording or a session timeout.
function immediate<T>(request: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const deadline = setImmediate(() => reject(Error('Phone request was left pending.')));
    request.then(resolve, reject).finally(() => clearImmediate(deadline));
  });
}

function fixture(ctx: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-phone-transcription-'));
  const engine = new Engine({
    db: ':memory:',
    cwd,
    available: ['demo'],
    blocked: () => null,
    run: async () => assert.fail('Transcription must never dispatch a task.'),
  });
  let draining = false;
  let closed = false;
  const phones = openPhones({
    cwd,
    projects: () => [
      { id: 'scratch', name: 'Demo', engine, isolable: async () => false, view: () => undefined },
    ],
    available: ['demo'],
    accounts: () => [],
    permission: () => 'ask',
    draining: () => draining,
    isolationEnabled: () => false,
  });
  async function close() {
    if (!closed) {
      closed = true;
      await phones.close();
    }
  }
  ctx.after(async () => {
    await close();
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const owner = (action?: unknown) => phones.owner('/phone', action);
  const host = async (action: unknown) => (await phones.voice(action)) as { offer?: string; audio?: string };
  async function offer(phone: string) {
    const ticket = randomUUID();
    const { offer } = await host({ kind: 'offer', phone, ticket });
    assert.ok(offer);
    assert.match(offer, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(offer, ticket);
    return { ticket, offer };
  }
  async function pair(role: PhoneRole = 'control') {
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url');
    const { invite } = owner({ kind: 'invite', role });
    const { id, audience } = (await phones.remote('/api/phone/join', {
      name: 'Phone',
      code: invite!.code,
      publicKey,
    })) as { id: string; audience: string };
    owner({ kind: 'approve', id, role, createdAt: owner().pending!.createdAt });
    async function start(action: unknown, signal?: AbortSignal) {
      const { nonce } = (await phones.remote('/api/phone/challenge', { id, audience })) as { nonce: string };
      const body = JSON.stringify(action);
      const payload = JSON.stringify(['hive/phone/v1', audience, id, nonce, body]);
      const bytes = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        keys.privateKey,
        new TextEncoder().encode(payload),
      );
      const packet = { id, audience, nonce, body, signature: Buffer.from(bytes).toString('base64url') };
      // Keep the final request open while the owner takes and transcribes the audio.
      return { response: phones.remote('/api/phone/request', packet, signal) };
    }
    const send = async (action: unknown) => immediate((await start(action)).response);
    const state = async (cursor?: string) => (await send({ kind: 'state', cursor })) as PhoneSnapshot;
    return { id, start, send, state };
  }
  return {
    engine,
    owner,
    host,
    offer,
    pair,
    close,
    drain() {
      draining = true;
      phones.stopVoice();
    },
  };
}

test('only the selected controller sees the offer, and only the owner receives joined audio once', async (ctx) => {
  const f = fixture(ctx);
  const phone = await f.pair();
  const other = await f.pair();
  const watch = await f.pair('watch');
  const before = await phone.state();
  assert.equal(before.voice, undefined);
  await refused(f.offer(watch.id));
  const { ticket, offer } = await f.offer(phone.id);
  await refused(f.offer(other.id));
  const offered = await phone.state(before.cursor);
  assert.equal(offered.voice, offer);
  assert.ok(!JSON.stringify(offered).includes(ticket));
  assert.equal((await other.state()).voice, undefined);
  assert.equal((await watch.state()).voice, undefined);
  await refused(watch.send(chunk(offer)));
  await refused(other.send(chunk(offer)));
  await refused(phone.send({ kind: 'take', ticket }));
  await refused(f.host({ kind: 'cancel', ticket: randomUUID() }));
  assert.deepEqual(await f.host({ kind: 'take', ticket }), {});
  assert.deepEqual(await phone.send(chunk(offer)), {});
  assert.equal((await phone.state()).voice, undefined);
  assert.deepEqual(await f.host({ kind: 'take', ticket }), {});
  const end = Buffer.from([5, 6]).toString('base64');
  const { response } = await phone.start(chunk(offer, 1, true, end));
  let delivered = false;
  void response.then(
    () => (delivered = true),
    () => (delivered = true),
  );
  await refused(phone.send(chunk(offer, 1, true, end)));
  await refused(f.host({ kind: 'take', ticket: randomUUID() }));
  await refused(f.host({ kind: 'finish', ticket, text }));
  const audio = Buffer.from([1, 2, 3, 4, 5, 6]).toString('base64');
  assert.deepEqual(await f.host({ kind: 'take', ticket }), { audio });
  await refused(f.host({ kind: 'take', ticket }));
  await refused(f.host({ kind: 'finish', ticket: randomUUID(), text }));
  await refused(f.host({ kind: 'finish', ticket, text: ' ' }));
  assert.equal(delivered, false);
  assert.deepEqual(await f.host({ kind: 'finish', ticket, text }), {});
  assert.deepEqual(await immediate(response), { text });
  await refused(f.host({ kind: 'finish', ticket, text }));
  await refused(f.host({ kind: 'take', ticket }));
  await refused(phone.send(chunk(offer)));
  const after = await phone.state(offered.cursor);
  assert.equal(after.voice, undefined);
  assert.ok(after.cursor);
  const state = JSON.stringify([after, f.owner(), f.engine.list]);
  for (const value of [ticket, offer, audio, text]) assert.ok(!state.includes(value));
  assert.equal(f.engine.revision, 0);
});

test('signed chunks require canonical base64, aligned PCM samples and strictly increasing indexes', async (ctx) => {
  const f = fixture(ctx);
  const phone = await f.pair();
  const { offer, ticket } = await f.offer(phone.id);
  for (const audio of [
    '',
    '!!!!',
    'YWI',
    'YWI=\n',
    'YWJ=', // Same decoded bytes as YWI=, with nonzero unused bits.
    'YQ==',
    'AQID',
    Buffer.alloc(90002).toString('base64'),
  ])
    await refused(phone.send(chunk(offer, 0, false, audio)));
  for (const index of [-1, 0.5, 1, 8]) await refused(phone.send(chunk(offer, index)));
  await refused(phone.send(chunk(randomUUID())));
  await refused(phone.send({ ...chunk(offer), text }));
  assert.deepEqual(await phone.send(chunk(offer)), {});
  await refused(phone.send(chunk(offer)));
  await refused(phone.send(chunk(offer, 2)));
  assert.deepEqual(await f.host({ kind: 'take', ticket }), {});
  assert.deepEqual(await f.host({ kind: 'cancel', ticket }), {});
  await refused(f.host({ kind: 'cancel', ticket }));
  await refused(phone.send(chunk(offer, 1, true)));
});

test('eight chunks can cover twenty seconds of mono PCM16 at 16 kHz, but never one more sample', async (ctx) => {
  const f = fixture(ctx);
  const phone = await f.pair();
  const full = Buffer.alloc(90_000, 1).toString('base64');
  assert.equal(full.length, 120_000);
  for (const last of [10_000, 10_002]) {
    const { ticket, offer } = await f.offer(phone.id);
    for (let index = 0; index < 7; index++)
      assert.deepEqual(await phone.send(chunk(offer, index, false, full)), {});
    await refused(phone.send(chunk(offer, 7, false)));
    const final = chunk(offer, 7, true, Buffer.alloc(last, 2).toString('base64'));
    if (last > 10_000) {
      await refused(phone.send(final));
      continue;
    }
    const { response } = await phone.start(final);
    const { audio } = await f.host({ kind: 'take', ticket });
    assert.ok(audio);
    const pcm = Buffer.from(audio, 'base64');
    assert.equal(pcm.length, 640_000);
    assert.equal(pcm[629_999], 1);
    assert.equal(pcm[630_000], 2);
    await f.host({ kind: 'finish', ticket, text });
    assert.deepEqual(await immediate(response), { text });
  }
});

test('only the selected controller can discard a partial upload, even with a delayed request', async (ctx) => {
  const f = fixture(ctx);
  const phone = await f.pair();
  const other = await f.pair();
  const watch = await f.pair('watch');
  const { ticket, offer } = await f.offer(phone.id);
  const discard = { kind: 'discardVoice', offer };
  assert.deepEqual(await phone.send(chunk(offer)), {});
  await refused(watch.send(discard));
  await refused(other.send(discard));
  await refused(phone.send({ ...discard, offer: randomUUID() }));
  assert.deepEqual(await f.host({ kind: 'take', ticket }), {});
  assert.deepEqual(await phone.send(discard), {});
  await refused(f.host({ kind: 'take', ticket }));
  await refused(phone.send(chunk(offer, 1, true)));
  const next = await f.offer(phone.id);
  await refused(phone.send(discard));
  assert.equal((await phone.state()).voice, next.offer);
  // The discard can also overtake a delayed first chunk.
  assert.deepEqual(await phone.send({ kind: 'discardVoice', offer: next.offer }), {});
  await refused(phone.send(chunk(next.offer)));
  const disconnected = await f.offer(phone.id);
  await phone.send(chunk(disconnected.offer));
  const aborted = await phone.start(chunk(disconnected.offer, 1), AbortSignal.abort());
  await refused(immediate(aborted.response));
  await refused(f.host({ kind: 'take', ticket: disconnected.ticket }));
  assert.equal(f.engine.revision, 0);
});

test('only upload progress extends the 15-second partial recording deadline', async (ctx) => {
  let now = 0;
  const phone = 'a'.repeat(43);
  const ticket = randomUUID();
  const bridge = phoneTranscription(
    (id) => id === phone,
    (status) => {
      throw new PhoneFault(status);
    },
    () => now,
  );
  ctx.after(() => bridge.stop());
  bridge.owner({ kind: 'offer', phone, ticket });
  const offer = bridge.offered(phone);
  assert.ok(offer);
  const poll = () => bridge.owner({ kind: 'take', ticket });
  await bridge.upload(phone, chunk(offer));
  now = 10_000;
  assert.deepEqual(poll(), {});
  now = 14_000;
  await bridge.upload(phone, chunk(offer, 1));
  now = 20_000;
  assert.deepEqual(poll(), {});
  now = 28_999;
  assert.deepEqual(poll(), {});
  now++;
  assert.throws(poll, PhoneFault);
  await refused(bridge.upload(phone, chunk(offer, 2, true)));
  bridge.owner({ kind: 'offer', phone, ticket: randomUUID() });
  assert.ok(bridge.offered(phone));
});

test('aborting a pending upload discards the audio and frees the offer', async (ctx) => {
  const f = fixture(ctx);
  const phone = await f.pair();
  const { ticket, offer } = await f.offer(phone.id);
  const controller = new AbortController();
  const { response } = await phone.start(chunk(offer, 0, true), controller.signal);
  controller.abort();
  await refused(immediate(response));
  await refused(f.host({ kind: 'take', ticket }));
  const fresh = await f.offer(phone.id);
  assert.notEqual(fresh.offer, offer);
  await refused(phone.send(chunk(offer)));
  assert.equal((await phone.state()).voice, fresh.offer);
});

for (const stop of ['cancel', 'discardVoice', 'revoke', 'drain', 'close'] as const)
  test(stop + ' prevents delivery even after the owner took the audio', async (ctx) => {
    const f = fixture(ctx);
    const phone = await f.pair();
    const { ticket, offer } = await f.offer(phone.id);
    const { response } = await phone.start(chunk(offer, 0, true));
    assert.deepEqual(await f.host({ kind: 'take', ticket }), { audio: sample });
    // Signing a phone discard can span several event-loop turns. Attach the
    // rejection handler now and check prompt settlement after dispatch.
    const dropped = refused(response);
    if (stop === 'cancel') assert.deepEqual(await f.host({ kind: 'cancel', ticket }), {});
    if (stop === 'discardVoice') assert.deepEqual(await phone.send({ kind: 'discardVoice', offer }), {});
    if (stop === 'revoke') f.owner({ kind: 'revoke', id: phone.id });
    if (stop === 'drain') f.drain();
    if (stop === 'close') await f.close();
    await refused(f.host({ kind: 'finish', ticket, text }));
    await immediate(dropped);
    if (stop !== 'close' && stop !== 'revoke') assert.equal((await phone.state()).voice, undefined);
  });

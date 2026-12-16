import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import type { PhoneDevice, PhoneRole } from '../apps/server/src/phone-trust.ts';
import { serve } from '../apps/server/src/server.ts';
import type { PhoneSnapshot } from '../packages/contracts/src/phone.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

type WorkerState = {
  loads: string[];
  samples: number[][];
  terminated: number;
  microphones: number;
  reply(text: string): void;
};
const root = mkdtempSync(join(tmpdir(), 'hive-voice-offer-'));
const shots = process.env.HIVE_PHONE_SHOTS;
let server: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
try {
  const app = await serve({
    cwd: root,
    db: ':memory:',
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  server = app;
  const { origin } = app;
  const session = app.createSession();
  const api = (path: string, data?: unknown) =>
    fetch(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        origin,
        'content-type': 'application/json',
        ...(path === 'phones' && { cookie: 'hive=' + session }),
      },
      body: JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
  async function read<T>(response: Promise<Response>): Promise<T> {
    const result = await response;
    assert.equal(result.status, 200, new URL(result.url).pathname);
    return result.json();
  }
  // Only the owner sees /api/phones. Each synthetic phone uses a separate
  // non-exportable signing key and the real companion endpoints.
  async function pair(name: string, role: PhoneRole) {
    const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url');
    const { invite } = await read<{ invite: { code: string } }>(api('phones', { kind: 'invite', role }));
    const { id, audience } = await read<{ id: string; audience: string }>(
      api('phone/join', {
        name,
        code: invite.code,
        publicKey,
      }),
    );
    const { pending } = await read<{ pending: PhoneDevice }>(api('phones'));
    assert.ok(pending.id === id && pending.role === role);
    await read(api('phones', { kind: 'approve', id, role, createdAt: pending.createdAt }));
    const send = async (action: object) => {
      const { nonce } = await read<{ nonce: string }>(api('phone/challenge', { id, audience }));
      const body = JSON.stringify(action);
      const payload = JSON.stringify(['hive/phone/v1', audience, id, nonce, body]);
      const bytes = await crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        keys.privateKey,
        new TextEncoder().encode(payload),
      );
      return api('phone/request', {
        id,
        audience,
        nonce,
        body,
        signature: Buffer.from(bytes).toString('base64url'),
      });
    };
    const offer = async () => (await read<PhoneSnapshot>(send({ kind: 'state' }))).voice;
    return { name, offer, send };
  }

  const watch = await pair('Read only', 'watch');
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({
    viewport: { width: 1260, height: 900 },
    locale: 'en-US',
    reducedMotion: 'reduce',
  });
  const issues: string[] = [];
  const actions: string[] = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', (error) => issues.push(error.message));
  await page.context().addCookies([{ name: 'hive', value: session, url: origin }]);
  await page.context().route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) {
      issues.push('Blocked external request');
      return route.abort();
    }
    if (url.pathname === '/api/transcription') actions.push(request.postDataJSON().kind);
    return route.continue();
  });

  // Hold the worker responses so every edge of loading, inference and
  // cancellation can be inspected without a model download or microphone.
  await page.addInitScript(`(() => {
    const state = window.voiceFixture = {loads:[], samples:[], terminated:0, microphones:0};
    const Native = window.Worker;
    class Model extends EventTarget {
      constructor(url, options) {
        super();
        if (options?.name !== 'hive-whisper' && !String(url).includes('voiceWhisper')) return new Native(url, options);
      }
      postMessage(request, transfer) {
        const job = structuredClone(request, { transfer: transfer ?? [] });
        if (job.type === 'load') state.loads.push(job.model);
        else if (job.type === 'transcribe' && job.audio instanceof Float32Array) {
          if (request.audio.byteLength) throw Error('Expected transferred samples');
          state.samples.push(Array.from(job.audio));
        } else throw Error('Unexpected speech job');
        state.reply = (text) => this.dispatchEvent(new MessageEvent('message', {
          data: {type: 'done', id: job.id, text},
        }));
      }
      terminate() { state.terminated++; }
    }
    window.Worker = Model;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => { state.microphones++; throw Error('No host microphone'); },
    });
  })()`);
  await page.goto(origin);
  const worker = await page.evaluateHandle<WorkerState>('window.voiceFixture');
  const consent = () => page.evaluate(() => localStorage.getItem('hive.voice.whisperConsent'));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const access = page.getByRole('group', { name: 'Phone access', exact: true });
  const select = access.getByRole('combobox', { name: 'Phone for transcription' });
  const card = access.locator('.phone-voice-offer');
  async function screen(name: string) {
    await card.scrollIntoViewIfNeeded();
    assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (shots) await page.screenshot({ path: join(shots, 'hive-voice-offer-' + name + '.png') });
  }
  await button('Try the local demo').click();
  await button('Settings').click();
  await button('Machines').click();
  await button('Revoke access for ' + watch.name).waitFor();
  assert.ok(await select.isHidden());
  const other = await pair('Desk phone', 'control');
  const phone = await pair('Travel phone', 'control');
  await button('Revoke access for ' + phone.name).waitFor();
  await select.click();
  const options = page.getByRole('listbox', { name: 'Phone for transcription options' }).getByRole('option');
  assert.equal(await options.filter({ hasText: /Desk phone|Travel phone/ }).count(), 2);
  assert.equal(await options.filter({ hasText: watch.name }).count(), 0);
  await options.filter({ hasText: phone.name }).click();
  await card.getByText(/Download the model from Hugging Face/).waitFor();
  assert.equal(await consent(), null);
  assert.equal(await worker.evaluate((state) => state.loads.length), 0);
  assert.equal(actions.length, 0);
  await screen('consent');

  const ready = card.getByText(/Ready for Travel phone/);
  async function start(first = false) {
    const previous = actions.length;
    await button(first ? 'Download and offer' : 'Offer once').click();
    await card.getByText('Preparing the local model…').waitFor();
    assert.ok(await select.isDisabled());
    assert.equal(actions.length, previous, 'No offer before the local model is ready');
    if (first) assert.equal(await consent(), null);
    await worker.evaluate((state) => state.reply(''));
    await ready.waitFor();
    assert.equal(await consent(), 'granted');
    const offer = await phone.offer();
    assert.ok(offer);
    assert.equal(await other.offer(), undefined);
    assert.equal(await watch.offer(), undefined);
    return offer;
  }

  // A real signed request waits for the owner's local model. Include both
  // signs and both extrema so endian or normalization errors are visible.
  const signed = [-32768, -16384, -1, 0, 1, 16384, 32767];
  const pcm = Buffer.alloc(signed.length * 2);
  signed.forEach((sample, index) => pcm.writeInt16LE(sample, index * 2));
  const upload = (offer: string) =>
    phone.send({
      kind: 'voice',
      offer,
      index: 0,
      final: true,
      audio: pcm.toString('base64'),
    });
  const first = await start(true);
  await screen('ready');
  const reply = upload(first);
  await card.getByText('Transcribing on this computer…').waitFor();
  assert.deepEqual(await worker.evaluate((state) => state.loads), ['onnx-community/whisper-tiny.en']);
  assert.deepEqual(await worker.evaluate((state) => state.samples), [signed.map((value) => value / 32768)]);
  const text = 'Check the changelog.';
  await worker.evaluate((state) => state.reply('[BLANK_AUDIO] Check  the changelog.'));
  assert.deepEqual(await read(reply), { text });
  await card.getByText('Transcript returned to Travel phone for review.').waitFor();
  assert.equal(await phone.offer(), undefined);
  assert.equal(await worker.evaluate((state) => state.terminated), 1);
  assert.equal(app.threads().length, 0);
  assert.ok(await page.evaluate((words) => !JSON.stringify(localStorage).includes(words), text));

  // Hiding an active host discards the in-flight reply, even if a stale
  // completion arrives from the worker immediately after termination.
  const cancelled = () =>
    page.waitForResponse(
      (r) => r.url() === origin + '/api/transcription' && r.request().postDataJSON().kind === 'cancel',
    );
  const second = await start();
  const interrupted = upload(second);
  await card.getByText('Transcribing on this computer…').waitFor();
  const hidden = cancelled();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal((await hidden).status(), 200);
  assert.equal((await interrupted).status, 409);
  await worker.evaluate((state) => state.reply('Late result'));
  await card.getByText('Offer cancelled.').waitFor();
  assert.equal(await worker.evaluate((state) => state.terminated), 2);
  // Resuming deliberately revalidates the session and remounts Phone
  // access. Select the intended phone again after the fresh read.
  const reconnect = page.waitForResponse(origin + '/api/state');
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await reconnect;
  await select.click();
  await options.filter({ hasText: phone.name }).click();

  // Closing Settings must also withdraw an unused offer.
  await start();
  await page.setViewportSize({ width: 390, height: 844 });
  await screen('narrow');
  const closed = cancelled();
  await button('Close settings').click();
  assert.equal((await closed).status(), 200);
  assert.equal(await phone.offer(), undefined);
  assert.equal(await worker.evaluate((state) => state.terminated), 3);
  assert.equal(await worker.evaluate((state) => state.microphones), 0);
  assert.deepEqual(
    actions.filter((kind) => kind !== 'take'),
    ['offer', 'finish', 'offer', 'cancel', 'offer', 'cancel'],
  );
  assert.deepEqual(issues, []);
  console.log(
    'Host dictation passed model consent, Control-only offers, signed PCM, transcript return and cleanup.',
  );
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await server?.close();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

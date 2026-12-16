import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser } from 'playwright';
import type { PhoneDevice } from '../apps/server/src/phone-trust.ts';
import { serve } from '../apps/server/src/server.ts';
import type { Command } from '../packages/contracts/src/index.ts';
import { phoneAction, type PhoneCommand } from '../packages/contracts/src/phone.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-phone-voice-'));
const shots = process.env.HIVE_PHONE_SHOTS;
const words = 'Check the narrow layout.';
const edited = 'Check the narrow layout at 320 pixels first.';
const focus = 'Review the layout';
let server: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
try {
  // Hold both demo workers until explicitly advanced. Record what the
  // provider actually receives, independently of the phone's request.
  const stream = new EventEmitter();
  const received: { assignment: string; text: string }[] = [];
  const app = await serve({
    cwd: root,
    db: ':memory:',
    port: 0,
    limit: 2,
    available: ['demo'],
    simulation: async ({ prompt, onSteer, signal, emit }) => {
      const assignment = prompt.split('\n')[1];
      onSteer(async (text) => {
        received.push({ assignment, text });
      });
      await once(stream, assignment, { signal });
      emit({ type: 'text', text: 'Simulated review complete.' });
    },
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  server = app;
  const cookie = 'hive=' + app.createSession();
  async function owner<T>(path: 'phones' | 'command' | 'transcription', body?: unknown): Promise<T> {
    const response = await fetch(app.origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin: app.origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    assert.equal(response.status, 200, path);
    return response.json();
  }
  const command = (command: Command) => owner<string>('command', { key: randomUUID(), command });
  const lead = await command({
    kind: 'create',
    provider: 'demo',
    chatMode: 'swarm',
    prompt: 'Review the phone companion',
    reviewers: [
      { provider: 'demo', focus: 'Inspect navigation' },
      { provider: 'demo', focus },
    ],
  });
  const localModel = process.env.HIVE_WHISPER_DIR;
  const wav = process.env.HIVE_TEST_WAV;
  if (localModel) assert.ok(wav, 'Provide a synthetic speech WAV for the offline Whisper check.');
  browser = await chromium.launch({
    args: [
      '--disable-gpu',
      ...(localModel
        ? [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            '--use-file-for-fake-audio-capture=' + wav,
          ]
        : []),
    ],
  });
  const phone = await browser.newPage({
    viewport: { width: 320, height: 640 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    isMobile: true,
    hasTouch: true,
  });
  const issues: string[] = [];
  const writes: PhoneCommand[] = [];
  const chunks: { offer: string; index: number; final: boolean; size: number }[] = [];
  phone.setDefaultTimeout(15000);
  phone.on('pageerror', (e) => issues.push(e.message));
  await phone.route('**/*', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== app.origin) {
      issues.push('External request blocked');
      return route.abort();
    }
    if (req.method() === 'POST') {
      if (url.pathname === '/api/phone/request') {
        const action = phoneAction.parse(JSON.parse(req.postDataJSON().body));
        if (action.kind === 'command') writes.push(action.command);
        else if (action.kind === 'voice') {
          const { offer, index, final, audio } = action;
          chunks.push({ offer, index, final, size: audio.length });
        } else if (action.kind !== 'state') issues.push('Unexpected phone action');
      } else if (!['/api/phone/join', '/api/phone/challenge'].includes(url.pathname))
        issues.push('Unexpected upload');
    }
    return route.continue();
  });
  const button = (name: string) => phone.getByRole('button', { name, exact: true });
  const field = phone.getByLabel('Message', { exact: true });
  const dictate = button('Dictate');
  const finish = button('Stop dictation and add the text');
  const steer = button('Steer');
  const ready = phone.getByRole('button', { name: 'Steer', exact: true, disabled: false });
  const first = button('Open agent 1 · Running');
  const second = button('Open agent 2 · Running');
  const screen = async (name: string) => {
    assert.ok(
      await phone.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('.composer, .controls, .dock')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    );
    if (shots) await phone.screenshot({ path: join(shots, 'hive-phone-voice-' + name + '.png') });
  };

  // The phone has only its own signing key. Pair and approve through the
  // companion protocol before enabling the simulated local microphone.
  const { invite } = await owner<{ invite: { code: string } }>('phones', { kind: 'invite', role: 'control' });
  await phone.goto(app.origin + '/phone');
  await phone.getByLabel('Device name').fill('Voice test');
  await phone.getByLabel('Pairing code').fill(invite.code);
  await button('Request access').tap();
  const fingerprint = await phone.getByLabel('Phone fingerprint').innerText();
  const { pending, machine } = await owner<{ pending: PhoneDevice; machine: string }>('phones');
  assert.equal(pending.fingerprint, fingerprint.replaceAll(' ', ''));
  await owner('phones', { kind: 'approve', role: 'control', id: pending.id, createdAt: pending.createdAt });
  await phone.getByRole('button', { name: /Review the phone companion/ }).tap();
  await first.tap();
  const worker = app.threads().find((t) => t.parent === lead && t.focus === focus);
  assert.ok(worker);

  // Optional offline acceptance test. Exercise the actual browser recorder,
  // signed mobile client, owner UI and WebAssembly model before the fixtures
  // replace the devices. No request is allowed to leave loopback.
  if (localModel) {
    const host = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' });
    const files = new Set<string>();
    await host.context().addCookies([{ name: 'hive', value: cookie.slice('hive='.length), url: app.origin }]);
    host.on('pageerror', (e) => issues.push(e.message));
    await host.context().route('**/*', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === app.origin) return route.continue();
      const match = url.pathname.match(
        /^\/onnx-community\/whisper-tiny\.en\/resolve\/main\/((?:onnx\/)?[A-Za-z0-9_-]+\.(?:json|onnx))$/,
      );
      if (req.method() !== 'GET' || url.origin !== 'https://huggingface.co' || !match) {
        issues.push('Unexpected external speech request');
        return route.abort();
      }
      const path = join(localModel, match[1]);
      files.add(match[1]);
      const headers = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };
      return statSync(path, { throwIfNoEntry: false })?.isFile()
        ? route.fulfill({ path, headers })
        : route.fulfill({ status: 404, headers, body: '' });
    });
    try {
      const click = (name: string) => host.getByRole('button', { name, exact: true }).click();
      await host.goto(app.origin);
      await click('Try the local demo');
      await click('Settings');
      await click('Machines');
      await host.getByRole('combobox', { name: 'Phone for transcription' }).click();
      await host.getByRole('option').filter({ hasText: 'Voice test' }).click();
      assert.equal(files.size, 0, 'No model requests before owner consent');
      await click('Download and offer');
      const status = host.locator('.phone-voice-offer [role="status"]');
      await status.filter({ hasText: /Ready for Voice test|Couldn’t prepare/ }).waitFor({ timeout: 100000 });
      assert.match(await status.innerText(), /Ready for Voice test/);
      assert.ok(files.has('onnx/encoder_model_quantized.onnx'));
      assert.ok(files.has('onnx/decoder_model_merged_quantized.onnx'));
      await button('Team lead').tap();
      await second.tap();
      await button('Dictate on computer').tap();
      await phone.getByRole('button', { name: 'Record and send audio', disabled: false }).tap();
      await button('Finish recording').waitFor();
      await delay(5200);
      await button('Finish recording').tap();
      const problem = phone.locator('.computer-voice [role="alert"]');
      const done = host.getByText('Transcript returned to Voice test for review.');
      await Promise.race([done.waitFor({ timeout: 55000 }), problem.waitFor({ timeout: 55000 })]);
      assert.ok(
        await done.isVisible(),
        'No draft after ' +
          chunks.length +
          ' chunks. Host status: ' +
          (await status.textContent()) +
          ' Phone: ' +
          (await problem.allTextContents()).join(' '),
      );
      await ready.waitFor();
      assert.match(await field.inputValue(), /hello|world|voice|test|parser/i);
      assert.equal(await phone.locator('.voice-review').innerText(), 'Review for ' + focus);
      assert.ok(chunks.length > 1 && chunks.at(-1)?.final);
      assert.equal(received.length, 0);
      assert.equal(writes.length, 0);
      await screen('offline-whisper');
      const accepted = 'Check the parser under load.';
      await field.fill(accepted);
      await ready.tap();
      await phone.getByText('Steer: ' + accepted, { exact: true }).waitFor();
      assert.equal(Number(writes.length), 1);
      const send = writes.at(0);
      assert.ok(send?.kind === 'send' && send.mode === 'steer' && send.id === worker.id);
      assert.deepEqual(
        received.map((r) => r.text),
        [accepted],
      );
      assert.deepEqual(issues, []);
      console.log(
        'Offline Whisper passed · virtual mic, signed upload, real owner inference, review and one worker steer',
      );
      writes.length = 0;
      received.length = 0;
      chunks.length = 0;
      await button('Team lead').tap();
      await first.tap();
    } finally {
      await host.close();
    }
  }

  // Keep the fake class in browser JavaScript so the TypeScript runner's
  // class-name helpers do not leak into the isolated page.
  const mic = await phone.evaluateHandle<{
    tracks: MediaStreamTrack[];
    aborts: number;
    finish: () => void;
  }>(`(() => {
    const transcript = ${JSON.stringify(words)};
    const context = new AudioContext();
    const state = { tracks: [], aborts: 0, finish: () => {} };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const stream = context.createMediaStreamDestination().stream;
        state.tracks.push(stream.getAudioTracks()[0]);
        return stream;
      },
    });
    class Recognition {
      static async available(options) {
        if (!options.processLocally) throw Error('Cloud recognition forbidden');
        return 'available';
      }
      local = false;
      get processLocally() { return this.local; }
      set processLocally(value) { this.local = value; }
      start(track) {
        if (!this.local || track !== state.tracks.at(-1)) throw Error('Expected the local microphone');
        this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript } }] });
        state.finish = () => this.onend?.();
      }
      stop() { state.finish(); }
      abort() { state.aborts++; }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition });
    return state;
  })()`);

  // Even if the recognizer already finalized words and delivers a late end,
  // cancelling or leaving the worker must preserve its original draft.
  await field.fill('Typed first');
  await dictate.tap();
  await finish.waitFor();
  await button('Cancel dictation').tap();
  await mic.evaluate((state) => state.finish());
  assert.equal(await field.inputValue(), 'Typed first');
  await dictate.tap();
  await finish.waitFor();
  await button('Team lead').tap();
  await second.tap();
  await mic.evaluate((state) => state.finish());
  assert.equal(await field.inputValue(), '');
  assert.equal(await mic.evaluate((state) => state.aborts), 2);

  await dictate.tap();
  await finish.waitFor();
  assert.ok(await steer.isHidden());
  assert.ok(!(await field.isEditable()));
  assert.ok(await phone.locator('.voice-wave').evaluate((el) => el.clientWidth > 70));
  await screen('recording');
  await phone.emulateMedia({ reducedMotion: 'no-preference' });
  // Capture a real intermediate frame without relying on wall-clock sleeps.
  // Also try a second tap exactly where Finish becomes Steer.
  const review = phone.locator('.voice-review');
  await review.evaluate((label) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      document.querySelector<HTMLButtonElement>('.composer [aria-label="Steer"]')!.click();
      for (const animation of label.getAnimations()) {
        animation.pause();
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
      }
    });
    observer.observe(label, { attributes: true, attributeFilter: ['aria-hidden'] });
  });
  await finish.tap();
  await review.waitFor();
  const opacity = await review.evaluate((label) => Number(getComputedStyle(label).opacity));
  assert.ok(opacity > 0 && opacity < 1);
  await screen('transition');
  await review.evaluate((label) => label.getAnimations().forEach((animation) => animation.finish()));
  await phone.emulateMedia({ reducedMotion: 'reduce' });
  await ready.waitFor();
  assert.equal(await review.innerText(), 'Review for ' + focus);
  assert.equal(await field.inputValue(), words);
  assert.ok(await field.isEditable());
  await field.fill(edited);
  await screen('review');
  await button('Team lead').tap();
  await first.tap();
  assert.equal(await field.inputValue(), 'Typed first');
  await button('Team lead').tap();
  await second.tap();
  await ready.waitFor();
  assert.equal(await field.inputValue(), edited);
  assert.equal(writes.length, 0);
  assert.equal(received.length, 0);
  assert.ok(await phone.evaluate((text) => !JSON.stringify(localStorage).includes(text), edited));
  const acknowledgments = phone.getByText('Steer accepted.', { exact: true });
  const previous = await acknowledgments.count();
  await ready.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  // A previous steering receipt can still be visible. Correlate the latest
  // send with its own message before checking that the draft was cleared.
  await phone.getByText('Steer: ' + edited, { exact: true }).waitFor();
  await acknowledgments.nth(previous).waitFor();
  assert.equal(await field.inputValue(), '');
  assert.equal(writes.length, 1);
  assert.ok(writes[0].kind === 'send');
  assert.equal(writes[0].mode, 'steer');
  assert.equal(writes[0].id, worker.id);
  assert.equal(writes[0].prompt, edited);
  assert.equal(received.length, 1);
  assert.ok(received[0].assignment.includes(focus));
  assert.equal(received[0].text, edited);

  // Advance just this worker while the phone is away. A fresh signature
  // after reconnect must never retarget an unsent transcript to the new turn.
  await dictate.tap();
  await finish.waitFor();
  await mic.evaluate((state) => state.finish());
  await ready.waitFor();
  assert.equal(await review.evaluate((label) => label.getAnimations().length), 0);
  await phone.context().setOffline(true);
  await button('Retry connection').waitFor();
  assert.ok(await steer.isDisabled());
  const advance = async (prompt: string) => {
    await command({ kind: 'send', id: worker.id, mode: 'queue', prompt });
    assert.ok(stream.emit(received[0].assignment));
  };
  await advance('Second turn');
  await phone.context().setOffline(false);
  await button('Discard draft').waitFor();
  await phone.getByText('Second turn', { exact: true }).waitFor();
  assert.equal(await field.inputValue(), words);
  assert.ok(!(await field.isEditable()));
  assert.ok(await steer.isDisabled());
  assert.ok(await button('Use current settings').isHidden());
  await screen('changed');
  await button('Discard draft').tap();
  assert.equal(await field.inputValue(), '');

  // An empty recording has no saved draft yet. Changing turns still needs
  // to release the mic and ignore an already-produced final speech event.
  await dictate.tap();
  await finish.waitFor();
  await advance('Third turn');
  await phone.getByText('Third turn', { exact: true }).waitFor();
  await dictate.waitFor();
  await mic.evaluate((state) => state.finish());
  assert.equal(await field.inputValue(), '');
  assert.equal(await mic.evaluate((state) => state.aborts), 3);
  assert.ok(await mic.evaluate((state) => state.tracks.every((track) => track.readyState === 'ended')));
  assert.equal(writes.length, 1);
  assert.equal(received.length, 1);
  assert.equal(chunks.length, 0);

  // The device recorder and decoder are synthetic. Pairing, signatures,
  // clip conversion, the owner bridge and the selected worker are real.
  // An overlong clip proves the byte cap even when a mobile timer runs late.
  await phone.evaluate(`(() => {
    class Recorder extends EventTarget {
      state = 'inactive';
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.dispatchEvent(Object.assign(new Event('dataavailable'), {data: new Blob(['fixture'])}));
        this.dispatchEvent(new Event('stop'));
      }
    }
    class Decoder {
      async decodeAudioData() {
        const samples = new Float32Array(21 * 16000);
        const values = [-1, -0.5, 0, 0.5, 1, 2, -2, 0.25];
        for (let i = 0; i < samples.length; i++) samples[i] = values[i % values.length];
        return { length: samples.length, numberOfChannels: 1, getChannelData: () => samples };
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: Recorder });
    Object.defineProperty(window, 'OfflineAudioContext', { value: Decoder });
  })()`);
  const computer = button('Dictate on computer');
  const consent = phone.getByRole('button', { name: 'Record and send audio', disabled: false });
  const finishClip = button('Finish recording');
  const take = async (ticket: string) => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const result = await owner<{ audio?: string }>('transcription', { kind: 'take', ticket });
      if (result.audio) return Buffer.from(result.audio, 'base64');
      await delay(100);
    }
    throw Error('The computer did not receive a recording.');
  };
  const offerClip = async () => {
    const ticket = randomUUID();
    const { offer } = await owner<{ offer: string }>('transcription', {
      kind: 'offer',
      phone: pending.id,
      ticket,
    });
    await computer.waitFor();
    return { ticket, offer };
  };
  const typed = 'Also check:';
  await field.fill(typed);
  assert.ok(await computer.isHidden());
  const { ticket, offer } = await offerClip();
  const captures = () => mic.evaluate((state) => state.tracks.length);
  const before = await captures();
  // Try a second tap immediately on opening the confirmation.
  await phone.evaluate(() => {
    const observer = new MutationObserver(() => {
      const action = document.querySelector<HTMLButtonElement>('.computer-voice button.primary');
      if (!action) return;
      observer.disconnect();
      action.click();
    });
    observer.observe(document.querySelector('.composer')!, { childList: true, subtree: true });
  });
  await computer.tap();
  await consent.waitFor();
  assert.ok((await phone.locator('.computer-voice p').innerText()).includes(machine));
  assert.equal(await captures(), before);
  assert.ok(await dictate.isHidden());
  await screen('consent');
  await button('Cancel').tap();
  assert.equal(await captures(), before);

  await computer.tap();
  await consent.tap();
  await finishClip.waitFor();
  await button('Cancel recording').tap();
  await computer.waitFor();
  assert.equal(await captures(), before + 1);
  assert.ok(await mic.evaluate((state) => state.tracks.at(-1)?.readyState === 'ended'));
  assert.equal(await field.inputValue(), typed);
  assert.equal(chunks.length, 0);
  await owner('transcription', { kind: 'take', ticket });

  await computer.tap();
  await consent.tap();
  await finishClip.waitFor();
  await screen('computer-recording');
  await finishClip.tap();
  const audio = await take(ticket);
  assert.deepEqual(
    chunks,
    Array.from({ length: 8 }, (_, index) => ({
      offer,
      index,
      final: index === 7,
      size: index === 7 ? 13336 : 120000,
    })),
  );
  const expected = Buffer.alloc(640000);
  const values = [-32768, -16384, 0, 16384, 32767, 32767, -32768, 8192];
  for (let i = 0; i < expected.length / 2; i++) expected.writeInt16LE(values[i % values.length], i * 2);
  assert.ok(audio.equals(expected), 'Expected at most 20 seconds of signed little-endian 16 kHz mono PCM.');
  assert.ok(await steer.isHidden());
  await owner('transcription', { kind: 'finish', ticket, text: 'The tablet layout.' });
  await ready.waitFor();
  assert.equal(await field.inputValue(), typed + ' The tablet layout.');
  assert.ok(await field.isEditable());
  assert.equal(await review.innerText(), 'Review for ' + focus);
  assert.equal(writes.length, 1);
  assert.equal(received.length, 1);
  const instruction = 'Also check the tablet layout in landscape.';
  await field.fill(instruction);
  await ready.tap();
  await phone.getByText('Steer: ' + instruction, { exact: true }).waitFor();
  assert.equal(writes.length, 2);
  assert.ok(writes[1].kind === 'send' && writes[1].id === worker.id && writes[1].mode === 'steer');
  assert.deepEqual(
    received.map((entry) => entry.text),
    [edited, instruction],
  );
  assert.equal(received[1].assignment, received[0].assignment);
  assert.equal(await field.inputValue(), '');
  assert.ok(await computer.isHidden());

  // Withdraw an offer on the owner side while the phone is recording.
  // The microphone must close without ever trying to use that expired offer.
  const withdrawn = await offerClip();
  await computer.tap();
  await consent.tap();
  await finishClip.waitFor();
  await owner('transcription', { kind: 'cancel', ticket: withdrawn.ticket });
  await dictate.waitFor();
  assert.ok(await mic.evaluate((state) => state.tracks.every((track) => track.readyState === 'ended')));
  assert.equal(chunks.length, 8);
  assert.equal(writes.length, 2);
  assert.deepEqual(issues, []);
  console.log(
    'Phone dictation passed local and paired capture, consent, review, worker steering and cancellation.',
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

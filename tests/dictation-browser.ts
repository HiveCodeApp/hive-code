import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-dictation-'));
const shots = process.env.HIVE_PERSONAL_SHOTS;
let app: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  if (shots) mkdirSync(shots, { recursive: true });
  app = await serve({ cwd: root, db: join(root, 'project.sqlite'), port: 0, limit: 1, available: ['demo'] });
  const { origin } = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({
    locale: 'en-US',
    reducedMotion: 'reduce',
    viewport: { width: 1220, height: 850 },
  });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  const submissions: string[] = [];
  let allowSend = false;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: origin }]);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (allowSend && url.pathname === '/api/command') {
      submissions.push(route.request().postDataJSON().command.prompt);
      return route.continue();
    }
    if (url.origin !== origin || url.pathname === '/api/command') {
      errors.push(url.origin !== origin ? 'Unexpected external request' : 'Dictation sent a command');
      return route.abort();
    }
    return route.continue();
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  const mic = button('Dictate');
  const stop = button('Stop dictation and add the text');
  const preview = page.locator('.voice-preview');
  const pause = page.getByRole('switch', { name: 'Finish after a pause' });
  const shot = async (name: string) => {
    if (shots)
      await page.screenshot({ path: join(shots, 'hive-dictation-' + name + '.png'), animations: 'disabled' });
  };
  await page.addInitScript(`window.hiveDesktop = {
    projects: async () => ({scratch:false,saved:[],recent:[]}),
    draftsChanged: () => {}
  }`);
  await page.clock.install();
  await page.goto(origin);
  await button('Try the local demo').click();
  await input.fill('Typed first.');
  assert.equal(await page.evaluate(() => localStorage.getItem('hive.voice.pause')), null);

  // Script both capability checks and actual media acquisition. All audio samples
  // are synthetic, and the last final result arrives only after stop is requested.
  const script = await page.evaluateHandle<{
    block: 'check' | 'mic' | '';
    resume?: () => void;
    starts: number;
    stops: number;
    stall: boolean;
    aborts: number;
    requests: number;
    tracks: { readyState: string }[];
    volume: number;
    loud: number;
    tail: string;
    emit: (text: string, final?: boolean) => void;
    end: () => void;
  }>(`(() => {
    const state = {
      starts: 0, stops: 0, aborts: 0, requests: 0, tracks: [], block: '', stall:false,
      volume: 0, loud: 0, tail: '', emit() {}, end() {},
      async wait(point) {
        if (this.block === point) await new Promise(resolve => { this.resume = resolve; });
      },
    };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      state.requests++;
      await state.wait('mic');
      const track = { readyState: 'live', stop() { this.readyState = 'ended'; } };
      state.tracks.push(track);
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    } });
    Object.defineProperty(window, 'AudioContext', { value: class {
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() {
        return { getFloatTimeDomainData(samples) {
          if (state.volume > 0) state.loud++;
          samples.fill(state.volume);
        } };
      }
      async resume() {}
      async close() {}
    } });
    Object.defineProperty(window, 'SpeechRecognition', { value: class {
      static async available(options) {
        if (options.processLocally !== true) throw Error('Expected a local capability check');
        await state.wait('check');
        return 'available';
      }
      get processLocally() { return this.local; }
      set processLocally(value) { this.local = value; }
      start(track) {
        if (!this.local || track !== state.tracks.at(-1)) throw Error('Unexpected voice input');
        state.starts++;
        const phrases = [];
        state.emit = (transcript, isFinal = false) => {
          const result = { isFinal, 0: { transcript } };
          this.onresult({ resultIndex: phrases.length, results: [...phrases, result] });
          if (isFinal) phrases.push(result);
        };
        state.end = () => this.onend();
      }
      stop() {
        state.stops++;
        if(state.stall)return;
        queueMicrotask(() => {
          if (state.tail) state.emit(state.tail, true);
          state.end();
        });
      }
      abort() { state.aborts++; }
    } });
    return state;
  })()`);
  const down = async () => {
    await page.keyboard.down('Control');
    await page.keyboard.down('Shift');
    await page.keyboard.down('d');
  };
  const up = async () => {
    await page.keyboard.up('d');
    await page.keyboard.up('Shift');
    await page.keyboard.up('Control');
  };
  const finished = async (expected: string) => {
    await mic.waitFor();
    assert.equal(await input.inputValue(), expected);
    assert.equal(await preview.count(), 0);
    assert.ok(await script.evaluate((s) => s.tracks.every((track) => track.readyState === 'ended')));
    assert.deepEqual(errors, []);
  };
  const sound = async () => {
    await script.evaluate((s) => {
      s.loud = 0;
      s.volume = 0.15;
    });
    await page.clock.runFor(700);
    assert.ok(await script.evaluate((s) => s.loud >= 3), 'The analyser must sample audible input');
    await script.evaluate((s) => {
      s.volume = 0;
    });
  };

  // Control elapsed time explicitly so a busy host cannot turn a tap into a hold.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await page.keyboard.press('Control+Shift+d');
  await stop.waitFor();
  await script.evaluate((s) => {
    s.emit('Check the parser', true);
    s.emit('under lo');
    s.tail = 'under load.';
  });
  await preview.filter({ hasText: 'Check the parser under lo' }).waitFor();
  assert.equal(await input.inputValue(), 'Typed first.');
  assert.equal(await preview.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await sound();
  await shot('interim');
  await page.clock.runFor(2800);
  assert.ok(await stop.isVisible(), 'A pause cannot end recording by default');
  await page.keyboard.press('Control+Shift+d');
  const tapped = 'Typed first. Check the parser under load.';
  await finished(tapped);
  assert.equal(await script.evaluate((s) => s.stops), 1);

  // Escape discards even final words, including late callbacks from the old recognizer.
  await mic.click();
  await stop.waitFor();
  await script.evaluate((s) => s.emit('Discard this phrase', true));
  await preview.filter({ hasText: 'Discard this phrase' }).waitFor();
  await page.keyboard.press('Escape');
  await mic.waitFor();
  await script.evaluate((s) => s.end());
  await finished(tapped);
  assert.equal(await script.evaluate((s) => s.aborts), 1);

  await down();
  await stop.waitFor();
  await script.evaluate((s) => {
    s.emit('Report the');
    s.tail = 'Report the result.';
  });
  await page.clock.runFor(560);
  await page.keyboard.down('d'); // Repeated keydown must not toggle the session.
  assert.ok(await stop.isVisible());
  await up();
  const held = tapped + ' Report the result.';
  await finished(held);
  await script.evaluate((s) => s.end());
  assert.equal(await input.inputValue(), held);
  assert.equal(await script.evaluate((s) => s.stops), 2);

  // A delayed browser recognizer may never signal completion. Its live track
  // must close on discard or timeout and a late final must remain discarded.
  for (const timeout of [false, true]) {
    await mic.click();
    await stop.waitFor();
    await script.evaluate((s) => {
      s.stall = true;
      s.emit('start '.repeat(30) + 'newest');
    });
    const tail = preview.locator('span');
    await tail.filter({ hasText: 'newest' }).waitFor();
    assert.ok(await tail.evaluate((el) => el.scrollWidth - el.scrollLeft <= el.clientWidth + 1));
    await stop.click();
    await page.getByText('Transcribing…', { exact: true }).waitFor();
    if (timeout) {
      await page.clock.runFor(6300);
      const warning = page.locator('.chat-alerts').getByText('Dictation timed out.', { exact: false });
      await warning.waitFor();
      await button('Close voice input').focus();
      await page.keyboard.press('Escape');
      await warning.waitFor({ state: 'hidden' });
    } else await button('Cancel dictation').click();
    await script.evaluate((s) => {
      s.stall = false;
      s.emit('late', true);
      s.end();
    });
    await finished(held);
  }
  assert.equal(await script.evaluate((s) => s.aborts), 3);

  // Releasing during discovery must not open a mic later. A stream already
  // requested must close on arrival without starting a recognizer.
  for (const point of ['check', 'mic'] as const) {
    const before = await script.evaluate((s, block) => {
      s.block = block;
      return { starts: s.starts, requests: s.requests, tracks: s.tracks.length };
    }, point);
    await down();
    await button('Cancel dictation').waitFor();
    await page.clock.runFor(560);
    assert.ok(await script.evaluate((s) => !!s.resume));
    await up();
    await mic.waitFor();
    await script.evaluate((s) => {
      s.block = '';
      s.resume!();
      delete s.resume;
    });
    await page.clock.runFor(50);
    assert.equal(await script.evaluate((s) => s.starts), before.starts);
    assert.equal(await script.evaluate((s) => s.requests), before.requests + Number(point === 'mic'));
    assert.equal(await script.evaluate((s) => s.tracks.length), before.tracks + Number(point === 'mic'));
    await finished(held);
  }

  await button('Settings').click();
  assert.equal(await pause.isChecked(), false);
  await pause.check();
  assert.equal(await page.evaluate(() => localStorage.getItem('hive.voice.pause')), 'yes');
  await shot('pause-setting');
  await button('Close settings').click();
  await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });
  await mic.click();
  await stop.waitFor();
  await page.clock.runFor(2700);
  assert.ok(await stop.isVisible(), 'Initial silence must not finish an empty recording');
  await script.evaluate((s) => {
    s.emit('Keep this');
    s.tail = 'Keep this draft.';
  });
  await sound();
  await page.clock.runFor(1900);
  assert.ok(await stop.isVisible(), 'Do not cut off a short pause');
  await page.clock.runFor(700);
  await finished(held + ' Keep this draft.');
  assert.equal(await script.evaluate((s) => s.stops), 5);
  await page.clock.resume();
  // Advancing through both pauses can also trigger the snapshot stream's idle reconnect.
  await page.getByRole('button', { name: 'Send', exact: true, disabled: false }).waitFor();
  assert.deepEqual(app.threads(), []);
  assert.deepEqual(errors, []);

  // A late result cannot send a draft changed after pressing the arrow.
  const sendVoice = button('Stop dictation and send');
  await input.fill('Original');
  await mic.click();
  await script.evaluate((s) => {
    s.stall = true;
  });
  await sendVoice.click();
  await input.fill('Edited');
  await script.evaluate((s) => {
    s.emit('during transcription', true);
    s.end();
    s.stall = false;
  });
  await finished('Edited during transcription');

  // Explicit send includes the recognizer's final result and submits exactly once.
  allowSend = true;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Sample the composer's actual crossfade while the meter replaces the toolbar.
  const [fade] = await Promise.all([
    page.waitForFunction(() => {
      if (!document.querySelector('.voice-send')) return;
      return document.getAnimations().some((a) => {
        const effect = a.effect;
        if (
          !(effect instanceof KeyframeEffect) ||
          !effect.pseudoElement?.startsWith('::view-transition-new(')
        )
          return false;
        const opacity = Number(getComputedStyle(document.documentElement, effect.pseudoElement).opacity);
        return opacity > 0 && opacity < 1;
      });
    }),
    mic.click(),
  ]);
  assert.ok(await fade.jsonValue());
  await sendVoice.waitFor();
  await shot('send');
  await script.evaluate((s) => {
    s.tail = 'and ready.';
  });
  const sent = () => page.waitForResponse((r) => r.url() === origin + '/api/command' && r.ok());
  await Promise.all([sent(), sendVoice.click()]);
  await script.evaluate((s) => s.end());
  await page.waitForFunction(() => location.hash.length > 1);
  await finished('');
  await mic.click();
  await page.locator('.wide .voice-send:enabled').waitFor();
  assert.equal(await sendVoice.innerText(), '');
  assert.equal(await stop.innerText(), '');
  const source = page.url();
  const moving = () =>
    page.waitForFunction(() => {
      const width = parseFloat(
        getComputedStyle(document.documentElement, '::view-transition-group(thread-dictation)').width,
      );
      return width > 380 && width < 640;
    });
  await Promise.all([moving(), button('New thread').click()]);
  const floating = page.locator('.bottom > .voice-overlay');
  await floating.locator('.mini .voice-accept').waitFor();
  assert.equal(await page.locator('.composer .speech-session').count(), 0);
  assert.ok(await sendVoice.isDisabled());
  await input.fill('An independent draft');
  assert.ok(await button('Send').isEnabled());
  await Promise.all([moving(), floating.getByRole('button', { name: 'Return' }).click()]);
  await page.waitForURL(source);
  await page.locator('.composer .wide .voice-send:enabled').waitFor();
  assert.equal(await floating.count(), 0);
  await script.evaluate((s) => {
    s.tail = 'Another message.';
  });
  await Promise.all([sent(), page.keyboard.press('Control+Shift+Enter')]);
  assert.deepEqual(submissions, ['Edited during transcription and ready.', 'Another message.']);
  assert.deepEqual(errors, []);
  console.log(
    'Dictation passed · tap, hold, preview, discard, delayed access, quiet finish and explicit send',
  );
} finally {
  await browser?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

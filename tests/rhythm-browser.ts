import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { rhythmTask } from '../apps/web/src/rush/rhythm/task.ts';
import { rhythmRequest } from '../packages/contracts/src/rhythm.ts';
import type { Adapter } from '../packages/core/src/demo.ts';

// Deliberately hold the simulated turn across a reload. Only this provider
// writes the two files, in the disposable home for this test process.
export function rhythmAgent(home: string) {
  let finish!: (bytes: Buffer) => void;
  const done = new Promise<Buffer>((resolve) => {
    finish = resolve;
  });
  const simulate: Adapter = async ({ prompt, emit, signal }) => {
    const id = rhythmRequest(prompt);
    if (!id) throw Error('Expected the local rhythm request');
    emit({ type: 'text', text: 'Preparing the test track.' });
    const file = await Promise.race([
      done,
      new Promise<never>((_, reject) => signal.addEventListener('abort', reject, { once: true })),
    ]);
    const folder = join(home, 'Downloads', 'Hive Rhythm', id);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'song.webm'), file);
    await writeFile(
      join(folder, 'song.rhythm.json'),
      JSON.stringify({
        format: 'hive-rhythm-v1',
        title: 'Orbit Mix',
        bpm: 120,
        notes: [
          [500, 'L', 1, 1500],
          [500, 'R', 2],
          [1000, 'U', 2],
          [1800, 'D', 2],
          [2500, 'R', 1, 1000],
          [3000, 'L', 2],
          [4100, 'D', 1, 1000],
          [4650, 'U', 2],
        ],
      }),
    );
    emit({ type: 'text', text: ' The local map is complete.' });
  };
  return { simulate, finish, home };
}

// A six-second, two-beat-per-second local movie. No camera, microphone,
// provider invocation, remote request, recording fixture or codec install.
async function movie(page: Page) {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 216;
    const c = canvas.getContext('2d')!;
    const ctx = new AudioContext();
    await ctx.resume();
    const sink = ctx.createMediaStreamDestination();
    const stream = canvas.captureStream(12);
    stream.addTrack(sink.stream.getAudioTracks()[0]);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus' });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const finished = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    const start = ctx.currentTime;
    const timer = window.setInterval(() => {
      const t = ctx.currentTime - start;
      c.fillStyle = '#3179ab';
      c.fillRect(0, 0, canvas.width, canvas.height);
      c.fillStyle = '#ffcf65';
      c.beginPath();
      c.arc(192 + 146 * Math.cos(t * 2), 106 + 55 * Math.sin(t * 2), 30, 0, Math.PI * 2);
      c.fill();
    }, 65);
    for (let i = 0; i < 12; i++) {
      const at = start + 0.15 + i * 0.5;
      const voice = ctx.createOscillator();
      voice.frequency.value = i % 2 ? 330 : 220;
      const gain = ctx.createGain();
      voice.connect(gain).connect(sink);
      gain.gain.setValueAtTime(0.45, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
      voice.start(at);
      voice.stop(at + 0.21);
    }
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 6200));
    recorder.stop();
    await finished;
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close();
    return btoa(
      Array.from(new Uint8Array(await new Blob(parts).arrayBuffer()), (byte) =>
        String.fromCharCode(byte),
      ).join(''),
    );
  });
  return { name: 'Orbit.webm', mimeType: 'video/webm', buffer: Buffer.from(base64, 'base64') };
}

export async function checkRhythm(
  page: Page,
  meter: () => Promise<{ peak: number }>,
  agent: ReturnType<typeof rhythmAgent>,
) {
  const dialog = page.getByRole('dialog', { name: 'Agent Arcade' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const game = dialog.locator('.rr');
  const phase = (value: string) => dialog.locator('.rr[data-phase="' + value + '"]').waitFor();
  const capture = async (name: string) => {
    await page.waitForTimeout(310);
    await dialog.screenshot({ path: join(tmpdir(), 'hive-rhythm-' + name + '.png') });
  };
  const sound = async (audible: boolean) => {
    const end = Date.now() + 4000;
    do {
      await page.waitForTimeout(80);
      if ((await meter()).peak > 0.001 === audible) return;
    } while (Date.now() < end);
    assert.fail(audible ? 'No music reached the master gain' : 'Music did not stop');
  };
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/command') || r.url().startsWith('https:')) sent.push(r.method());
  });
  const open = () => button('Rooftop Rhythm').click();
  await open();
  await phase('menu');
  await capture('menu');
  await button('Preview Peach Soda').click();
  await sound(true);
  await button('Mute game sound').click();
  await sound(false);
  await button('Unmute game sound').click();
  await sound(true);
  await button('Stop preview of Peach Soda').click();
  await sound(false);

  // Sample actual midpoints even if a busy software compositor skips a frame.
  const moves = await game.evaluateHandle((el) => {
    const samples = new Set<string>();
    el.addEventListener('transitionrun', (e) => {
      const target = e.target;
      if (!(target instanceof Element) || !(e instanceof TransitionEvent)) return;
      const key = e.propertyName;
      const dj = key === 'width' && target.matches('.rr-dj');
      if (
        !dj &&
        (key !== 'opacity' ||
          !target.matches('.rr-menu,.rr-play,.rr-shade,.rr-local,.rr-originals,.rr-video'))
      )
        return;
      const move = target
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === key);
      if (!move?.effect) return;
      move.currentTime = Number(move.effect.getTiming().duration) / 2;
      const style = getComputedStyle(target);
      const intermediate = dj
        ? parseFloat(style.width) > 273 && parseFloat(style.width) < 397
        : Number(style.opacity) > 0 && Number(style.opacity) < 1;
      if (intermediate)
        samples.add(
          target.classList[0] +
            '-' +
            (target.getAttribute('data-open') || target.getAttribute('data-visible') || 'move'),
        );
    });
    return samples;
  });
  await button('Hard').click();
  await button('Start song').click();
  await phase('playing');
  await sound(true);
  await game.locator('.rr-feedback[data-count=true]').waitFor();
  await page.waitForFunction(
    () => document.querySelector('.rr-feedback')?.getAttribute('data-count') === 'false',
  );
  await capture('play');
  await page.keyboard.press('p');
  await phase('paused');
  await sound(false);
  await button('Resume').click();
  await phase('playing');
  await button('Dock activity').click();
  await button('Resume Arcade').locator('[data-art="rhythm"]').waitFor();
  await button('Resume Arcade').click();
  await phase('paused');
  const sampled = await moves.evaluate((s) => Array.from(s));
  for (const key of ['rr-menu-false', 'rr-play-true', 'rr-shade-true', 'rr-shade-false', 'rr-dj-move'])
    assert.ok(sampled.includes(key), key + ' missing from ' + sampled);
  await button('Songs').click();
  await button('Night Bus').click();
  await button('Start song').click();
  await sound(true);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await phase('paused');
  await sound(false);
  await button('Songs').click();

  // Check both short landscape and narrow touch screens.
  await page.setViewportSize({ width: 844, height: 390 });
  await capture('landscape');
  assert.ok(await game.locator('.rr-list').evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Star Chaser').tap();
  await capture('mobile');
  await button('Start song').tap();
  await phase('playing');
  await page.waitForFunction(
    () => document.querySelector('.rr-feedback')?.getAttribute('data-count') === 'false',
  );
  await button('Up arrow').tap();
  await capture('touch');
  await button('Pause').tap();
  await button('Songs').tap();
  await button('Normal').tap();
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('My videos').click();

  const video = await movie(page);
  const input = page.getByLabel('Video and optional rhythm map');
  const bpm = page.getByLabel('Tempo (BPM)');
  await input.setInputFiles(video);
  await game.getByText(/Estimated beat/).waitFor();
  assert.ok(Math.abs(Number(await bpm.inputValue()) - 120) < 1);
  await capture('analysis');
  await bpm.fill('0');
  assert.ok(await button('Save video').isDisabled());
  await bpm.fill('120');
  assert.ok(await button('Save video').isEnabled());
  await button('Back to videos').click();
  const map = {
    format: 'hive-rhythm-v1',
    bpm: 120,
    notes: [
      [650, 'L', 1],
      [1150, 'D', 2],
      [1400, 'U', 3],
      [1650, 'R', 1],
      [2400, 'D', 2],
      [3150, 'L', 1],
      [4650, 'U', 1],
    ],
  };
  const file = (value: unknown) => ({
    name: 'Orbit.rhythm.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await input.setInputFiles([video, file({})]);
  await game.getByText(/Use a hive-rhythm-v1/).waitFor();
  await input.setInputFiles([file({ ...map, notes: [...map.notes, [9500, 'U', 1]] }), video]);
  await game.getByText(/map runs past/).waitFor();
  assert.ok(await button('Save video').isDisabled());
  await button('Back to videos').click();
  await input.setInputFiles([video, file(map)]);
  await game.getByText(/Timed map · 7 steps/).waitFor();
  assert.deepEqual(await game.locator('.rr-map-summary > span').allTextContents(), [
    'Easy 4',
    'Normal 6',
    'Hard 7',
  ]);
  await capture('map');
  await button('Save video').click();
  await button('Orbit').waitFor();
  await capture('saved');
  await button('Start song').click();
  await phase('playing');
  const media = game.locator('video.rr-video');
  // Slow just the first beat. The timing window follows the video clock, even
  // on a busy software renderer or while playback stalls between frames.
  await media.evaluate((el: HTMLVideoElement) => {
    el.playbackRate = 0.25;
  });
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.rr-video')!.currentTime > 0.55);
  await page.keyboard.press('ArrowLeft');
  await media.evaluate((el: HTMLVideoElement) => {
    el.playbackRate = 1;
  });
  const score = game.locator('.rr-score .runtime-copy > span:not([aria-hidden])');
  assert.match(await score.innerText(), /^(500|750|1,000)$/);
  await button('Mute game sound').click();
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.rr-video')!.volume === 0);
  await button('Hide background video').click();
  await media.waitFor({ state: 'hidden' });
  assert.equal(await media.evaluate((el: HTMLVideoElement) => el.paused), false);
  await button('Show background video').click();
  await button('Unmute game sound').click();
  await capture('video');
  await page.keyboard.press('p');
  await phase('paused');
  assert.ok(await media.evaluate((el: HTMLVideoElement) => el.paused));
  await button('Resume').click();
  await phase('results');
  await capture('results');
  assert.match(await game.locator('.rr-grade').innerText(), /New best/);
  assert.equal(await game.locator('.rr-counts span:last-child b').innerText(), '5');
  assert.equal(await game.locator('.rr-totals strong').last().innerText(), '0');
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });

  // The local copy and the per-level record survive a new app instance.
  await page.reload();
  await button('Open Agent Arcade').click();
  await open();
  await button('My videos').click();
  await button('Orbit').waitFor();
  await game
    .locator('.rr-difficulty')
    .getByText(/Best [1-9]/)
    .waitFor();
  await button('Edit Orbit').click();
  const replacement = page.getByLabel('Rhythm map file');
  await replacement.setInputFiles(file({ ...map, bpm: 123, notes: map.notes.slice(0, -1) }));
  await game.getByText(/Saving new timing/).waitFor();
  await capture('replace');
  await button('Save changes').click();
  await game
    .locator('.rr-local')
    .getByText(/Timed map · 123 BPM/)
    .waitFor();
  await game
    .locator('.rr-difficulty')
    .getByText(/Best —/)
    .waitFor();
  await button('Edit Orbit').click();
  await button('Remove video').click();
  await button('Confirm removal').click();
  await button('Orbit').waitFor({ state: 'detached' });
  assert.ok(await button('Start song').isDisabled());
  assert.ok(
    await page.evaluate(() => !Object.keys(localStorage).some((k) => k.startsWith('arcade.rhythm.v1.'))),
  );

  await button('Ask an agent').click();
  const url = page.getByLabel('Video link');
  const instructions = page.getByLabel('Agent instructions');
  await url.fill('https://localhost/private');
  assert.ok(await button('Open draft').isDisabled());
  assert.ok(await button('Copy instructions').isDisabled());
  await url.fill('https://youtu.be/abcdefgh123?si=discard');
  assert.match(await instructions.inputValue(), /only to identify/);
  assert.doesNotMatch(await instructions.inputValue(), /discard/);
  await capture('agent');
  const link = 'https://media.example.org/song.mp4';
  await url.fill(link);
  const proposed = await instructions.inputValue();
  const key = rhythmRequest(proposed);
  assert.ok(key);
  assert.equal(proposed, rhythmTask(link, key));
  await button('Open draft').click();
  await dialog.waitFor({ state: 'detached' });
  const message = page.getByLabel('Message', { exact: true });
  assert.equal(await message.inputValue(), proposed);
  await message.fill('Keep this draft intact');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('Open Agent Arcade').click();
  await open();
  await button('My videos').click();
  await button('Ask an agent').click();
  await url.fill(link);
  assert.equal(await button('Open draft').count(), 0);
  assert.ok(await button('Copy instructions').isEnabled());
  // The isolated player can deny clipboard access. The task should still
  // be ready to copy without ever touching the system clipboard in a test.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await button('Copy instructions').click();
  await game.getByText(/Copy the selected instructions/).waitFor();
  assert.equal(
    await instructions.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    ),
    rhythmTask(link, rhythmRequest(await instructions.inputValue())),
  );
  assert.equal(await game.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await message.inputValue(), 'Keep this draft intact');
  assert.deepEqual(sent, []);

  // Review and send explicitly. No file selection or assistant-supplied
  // link is needed, even with the arcade closed and a fresh owner document.
  process.env.HOME = process.env.USERPROFILE = agent.home;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await message.fill(proposed);
  await button('Send').click();
  await page.waitForFunction((id) => !!localStorage.getItem('arcade.rhythm.import.' + id), key);
  await page.reload();
  await button('Open Agent Arcade').waitFor();
  agent.finish(video.buffer);
  await page.locator('.chat-notice').filter({ hasText: 'Orbit Mix is ready' }).waitFor();
  assert.equal(await page.evaluate((id) => localStorage.getItem('arcade.rhythm.import.' + id), key), null);
  await button('Dismiss song notice').click();
  await button('Open Agent Arcade').click();
  await open();
  await button('My videos').click();
  await button('Orbit Mix').waitFor();
  assert.equal(await game.locator('.rr-collection .rr-row').count(), 1);
  await button('Normal').click();
  await button('Start song').click();
  await phase('playing');
  await page.waitForFunction(() => !document.querySelector<HTMLVideoElement>('.rr-video')!.paused);
  await media.evaluate((el: HTMLVideoElement) => el.pause());
  const seek = async (time: number) => {
    await media.evaluate(async (el: HTMLVideoElement, t) => {
      el.currentTime = t;
      await new Promise((resolve) => el.addEventListener('seeked', resolve, { once: true }));
    }, time);
  };
  const rating = (name: string) => game.locator('.rr-feedback[data-rating="' + name + '"]').waitFor();
  // Sample the actual colored arrow path, both before the key event and after
  // the board has advanced. A burst over a centered pad cannot pass this.
  const ink = await game.locator('.rr-board canvas').evaluateHandle((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!;
    const fill = ctx.fill.bind(ctx);
    const positions = new Map<string, number>();
    ctx.fill = function (path?: Path2D | CanvasFillRule, rule?: CanvasFillRule) {
      if (path instanceof Path2D) {
        const transform = ctx.getTransform();
        positions.set(String(ctx.fillStyle), transform.f);
        fill(path, rule);
      } else fill(path);
    };
    return positions;
  });
  async function painted(color: string) {
    return ink.evaluate(async (positions, key) => {
      positions.clear();
      for (let i = 0; i < 6 && !positions.has(key); i++) await new Promise(requestAnimationFrame);
      return positions.get(key);
    }, color);
  }
  await seek(0.36);
  const early = await painted('#be95ff');
  assert.ok(early);
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await rating('Good');
  await game.getByText('140 ms early', { exact: true }).waitFor();
  await seek(0.43);
  assert.equal(await painted('#be95ff'), early);
  await capture('early');
  await seek(0.96);
  const perfect = await painted('#46e7ce');
  assert.ok(perfect);
  await page.keyboard.press('ArrowUp');
  await rating('Perfect');
  await seek(1.05);
  assert.equal(await painted('#46e7ce'), perfect);
  await capture('hold');
  await seek(1.94);
  const late = await painted('#ffcd4a');
  assert.ok(late && late > perfect && perfect > early);
  await page.keyboard.press('ArrowDown');
  await rating('Good');
  await game.getByText('140 ms late', { exact: true }).waitFor();
  await seek(1.98);
  assert.equal(await painted('#ffcd4a'), late);
  await capture('late');
  await seek(2.01);
  await page.keyboard.up('ArrowLeft');
  await rating('Held');
  assert.equal(await score.innerText(), '2,500');
  await seek(2.5);
  await page.keyboard.down('ArrowRight');
  await seek(2.83);
  await page.keyboard.up('ArrowRight');
  await rating('Dropped');
  await seek(3);
  await page.keyboard.press('ArrowLeft');

  const touch = await page.context().newCDPSession(page);
  async function finger(name: string, id: number) {
    const rect = (await button(name + ' arrow').boundingBox())!;
    return { id, x: rect.x + rect.width / 2, y: rect.y + rect.height * 0.65 };
  }
  const down = await finger('Down', 1);
  const up = await finger('Up', 2);
  await seek(4.1);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [down] });
  await seek(4.65);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [down, up] });
  await capture('touch-hold');
  await seek(5.15);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await rating('Held');
  assert.equal(await score.innerText(), '5,500');
  await media.evaluate((el: HTMLVideoElement) => el.play());
  await phase('results');
  // The phase changes before the results card has entered the board.
  const misses = game.locator('.rr-counts span:last-child b');
  await misses.waitFor({ state: 'visible' });
  assert.equal(await misses.innerText(), '1');
  assert.equal(await game.locator('.rr-totals strong').last().innerText(), '0');
  await button('Close game').click();
  await page.reload();
  await button('Open Agent Arcade').click();
  await open();
  await button('My videos').click();
  await button('Orbit Mix').waitFor();
  assert.equal(await game.locator('.rr-collection .rr-row').count(), 1);
  assert.deepEqual(sent, ['POST']);
}

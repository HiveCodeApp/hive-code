import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtempDisposable } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';
import { arcadeGames } from '../packages/extensions/src/games.ts';
import type { ArcadeCheck } from './arcade/check.ts';

const secret = randomUUID();
// TMP may live inside the checkout. Keep Git discovery inside this disposable project.
await using project = await mkdtempDisposable(join(tmpdir(), 'hive-rush-'));
process.env.GIT_CEILING_DIRECTORIES = tmpdir();
const rhythm = process.argv.includes('--rhythm')
  ? (await import('./rhythm-browser.ts')).rhythmAgent(project.path)
  : undefined;
const app = await serve({
  secret,
  port: 0,
  cwd: project.path,
  webRoot: join(process.cwd(), 'apps/web/dist'),
  db: ':memory:',
  limit: 2,
  available: ['demo'],
  simulation: rhythm?.simulate,
  // Don't let the software renderer's host load queue the demo past the race timer.
  sampleHost: () => syntheticSample(),
  sampleGpu: async () => [],
  discover: async () => basicInventory(),
});
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(async (e) => {
  await app.close();
  throw e;
});
async function testArcade() {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    hasTouch: !['--aim', '--pointer', '--gallery'].some((flag) => process.argv.includes(flag)),
  });
  const issues: string[] = [];
  page.on('pageerror', (e) => issues.push(e.message));
  page.setDefaultTimeout(12000);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: 'Agent Arcade' });
  const canvas = page.getByLabel('Rolling course');
  const volume = dialog.getByRole('slider', { name: 'Game volume' });
  const screenshot = async (name: string) =>
    page.screenshot({ path: join(tmpdir(), 'hive-rush-' + name + '.png'), animations: 'disabled' });
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  // Monitor the actual master mix, including the scheduled notes and the rolling loop.
  const meter = await page.evaluateHandle(() => {
    let output: GainNode | undefined;
    let analyser: AnalyserNode | undefined;
    let sweeps = 0;
    const samples = new Float32Array(2048);
    window.AudioContext = class extends AudioContext {
      override createBiquadFilter() {
        const node = super.createBiquadFilter();
        const frequency = node.frequency;
        const ramp = frequency.exponentialRampToValueAtTime.bind(frequency);
        frequency.exponentialRampToValueAtTime = (target, end) => {
          if (target > 2000) sweeps++;
          return ramp(target, end);
        };
        return node;
      }
      override createGain() {
        const node = super.createGain();
        if (!output || output.context !== this) {
          output = node;
          analyser = this.createAnalyser();
          node.connect(analyser);
        }
        return node;
      }
    };
    return () => {
      analyser?.getFloatTimeDomainData(samples);
      return { sweeps, peak: Math.max(...samples), volume: output?.gain.value, state: output?.context.state };
    };
  });
  await button('Open Agent Arcade').click();
  const search = dialog.getByRole('textbox', { name: 'Search games' });
  const grid = dialog.getByRole('group', { name: 'Choose game' });
  const back = button('All games');
  const clearSearch = async () => {
    await button('Clear search').click();
    // Clearing is deferred. Check the full gallery at the original viewport
    // before resizing it or changing the motion preference for another case.
    await grid
      .getByRole('button')
      .nth(arcadeGames.length - 1)
      .waitFor();
    await page.evaluate(async () => {
      await (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition?.finished;
    });
    assert.equal(await grid.getByRole('button').count(), arcadeGames.length);
  };
  await grid.waitFor();
  // A focused game check lives in tests/arcade/<flag>.ts, so a new game adds a file here
  // instead of a branch in this one.
  const focus = process.argv
    .slice(2)
    .find(
      (arg) => arg.startsWith('--') && existsSync(new URL(`./arcade/${arg.slice(2)}.ts`, import.meta.url)),
    );
  if (focus) {
    const { default: check }: { default: ArcadeCheck } = await import(`./arcade/${focus.slice(2)}.ts`);
    const summary = await check({ page, dialog, search, grid, back, button });
    assert.deepEqual(issues, []);
    console.log(summary);
    return;
  }
  if (rhythm) {
    const { checkRhythm } = await import('./rhythm-browser.ts');
    await checkRhythm(page, () => meter.evaluate((read) => read()), rhythm);
    assert.deepEqual(issues, []);
    console.log(
      'Rooftop Rhythm passed playback, holds, keyboard and touch chords, timing, local videos and automatic agent import',
    );
    return;
  }
  if (process.argv.includes('--floe')) {
    const { checkFloe } = await import('./floe-browser.ts');
    await checkFloe(page);
    assert.deepEqual(issues, []);
    console.log(
      'Floe Fox passed melting, routes, undo, thread notices, docking, touch, records and reduced motion',
    );
    return;
  }
  if (process.argv.includes('--vault')) {
    const { checkVault } = await import('./vault-browser.ts');
    await checkVault(page);
    assert.deepEqual(issues, []);
    console.log(
      'Vault Tanks passed gallery, local duo, scoring, transitions, approval, docking, touch and replay',
    );
    return;
  }
  assert.equal(await grid.getByRole('button').count(), arcadeGames.length);
  const scenes = await grid.locator('[data-art]').evaluateAll(async (tiles) => {
    const sources = new Set<string>();
    for (const tile of tiles) {
      const image = new Image();
      image.src = JSON.parse(getComputedStyle(tile).backgroundImage.slice(4, -1));
      await image.decode();
      sources.add(image.src);
    }
    return sources.size;
  });
  assert.equal(scenes, arcadeGames.length, 'each game has its own gameplay preview');
  assert.equal(await canvas.count(), 0);
  await page.waitForTimeout(300);
  assert.ok(await grid.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  await screenshot('gallery');
  await search.fill('zzzzz');
  await dialog.getByText(/No games found/).waitFor();
  await search.press('Escape');
  await button('Lock Shift').waitFor();
  await search.fill('  LoCK ');
  await button('Agent Roll').waitFor({ state: 'detached' });
  assert.equal(await grid.getByRole('button').count(), 1);
  const heights = await dialog.evaluateHandle((el) => {
    const samples = new Set<number>();
    const observer = new ResizeObserver(() => samples.add(el.clientHeight));
    observer.observe(el);
    return { samples, observer };
  });
  await search.press('Enter');
  const lock = dialog.locator('.lock-surface');
  await lock.waitFor();
  await page.waitForTimeout(300);
  assert.ok(
    await heights.evaluate(({ samples, observer }) => {
      observer.disconnect();
      return samples.size > 2;
    }),
    'Arcade animates the intermediate sizes between the gallery and game',
  );
  await screenshot('lock');
  assert.equal(await dialog.locator('.lock-count').textContent(), '100');
  assert.equal(await dialog.getByRole('group', { name: 'Lock Shift mode' }).getByRole('button').count(), 2);
  assert.equal(await button('Classic').getAttribute('aria-pressed'), 'true');
  await button('Sequences').click();
  assert.equal(await dialog.locator('.lock-count').textContent(), '100');
  assert.equal(await dialog.locator('.lock-dot').count(), 1);
  await screenshot('sequences');
  await button('Classic').click();
  await page.keyboard.press('Space');
  await page.waitForFunction((read) => read().peak > 0.0005, meter);
  // After the start chime, only the much quieter looping synth remains.
  await page.waitForTimeout(600);
  const ambience = await meter.evaluate((read) => read().peak);
  assert.ok(ambience > 0.0005 && ambience < 0.015);
  await page.waitForFunction(() => {
    const line = document.querySelector('.lock-line')!.getBoundingClientRect();
    const dot = document.querySelector('.lock-dot')!.getBoundingClientRect();
    return (
      Math.hypot(
        line.x + line.width / 2 - dot.x - dot.width / 2,
        line.y + line.height / 2 - dot.y - dot.height / 2,
      ) <
      dot.width / 2
    );
  });
  await page.keyboard.press('Space');
  await dialog.getByText('1/100 open').waitFor();
  assert.equal(await dialog.locator('.lock-count').textContent(), '99');
  await page.keyboard.press('p');
  await button('Resume Lock Shift').waitFor();
  await page.waitForFunction((read) => read().peak === 0, meter);
  await back.click();
  assert.equal(await search.inputValue(), '  LoCK ');
  await clearSearch();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  await screenshot('gallery-phone');
  await button('Lock Shift').tap();
  await button('Resume Lock Shift').waitFor();
  await page.waitForTimeout(300);
  await screenshot('lock-phone');
  await lock.tap();
  await lock.tap();
  await dialog.getByText('Too early!').waitFor();
  await button('Reset Lock Shift').click();
  await button('Start Lock Shift').tap();
  await button('Mute game sound').tap();
  await page.waitForFunction((read) => read().peak === 0, meter);
  await button('Unmute game sound').tap();
  await page.waitForFunction((read) => read().peak > 0.0005, meter);
  await dialog.getByText('Too late!').waitFor();
  await page.waitForFunction((read) => read().peak === 0, meter);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await back.click();
  assert.equal(
    await dialog.locator('.rush-play').evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
  );
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1280, height: 800 });
  // Measure submissions instead of wall time so software WebGL and busy
  // hosts can exercise the same startup budget. Warm-up stays offscreen.
  const startup = await page.evaluateHandle(() => {
    const gl = WebGL2RenderingContext.prototype;
    const original = gl.clear;
    const surfaces = new Set<HTMLCanvasElement | OffscreenCanvas>();
    let visible = 0,
      warm = 0,
      duplicate = false,
      submitted = false;
    gl.clear = function (mask) {
      surfaces.add(this.canvas);
      if (this.canvas instanceof HTMLCanvasElement && this.canvas.isConnected) {
        visible++;
        if (submitted) duplicate = true;
        submitted = true;
        requestAnimationFrame(() => {
          submitted = false;
        });
      } else warm++;
      original.call(this, mask);
    };
    return () => {
      gl.clear = original;
      return { visible, warm, duplicate, surfaces: surfaces.size };
    };
  });
  await button('Agent Roll').hover();
  assert.equal(await canvas.count(), 0);
  await button('Agent Roll').click();
  await canvas.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await screenshot('approach');
  await page.waitForTimeout(1850);
  await screenshot('start');
  const frames = await startup.evaluate((read) => read());
  assert.equal(frames.surfaces, 1, 'the opening reuses a single WebGL canvas');
  assert.ok(frames.warm <= 1 && frames.visible > 0);
  assert.equal(frames.duplicate, false, 'only one scene submission per animation frame');
  const picker = button('Choose course');
  const gallery = dialog.getByRole('region', { name: 'Course gallery' });
  await page.evaluate(() => {
    localStorage.setItem('arcade.roll.v2.best.0', '13.776');
    localStorage.setItem(
      'arcade.roll.v3.best.1',
      JSON.stringify({ seconds: 24.579, coins: 9, recordedAt: Date.now() }),
    );
  });
  await picker.click();
  assert.equal(await gallery.locator('.roll-card').count(), 32);
  assert.equal(await button('Sky Terrace').getAttribute('aria-current'), 'true');
  assert.match(await button('Cold Start').innerText(), /0:13.776.*—\/9/s);
  assert.match(await button('Branch Point').innerText(), /0:24.579.*9\/13/s);
  await gallery.locator('canvas[data-level="5"][data-ready]').waitFor();
  await page.waitForTimeout(250);
  await screenshot('courses');
  await button('Precision drops').click();
  assert.equal(await gallery.locator('.roll-card:visible').count(), 8);
  await gallery.locator('canvas[data-level="7"][data-ready]').waitFor();
  await page.waitForTimeout(250);
  await screenshot('drops');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await screenshot('courses-phone');
  assert.ok(await gallery.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({ width: 1280, height: 800 });
  await gallery.getByRole('button', { name: /^All/ }).click();
  for (const card of await gallery.locator('.roll-card').all()) {
    await card.scrollIntoViewIfNeeded();
    const preview = card.locator('canvas[data-ready]');
    await preview.waitFor();
    assert.ok(
      await preview.evaluate((c: HTMLCanvasElement) => {
        const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        return c.clientHeight > 90 && data.some((v, i) => i % 4 === 3 && v === 255);
      }),
    );
  }
  await page.keyboard.press('Escape');
  await picker.waitFor();
  const choose = async (name: string) => {
    await picker.click();
    await button(name).click();
    await dialog.locator('.rush-picker span', { hasText: name }).waitFor();
  };
  for (const [value, name] of [
    ['7', 'Orbit Drop'],
    ['13', 'Clock Tower'],
    ['14', 'Afterburner'],
    ['20', 'First Frost'],
    ['26', 'Red Alert'],
    ['31', 'Overdrive'],
  ]) {
    await choose(name);
    await page.waitForTimeout(600);
    await screenshot('course-' + value);
  }
  await button('Pause').click();
  await choose('Red Alert');
  assert.equal(await meter.evaluate((read) => read().sweeps), 0);
  await page.keyboard.down('ArrowUp');
  await dialog.getByText('Red tile · Try again').waitFor({ timeout: 45000 });
  assert.equal(await meter.evaluate((read) => read().sweeps), 1, 'one wind sweep during sustained speed');
  await page.keyboard.up('ArrowUp');
  await picker.waitFor();
  assert.match(await picker.innerText(), /Red Alert/);
  await choose('Cold Start');
  await dialog.locator('.rush-hud .roll-record', { hasText: '0:13.776' }).waitFor();
  assert.equal(await volume.inputValue(), '30');
  await volume.fill('62');
  await volume.press('ArrowUp');
  assert.equal(await volume.inputValue(), '63');
  await page.waitForFunction((read) => Math.abs((read().volume ?? 0) - 0.63) < 0.001, meter);
  assert.equal(await dialog.locator('.rush-stat').last().innerText(), '0:45.0');
  await button('Mute game sound').click();
  assert.equal(await volume.inputValue(), '0');
  await button('Unmute game sound').click();
  assert.equal(await volume.inputValue(), '63');
  await page.evaluate(() => document.documentElement.classList.add('desktop-frame'));
  await page.setViewportSize({ width: 720, height: 540 });
  await page.waitForTimeout(200);
  await screenshot('compact');
  assert.ok(
    await dialog.evaluate(
      (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
    ),
  );
  await page.evaluate(() => document.documentElement.classList.remove('desktop-frame'));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction((read) => read().peak > 0.0005, meter);
  await page.waitForFunction(() => document.querySelector('.rush-stat')?.textContent?.startsWith('1'));
  await page.keyboard.up('ArrowUp');
  await screenshot('rolling');
  await page.keyboard.press('p');
  await dialog.getByRole('heading', { name: 'Paused' }).waitFor();
  await page.waitForFunction((read) => read().peak === 0, meter);
  await back.click();
  await button('Signal Link').click();
  assert.equal(await volume.inputValue(), '63');
  await dialog.getByRole('button', { name: /Rotate tile 1,/ }).click();
  await dialog.getByText(/1 move/).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot('link-phone');
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({ width: 1280, height: 800 });
  await screenshot('link');
  await back.click();
  await button('Agent Roll').click();
  await dialog.getByRole('heading', { name: 'Paused' }).waitFor();
  await back.click();
  await button('Signal Link').click();
  await dialog.getByText(/1 move/).waitFor();
  // Finish the first deterministic puzzle after returning from the running game.
  const tiles = dialog.getByRole('button', { name: /^Rotate tile / });
  for (const [index, turns] of [2, 2, 0, 2, 0, 1, 2, 2, 1, 0, 0, 2, 3, 2, 2, 1].entries()) {
    for (let n = 0; n < turns; n++) await tiles.nth(index).click();
  }
  await button('Next network').click();
  assert.equal(await tiles.count(), 25);
  await back.click();
  await button('Agent Roll').click();
  // Keep software WebGL light while exercising an approval mid-race.
  await page.setViewportSize({ width: 640, height: 480 });
  await button('Resume').click();
  await dialog.locator('.rush-count').waitFor({ state: 'detached' });
  const decisions: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/command')) decisions.push(r.postDataJSON().command.kind);
  });
  await page.evaluate(async () => {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: crypto.randomUUID(),
        command: { kind: 'create', provider: 'demo', prompt: '/approval private-marker' },
      }),
    });
    if (!response.ok) throw Error('Demo failed');
  });
  await button('Waiting for you').waitFor();
  assert.ok(await back.isEnabled());
  assert.equal(await button('Resume').count(), 0);
  assert.doesNotMatch(await dialog.innerText(), /private-marker|simulated edit/);
  const clock = dialog.locator('.rush-stat').last();
  const now = await clock.innerText();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await clock.filter({ hasNotText: now }).waitFor();
  assert.deepEqual(decisions, ['create']);
  await screenshot('decision');
  await button('Waiting for you').click();
  await dialog.waitFor({ state: 'detached' });
  await button('Deny').click();
  await page.getByText('Edit declined.').waitFor();
  assert.deepEqual(decisions, ['create', 'decide']);
  await button('Open Agent Arcade').click();
  await button('Agent Roll').click();
  await canvas.waitFor();
  assert.equal(await volume.inputValue(), '63');
  await button('Resume').waitFor();
  assert.notEqual(await dialog.locator('.rush-stat').last().innerText(), '0:45.0');
  await button('Restart course').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await screenshot('mobile');
  assert.ok(
    await dialog.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
    ),
  );
  const box = await canvas.boundingBox();
  assert.ok(box);
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 195, y: box.y + box.height * 0.75 }],
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: 195, y: box.y + box.height * 0.75 - 55 }],
  });
  await page.waitForFunction(
    () => !document.querySelector('.rush-stat:last-child')?.textContent?.includes('0:45.0'),
  );
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await button('Expand game').click();
  await button('Fit to window').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await button('Open Agent Arcade').click();
  await button('Agent Roll').click();
  await dialog.getByRole('heading', { name: 'Paused' }).waitFor();
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction((read) => read().state === 'closed', meter);
  await page.reload();
  await button('Open Agent Arcade').click();
  await button('Agent Roll').click();
  assert.equal(await volume.inputValue(), '63');
  await button('Close game').click();
  assert.deepEqual(issues, []);
  console.log(
    'Agent Arcade passed · steering, touch, private activity, uninterrupted play, thread decision, resume and exit',
  );
}
try {
  await testArcade();
} finally {
  await browser.close();
  await app.close();
}

import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';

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
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: true });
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
  await grid.waitFor();
  if (process.argv.includes('--league-tokenwild')) {
    const tokens = () => page.evaluate(() => JSON.parse(localStorage.getItem('tokenwild.save')!).game.tokens);
    for (const mode of ['village', 'court', 'field', 'restore']) {
      const village = mode === 'village' || mode === 'restore';
      const name = village ? 'Tokenwild' : 'Rush League';
      await search.fill(name);
      await button(name).click();
      const game = dialog.frameLocator('iframe[title="' + name + '"]');
      if (village) {
        await game.locator('#hud').waitFor();
        await game.locator('#loading').waitFor({ state: 'detached' });
        if (mode === 'village') await game.locator('.quickHarvest button').click();
        assert.ok((await tokens()) > 1800, 'harvest persists across games');
      } else {
        await game.locator('#' + mode).click();
        await game.locator('#play').click();
        await game.locator('#stop').waitFor({ timeout: 45000 });
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('p');
        await game.locator('#resume').waitFor();
        if (mode === 'court') {
          await button('Dock activity').click();
          await button('Resume Arcade').click();
          await game.locator('#resume').waitFor();
        }
        await game.locator('#quit').click();
      }
      await back.click();
      await grid.waitFor();
    }
    assert.deepEqual(issues, []);
    console.log('Rush League and Tokenwild passed both sports, dock recovery and harvest persistence');
    return;
  }
  if (process.argv.includes('--stratos')) {
    const { checkStratos } = await import('./stratos-browser.ts');
    await checkStratos(page);
    assert.deepEqual(issues, []);
    console.log('Stratos passed its drill library, aiming, pause, dock, results, replay and simulated standings');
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
  if (process.argv.includes('--aim')) {
    await screenshot('aim-gallery');
    await search.fill('aim');
    await button('Agent Roll').waitFor({ state: 'detached' });
    await search.press('Enter');
    const stage = dialog.locator('.aim');
    const field = stage.locator('canvas');
    const live = dialog.locator('.aim[data-phase="live"]');
    const score = stage.locator('.aim-top span').first();
    const shot = async (name: string) => {
      await page.waitForTimeout(350);
      await dialog.screenshot({ path: join(tmpdir(), 'hive-aim-' + name + '.png') });
    };
    await button('Start drill').waitFor();
    await shot('title');
    const setup = dialog.getByRole('dialog', { name: 'Valorant sensitivity' });
    const mouse = dialog.getByRole('button', { name: /Valorant sens/ });
    const sens = setup.getByLabel('In-game sensitivity');
    const dpi = setup.getByLabel('Valorant DPI');
    const hiveDpi = setup.getByLabel('Hive mouse DPI');
    await mouse.click();
    await setup.waitFor();
    assert.equal(await sens.inputValue(), '0.35');
    assert.equal(await dpi.inputValue(), '1600');
    assert.ok(await hiveDpi.isDisabled());
    await setup.getByText('560 eDPI · 23.33 cm/360°').waitFor();
    await shot('sensitivity');
    await dpi.fill('0');
    assert.ok(await button('Apply settings').isDisabled());
    await dpi.fill('1600');
    await sens.fill('0.42');
    await setup.getByLabel('Different DPI in Hive').check();
    await hiveDpi.fill('800');
    await setup.getByText('672 eDPI · 19.44 cm/360°').waitFor();
    await button('Apply settings').click();
    await setup.waitFor({ state: 'hidden' });
    await mouse.filter({ hasText: '0.42' }).waitFor();
    await button('Start drill').click();
    await live.waitFor();
    await shot('live');
    assert.equal(await field.evaluate((el) => document.pointerLockElement === el), true);
    // Move below the helmet and verify the body doesn't score. Reverse the
    // relative motion exactly, independent of the OS pointer acceleration.
    const move = (dy: number) =>
      page.evaluate((movementY) => document.dispatchEvent(new MouseEvent('mousemove', { movementY })), dy);
    // 20 counts misses at the compensated 0.84 but would hit at 0.42.
    await move(20);
    await page.mouse.down();
    await page.mouse.up();
    assert.equal(await score.textContent(), '0');
    await move(-20);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction(() => Number(document.querySelector('.aim-top span')?.textContent) > 0);
    assert.equal(await stage.locator('.aim-task [data-lit=true]').count(), 1);
    assert.equal(await stage.locator('.aim-reticle i').evaluate((el) => el.clientWidth), 22);
    await page.keyboard.down('d');
    await page.waitForTimeout(180);
    await page.keyboard.up('d');
    await stage.locator('.aim-sheet').evaluate((el) => {
      const observer = new MutationObserver(() => {
        const fade = el
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
        if (fade) {
          fade.pause();
          fade.currentTime = 75;
          observer.disconnect();
        }
      });
      observer.observe(el, { attributes: true, attributeFilter: ['data-visible'] });
    });
    await page.keyboard.press('p');
    await button('Resume').waitFor();
    const opacity = await stage.locator('.aim-sheet').evaluate((el) => Number(getComputedStyle(el).opacity));
    assert.ok(opacity > 0 && opacity < 1);
    await shot('transition');
    await stage.locator('.aim-sheet').evaluate((el) => el.getAnimations().forEach((a) => a.play()));
    await page.waitForFunction(() => !document.pointerLockElement);
    const frozen = await stage.locator('.aim-top strong').textContent();
    await back.click();
    await button('Aim Relay').click();
    await button('Resume').waitFor();
    await shot('pause');
    assert.equal(await stage.locator('.aim-top strong').textContent(), frozen);
    await button('Resume').click();
    await live.waitFor();
    await page.evaluate(() => document.exitPointerLock());
    await button('Resume').waitFor();
    await button('Change drill').click();
    await button('Tracking').click();
    await button('Start drill').click();
    await live.waitFor();
    await shot('gold');
    assert.ok(await stage.locator('.aim-task i').evaluate((el) => el.clientWidth > 100));
    assert.equal(await stage.getAttribute('data-gold'), 'true');
    await page.keyboard.press('p');
    await button('Change drill').click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Head clicks').click();
    await shot('phone');
    await mouse.tap();
    await setup.waitFor();
    assert.equal(await hiveDpi.inputValue(), '800');
    assert.equal(await sens.inputValue(), '0.42');
    assert.equal(await setup.evaluate((el) => el.getAnimations().length), 0);
    await shot('sensitivity-phone');
    await setup.getByLabel('Different DPI in Hive').uncheck();
    await button('Apply settings').tap();
    assert.equal(await page.evaluate(() => localStorage.getItem('arcade.aim.hiveDpi')), '0');
    await button('Start drill').tap();
    await live.waitFor();
    assert.equal(await stage.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    assert.equal(await page.evaluate(() => document.pointerLockElement === null), true);
    const box = (await field.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await shot('touch');
    const total = Number(await score.textContent());
    assert.ok(total > 0);
    await dialog.locator('.aim[data-phase="results"]').waitFor({ timeout: 52000 });
    await shot('results');
    assert.equal(await page.evaluate(() => localStorage.getItem('arcade.aim.click')), String(total));
    assert.equal(await page.evaluate(() => localStorage.getItem('arcade.aim.sensitivity')), '0.42');
    await button('Play again').tap();
    assert.equal(await score.textContent(), '0');
    await button('Close game').click();
    assert.deepEqual(issues, []);
    console.log(
      'Aim Relay passed mouse capture, scoring, fades, resume, tracking, touch, records and replay',
    );
    return;
  }
  if (process.argv.includes('--midway')) {
    await screenshot('midway-library');
    await search.fill('midway');
    await button('Agent Roll').waitFor({ state: 'detached' });
    await search.press('Enter');
    const stage = dialog.locator('.midway');
    const play = (round: number) => dialog.locator(`.midway[data-round="${round}"][data-phase="play"]`);
    const shot = async (name: string) => {
      await page.waitForTimeout(350);
      await stage.screenshot({ path: join(tmpdir(), 'hive-rush-midway-' + name + '.png') });
    };
    await button('Start tour').waitFor();
    await shot('start');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('title-phone');
    await page.setViewportSize({ width: 1280, height: 800 });
    // Use the same timeline as the live game to lead moving targets, without a test hook in the app.
    const { Tour, stageSize } = await import('../apps/web/src/rush/midway/tour.ts');
    const { craters } = await import('../apps/web/src/rush/midway/waves.ts');
    const elapsed = await dialog.evaluateHandle((el) => {
      let started = 0;
      new MutationObserver(() => {
        started = performance.now();
      }).observe(el, { subtree: true, attributeFilter: ['data-phase'] });
      return () => (performance.now() - started) / 1000;
    });
    const lead = async (round: number) => {
      const box = (await stage.boundingBox())!;
      const size = stageSize(box.width, box.height);
      const game = new Tour();
      game.round = round;
      const arrival = (await elapsed.evaluate((read) => read())) + game.flight;
      const target = game
        .targets(size, false, arrival)
        .filter((t) => !t.prop && t.opacity === 1 && t.y > 140)
        .sort((a, b) => b.radius - a.radius)[0];
      return {
        x: box.x + (target.x * box.width) / size.width,
        y: box.y + (target.y * box.height) / size.height,
      };
    };
    await button('Start tour').click();
    await shot('ready');
    await stage.locator('canvas[data-show=true]').waitFor();
    await shot('preview');
    await play(1).waitFor();
    await shot('bay');
    assert.ok(await stage.evaluate((el) => el.scrollTop === 0 && el.scrollLeft === 0));
    const field = stage.locator('canvas');
    const box = (await field.boundingBox())!;
    const score = stage.locator('.mw-hud b').first();
    const aim = (col: number) =>
      page.mouse.move(box.x + (box.width * ((col % 4) + 0.5)) / 4, box.y + box.height * 0.51);
    for (let i = 0; i < 4 && (await score.textContent()) === '0'; i++) {
      const balloon = await lead(0);
      await page.mouse.click(balloon.x, balloon.y);
      await page.waitForTimeout(250);
    }
    assert.notEqual(await score.textContent(), '0');
    await aim(0);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await stage.screenshot({ path: join(tmpdir(), 'hive-rush-midway-volley.png') });
    for (let i = 1; i <= 14; i++) {
      await aim(i);
      await page.waitForTimeout(175);
    }
    await page.mouse.up();
    assert.notEqual(await score.textContent(), '0');
    const panel = stage
      .locator('.mw-overlay')
      .filter({ has: page.locator('button').filter({ hasText: 'Resume' }) });
    await panel.evaluate((el) => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        for (const a of el.getAnimations()) {
          a.pause();
          a.currentTime = 100;
        }
      });
      observer.observe(el, { attributes: true, attributeFilter: ['data-show'] });
    });
    await page.keyboard.press('p');
    await button('Resume').waitFor();
    const opacity = await panel.evaluate((el) => Number(getComputedStyle(el).opacity));
    assert.ok(opacity > 0 && opacity < 1);
    await shot('fade');
    await panel.evaluate((el) => el.getAnimations().forEach((a) => a.play()));
    const timer = stage.locator('.mw-hud b').last();
    const frozen = await timer.textContent();
    await back.click();
    await button('Midway Magic').click();
    await button('Resume').waitFor();
    await shot('pause');
    assert.equal(await timer.textContent(), frozen);
    await button('Resume').click();
    await stage.locator('[data-low=true]').waitFor({ timeout: 19000 });
    assert.equal(await stage.getAttribute('data-rush'), 'true');
    const countdown = stage.locator('.mw-countdown > div [data-show=true]');
    for (const second of [5, 4, 3, 2, 1]) {
      await countdown.filter({ hasText: String(second) }).waitFor({ timeout: 1800 });
      if (second === 5) await shot('rush');
    }
    await play(2).waitFor({ timeout: 12000 });
    await shot('ducks');
    await page.keyboard.down('ArrowRight');
    await page.keyboard.down('Space');
    await page.waitForTimeout(450);
    await page.keyboard.up('Space');
    await page.keyboard.up('ArrowRight');
    await page.setViewportSize({ width: 390, height: 844 });
    await shot('ducks-phone');
    await play(3).waitFor({ timeout: 27000 });
    await shot('rings-phone');

    const beforeTap = await score.textContent();
    // Try leading a saucer, then aim at the mouths of the fixed craters.
    // Touch dispatch on a busy software renderer can span several game frames.
    const saucer = await lead(2);
    await page.touchscreen.tap(saucer.x, saucer.y);
    const mobile = (await field.boundingBox())!;
    const size = stageSize(mobile.width, mobile.height);
    const holes = craters(size);
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(350);
      if ((await score.textContent()) !== beforeTap) break;
      const hole = holes[i % holes.length];
      await page.touchscreen.tap(
        mobile.x + (hole.x * mobile.width) / size.width,
        mobile.y + ((hole.y - 2.1 * hole.radius) * mobile.height) / size.height,
      );
    }
    await page.waitForTimeout(350);
    assert.notEqual(await score.textContent(), beforeTap);
    await shot('set');
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot('rings');
    await dialog.locator('.midway[data-phase="results"]').waitFor({ timeout: 23000 });
    await shot('score');
    const points = await stage.locator('.mw-final div b').allTextContents();
    const sum = points.reduce((n, text) => n + Number(text.replaceAll(',', '')), 0);
    assert.ok(sum > 0);
    assert.equal(await stage.locator('.mw-final strong').textContent(), sum.toLocaleString('en-US'));
    assert.equal(await page.evaluate(() => localStorage.getItem('arcade.midway.best')), String(sum));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button('Play again').click();
    assert.equal(await score.textContent(), '0');
    assert.equal(await stage.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    let offline = true;
    await page.route('**/api/state', (route) =>
      offline ? route.abort('internetdisconnected') : route.continue(),
    );
    const lost = dialog.getByText('Connection lost');
    await lost.waitFor();
    const heldTime = await timer.textContent();
    offline = false;
    await lost.waitFor({ state: 'hidden' });
    await button('Resume').waitFor();
    assert.equal(await timer.textContent(), heldTime);
    await button('Resume').click();
    await button('Close game').click();
    assert.deepEqual(issues, []);
    console.log('Midway Magic passed timed tour, pause, scoring, record, replay and reduced motion');
    return;
  }
  const focused = process.argv.includes('--swarm');
  if (focused) {
    await checkSwarm();
    assert.deepEqual(issues, []);
    console.log('Swarm Survival passed class selection, pause, upgrade, gear preview and equipment');
    return;
  }
  assert.equal(await grid.getByRole('button').count(), 12);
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
  assert.equal(scenes, 12, 'each game has its own gameplay preview');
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
  await button('Clear search').click();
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
  await checkSwarm();
  async function checkSwarm() {
    const swarm = (phase: string) => dialog.locator(`.swarm-stage[data-phase="${phase}"]`);
    const panel = dialog.locator('.swarm-panel[data-active="true"]');
    await search.fill('swarm');
    await button('Lock Shift').waitFor({ state: 'detached' });
    await search.press('Enter');
    await swarm('ready').waitFor();
    assert.equal(await panel.locator('.swarm-robot:disabled').count(), 2);
    const classes = panel.locator('.swarm-class');
    assert.equal(await classes.count(), 3);
    const assertFits = async () =>
      assert.ok(
        await panel.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
        ),
      );
    await screenshot('swarm-ready');
    await assertFits();
    if (focused) {
      // Sample both check marks in the same frame of a class change.
      const opacity = await classes.evaluateAll(async (buttons) => {
        (buttons[1] as HTMLButtonElement).click();
        await new Promise(requestAnimationFrame);
        return buttons.slice(0, 2).map((el) => {
          const mark = el.querySelector('svg')!;
          for (const animation of mark.getAnimations()) {
            animation.pause();
            animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
          }
          return Number(getComputedStyle(mark).opacity);
        });
      });
      assert.ok(opacity.every((value) => value > 0 && value < 1));
      await page.screenshot({ path: join(tmpdir(), 'hive-rush-swarm-class-changing.png') });
      await panel.evaluate((el) => {
        for (const animation of el.getAnimations({ subtree: true })) animation.play();
      });
    } else await classes.nth(1).click();
    assert.equal(await classes.nth(1).getAttribute('aria-pressed'), 'true');
    await page.setViewportSize({ width: 390, height: 844 });
    await screenshot('swarm-ready-phone');
    await assertFits();
    await classes.first().tap();
    await page.setViewportSize({ width: 1280, height: 800 });
    await screenshot('swarm-ready-desktop');
    await button('Start run').click();
    await swarm('running').waitFor();
    await page.waitForTimeout(250);
    // Catch and hold the pause overlay halfway through its actual entrance.
    await swarm('running').evaluate((stage) => {
      const observer = new MutationObserver(() => {
        const overlay = stage.querySelector('.swarm-panel[data-active="true"]');
        if (!overlay) return;
        observer.disconnect();
        for (const animation of overlay.getAnimations()) {
          animation.pause();
          animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        }
      });
      observer.observe(stage, { subtree: true, attributeFilter: ['data-active'] });
    });
    await page.keyboard.press('p');
    await swarm('paused').waitFor();
    assert.ok(
      await panel.evaluate((el) => {
        const opacity = Number(getComputedStyle(el).opacity);
        return opacity > 0 && opacity < 1;
      }),
    );
    await page.screenshot({ path: join(tmpdir(), 'hive-rush-swarm-pausing.png') });
    await panel.evaluate((el) => {
      for (const animation of el.getAnimations()) animation.play();
    });
    await button('Resume').click();
    // Screenshot encoding can outlast the first wave of pickups. Capture after the pause check.
    await screenshot('swarm-running');
    await swarm('upgrade').waitFor({ timeout: 20000 });
    assert.equal(await panel.locator('.swarm-choice').count(), 3);
    await screenshot('swarm-upgrade');
    const choices = panel.locator('.swarm-choice');
    const perk = await choices.first().locator('b').innerText();
    await page.keyboard.press('1');
    await swarm('running').waitFor();
    await back.click();
    assert.equal(await search.inputValue(), 'swarm');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button('Swarm Survival').tap();
    await swarm('paused').waitFor();
    assert.match(await panel.innerText(), /Level 2/);
    assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
    assert.ok((await panel.locator('.swarm-inventory').innerText()).includes(perk));
    await screenshot('swarm-phone');
    await button('Resume').tap();
    await swarm('running').waitFor();
    await screenshot('swarm-running-phone');
    if (focused) {
      // A steady course outruns each warning circle. Resolve any extra level-ups on the way.
      for (let i = 0; i < 12; i++) {
        await page.keyboard.down('d');
        await swarm('upgrade').waitFor({ timeout: 45000 });
        await page.keyboard.up('d');
        if ((await panel.locator('strong').innerText()) === 'Equip an item') break;
        await choices.first().tap();
      }
      assert.equal(await panel.locator('strong').innerText(), 'Equip an item');
      await screenshot('swarm-items-phone');
      await assertFits();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await screenshot('swarm-items');
      const previews = await panel
        .locator('.swarm-preview canvas:first-child')
        .evaluateAll((nodes) => nodes.map((node) => (node as HTMLCanvasElement).toDataURL()));
      assert.equal(new Set(previews).size, 3);
      const item = await choices.nth(1).locator('b').innerText();
      await page.keyboard.press('2');
      await swarm('running').waitFor();
      await page.waitForTimeout(350);
      await screenshot('swarm-equipped');
      await page.keyboard.press('p');
      await swarm('paused').waitFor();
      assert.equal(await panel.locator('.swarm-item').innerText(), item);
      assert.ok(
        await panel
          .locator('.swarm-pilot canvas')
          .evaluate((node, expected) => (node as HTMLCanvasElement).toDataURL() === expected, previews[1]),
      );
      await screenshot('swarm-inventory');
      await page.setViewportSize({ width: 390, height: 844 });
      await screenshot('swarm-inventory-phone');
      await assertFits();
    }
    await back.click();
    await button('Clear search').click();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 1280, height: 800 });
  }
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

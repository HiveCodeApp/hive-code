import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { stages } from '../apps/web/src/rush/floe/levels.ts';

// Run in the local demo with rush-browser.ts --floe.
export async function checkFloe(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Agent Arcade' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const game = dialog.locator('.floe-fox');
  const screen = (name: string) => dialog.locator(`.floe-fox[data-screen="${name}"]`).waitFor();
  const field = game.locator('.ff-map[data-leave="false"] .ff-grid');
  const count = (n: number) => game.getByLabel(n + ' of 15 layers melted').waitFor();
  const capture = async (name: string) => {
    await page.waitForTimeout(310);
    await dialog.screenshot({ path: join(tmpdir(), 'hive-floe-' + name + '.png') });
  };
  async function keys(path: string) {
    for (const key of path) await page.keyboard.press(key);
  }
  const stopped = () => dialog.locator('.floe-fox[data-sliding=false]').waitFor();
  async function slides(path: string) {
    for (const key of path) {
      await page.keyboard.press(key);
      await stopped();
    }
  }
  async function fits(sheet: 'paused' | 'levels' | 'clear') {
    // Wait for the tap to open its sheet before measuring or rotating the device.
    await screen(sheet);
    const overflow = await dialog.evaluate((node) =>
      [node, ...node.querySelectorAll('.ff-sheet[data-show=true] .ff-card, .ff-keys')].some(
        (el) => el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2,
      ),
    );
    assert.equal(overflow, false, 'all controls fit');
  }
  const search = dialog.getByLabel('Search games');
  await search.fill('floe');
  await button('Agent Roll').waitFor({ state: 'detached' });
  await search.press('Enter');
  await screen('title');
  assert.equal(await button('Classic').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('ArrowRight');
  assert.equal(await button('Slide').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await button('Classic').getAttribute('aria-pressed'), 'true');
  await capture('title');
  await button('Stage select').click();
  assert.ok(await button('Stage 2 · Snowcap').isDisabled());
  await button('Back').click();
  await button('How to play').click();
  await screen('guide');
  await button('Got it').click();
  await button('Play').click();
  await count(0);
  await capture('start');

  // Capture the intermediate position, the sinking tile and the growing pool
  // on the same real hop, without depending on the speed of screenshot encoding.
  const samples = await field.evaluateHandle((grid) => {
    const fox = grid.querySelector('.ff-fox')!;
    const block = grid.querySelector('[data-piece=S] .ff-block')!;
    const ctx = grid.querySelector('canvas')!.getContext('2d')!;
    const size = ctx.canvas.width / 8;
    const x = fox.getBoundingClientRect().left;
    const width = grid.getBoundingClientRect().width / 8;
    const frames = { moving: false, melting: false, liquid: false };
    // A busy software renderer can skip intermediate frames. Sample both
    // real CSS transitions halfway through their respective active periods.
    for (const [element, property] of [
      [fox, 'transform'],
      [block, 'opacity'],
    ] as const) {
      element.addEventListener(
        'transitionrun',
        () => {
          const transition = element
            .getAnimations()
            .find((a) => a instanceof CSSTransition && a.transitionProperty === property);
          if (!transition?.effect) return;
          const { delay, duration } = transition.effect.getTiming();
          const time = transition.currentTime;
          transition.currentTime = (delay ?? 0) + Number(duration) / 2;
          samples.sampleCSS();
          transition.currentTime = time;
        },
        { once: true },
      );
    }
    const samples = {
      frames,
      full: size ** 2,
      read() {
        const data = ctx.getImageData(0, size * 3, size * 3, size).data;
        let filled = 0,
          color = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3]) filled++;
          color += data[i + 1];
        }
        return { filled, color };
      },
      sampleCSS() {
        const dx = fox.getBoundingClientRect().left - x;
        const opacity = Number(getComputedStyle(block).opacity);
        frames.moving ||= dx > 0 && dx < width - 0.1;
        frames.melting ||= opacity > 0 && opacity < 1;
      },
      sample() {
        samples.sampleCSS();
        const { filled } = samples.read();
        if (filled > 0 && filled < size ** 2) frames.liquid = true;
        if (grid.isConnected && !(frames.moving && frames.melting && frames.liquid))
          requestAnimationFrame(samples.sample);
      },
    };
    requestAnimationFrame(samples.sample);
    return samples;
  });
  await page.keyboard.press('ArrowRight');
  await count(1);
  await page.waitForFunction((s) => s.read().filled === s.full, samples);
  assert.deepEqual(await samples.evaluate((s) => s.frames), { moving: true, melting: true, liquid: true });
  await page.keyboard.press('ArrowLeft');
  await count(1);
  await button('Undo').click();
  await count(0);
  await page.waitForFunction((s) => s.read().filled === 0, samples);
  await keys('ddww');
  await count(4);
  await page.waitForFunction((s) => s.read().filled === s.full * 3, samples);
  await capture('water');
  const still = await samples.evaluate((s) => s.read().color);
  await page.waitForFunction(({ s, still }) => s.read().color !== still, { s: samples, still });
  await page.keyboard.press('p');
  await screen('paused');
  const frozen = await samples.evaluate((s) => s.read());
  await page.waitForTimeout(240);
  assert.deepEqual(await samples.evaluate((s) => s.read()), frozen, 'pausing freezes the water');
  await button('Resume').click();
  await button('Hint').click();
  await field.locator('[data-hint=true]').waitFor();
  await keys('dwa');
  await screen('trapped');
  await game.getByRole('button', { name: 'Undo', exact: true }).click();
  await count(6);
  await keys('rddwwdddssdd');
  await screen('clear');
  await game.getByText('Stage clear!', { exact: true }).waitFor();
  await button('Replay').click();
  await keys('ddwwwdsdwdsssdd');
  await screen('clear');
  await game.getByText('Perfect trail!', { exact: true }).waitFor();
  await capture('perfect');
  assert.ok(await button('Next stage').evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Enter');
  await screen('play');
  assert.equal(await game.getAttribute('data-level'), '2');
  await page.keyboard.press('p');
  await screen('paused');
  await page.keyboard.press('d');
  await button('Resume').click();
  await game.getByLabel('0 of 19 layers melted').waitFor();
  await page.keyboard.press('d');
  await button('Dock activity').click();
  await button('Resume Arcade').locator('[data-art="floe"]').waitFor();
  await button('Resume Arcade').click();
  await button('Resume').click();
  await game.getByLabel('1 of 19 layers melted').waitFor();
  await button('All games').click();
  await button('Floe Fox').click();
  await button('Resume').click();

  await page.evaluate(async () => {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: crypto.randomUUID(),
        command: { kind: 'create', provider: 'demo', prompt: '/approval private-marker' },
      }),
    });
    if (!response.ok) throw Error('Demo command failed');
  });
  await button('Waiting for you').waitFor({ timeout: 90000 });
  assert.equal(await game.getAttribute('data-running'), 'true');
  await page.keyboard.press('d');
  await game.getByLabel('2 of 19 layers melted').waitFor();
  assert.doesNotMatch(await dialog.innerText(), /private-marker|simulated edit/);
  await button('Waiting for you').click();
  await button('Deny').click();
  await page.getByText('Edit declined.').waitFor();
  await button('Open Agent Arcade').click();
  await button('Floe Fox').click();
  await button('Resume').click();
  await game.getByLabel('2 of 19 layers melted').waitFor();
  await button('Pause').click();
  await button('Main menu').click();
  await button('Slide').click();
  assert.equal(await button('Slide').getAttribute('aria-pressed'), 'true');
  await button('Stage select').click();
  assert.ok(await button('Stage 2 · Snow Loop').isDisabled());
  await button('Back').click();
  await capture('slide-title');
  await button('Play').click();
  await button('Hint').click();
  await field.locator('[data-hint=true]').waitFor();
  assert.equal(await field.locator('[data-hint=path]').count(), 3);
  await capture('slide-hint');
  assert.equal(await field.locator('.ff-bumper').count(), 4);
  const impacts = await field.evaluateHandle((grid) => {
    const effects = { bump: false, splash: false };
    grid.addEventListener('animationstart', (event) => {
      const { animationName, target } = event as AnimationEvent;
      if (animationName === 'ff-bump' && (target as Element).matches('.ff-hard')) effects.bump = true;
      if (animationName === 'ff-spray') effects.splash = true;
    });
    return effects;
  });
  await keys('a');
  await page.waitForFunction((events) => events.bump, impacts);
  await count(0);
  assert.ok(await button('Undo').isDisabled());
  await keys('w');
  await screen('fallen');
  await game.getByText('Splash!', { exact: true }).waitFor();
  assert.ok(await impacts.evaluate((events) => events.splash));
  await count(3);
  await game.getByRole('button', { name: 'Undo', exact: true }).click();
  await count(0);

  // A quick release still commits to the whole slide. Pause freezes the
  // remaining tiles. An early turn only takes effect at the far corner.
  await keys('dp');
  await screen('paused');
  const pausedCount = await game.locator('.ff-count').getAttribute('aria-label');
  assert.notEqual(pausedCount, '4 of 15 layers melted');
  await page.waitForTimeout(550);
  assert.equal(await game.locator('.ff-count').getAttribute('aria-label'), pausedCount);
  await button('Resume').click();
  await stopped();
  await count(4);
  await slides('a');
  await screen('fallen');
  await count(5);
  await keys('z');
  await count(4);
  await keys('z');
  await count(0);
  await keys('dw');
  await count(6);
  await stopped();
  await keys('a');
  await button('Dock activity').click();
  await button('Resume Arcade').click();
  await button('Resume').click();
  await stopped();
  await count(11);
  await game.getByLabel('Star collected').waitFor();
  await button('Undo').click();
  await count(6);
  await button('Undo').click();
  await count(4);
  await game.getByLabel('Star to collect').waitFor();
  await slides('wasd');
  await screen('clear');
  await game.getByText('Perfect trail!', { exact: true }).waitFor();
  await button('Next stage').click();
  await slides('dsa');
  await screen('fallen');
  await game.getByRole('button', { name: 'Undo', exact: true }).click();
  await game.getByLabel('4 of 19 layers melted').waitFor();
  await button('Pause').click();
  await button('Main menu').click();
  await button('Stage select').click();
  assert.ok(await button('Stage 2 · Snow Loop').isEnabled());
  await button('Back').click();
  await page.reload();
  await button('Open Agent Arcade').click();
  await button('Floe Fox').click();
  assert.equal(await button('Slide').getAttribute('aria-pressed'), 'true');
  await button('Continue').click();
  assert.equal(await game.getAttribute('data-level'), '2');
  await button('Pause').click();
  await button('Main menu').click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Stage select').tap();
  await button('Stage 1 · First Glide').tap();
  const first = await field.boundingBox();
  assert.ok(first);
  // Even a tap on the adjacent tile travels to the block with reduced motion.
  await field.tap({ position: { x: (first.width * 3.5) / 8, y: (first.height * 3.5) / 5 } });
  await count(4);
  await button('Move up').tap();
  await count(6);
  await button('Move down').tap();
  await screen('fallen');
  assert.equal(await game.getAttribute('data-sliding'), 'false');
  assert.equal(await game.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await game.getByRole('button', { name: 'Undo', exact: true }).tap();
  await count(6);
  await button('Pause').tap();
  await fits('paused');
  await page.setViewportSize({ width: 320, height: 568 });
  await fits('paused');
  await capture('small-pause');
  await button('Stage select').tap();
  await fits('levels');
  await button('Back').tap();
  await screen('paused');
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Main menu').tap();
  await button('Classic').tap();
  assert.equal(await button('Classic').getAttribute('aria-pressed'), 'true');
  await capture('phone-title');
  await button('Stage select').tap();
  await fits('levels');
  await button('Stage 1 · First Light').tap();
  const box = await field.boundingBox();
  assert.ok(box);
  await field.tap({ position: { x: (box.width * 2.5) / 8, y: (box.height * 3.5) / 4 } });
  await count(2);
  await button('Move up').tap();
  await count(3);
  const client = await page.context().newCDPSession(page);
  const touch = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ ...touch, y: touch.y - 40 }],
  });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await count(4);
  await capture('phone-play');
  assert.equal(await game.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await button('Pause').tap();
  await fits('paused');
  await page.setViewportSize({ width: 824, height: 396 });
  await fits('paused');
  await button('Stage select').tap();
  await fits('levels');
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('arcade.floe.records')!));
  assert.deepEqual(saved, [{ star: true, melted: 15 }]);
  const slideSaved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('arcade.floe.slide.records')!),
  );
  assert.deepEqual(slideSaved, [{ star: true, melted: 15 }]);

  // A returning player at the last stage can use every special tile together.
  await page.evaluate(
    (prior) => localStorage.setItem('arcade.floe.records', JSON.stringify(prior)),
    stages.slice(0, -1).map(({ total }) => ({ star: true, melted: total })),
  );
  await page.reload();
  await button('Open Agent Arcade').click();
  await button('Floe Fox').click();
  await button('Continue').tap();
  assert.equal(await game.getAttribute('data-level'), '24');
  await capture('last');
  await keys('wdwddsadwwddsdsswddsssaawsaaaaawddwwwawwwds');
  await screen('clear');
  await game.getByText('All 24 lights lit!').waitFor();
  await fits('clear');
  await button('Main menu').click();
  await button('Play again').click();
  await count(0);
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });
}

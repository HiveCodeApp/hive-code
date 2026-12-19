import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Agent Arcade' });
  const action = (name: string) => dialog.locator('[data-do="' + name + '"]').first();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  assert.equal(
    await dialog.getByRole('button', { name: /^(Stratos|Tokenwild|Midway Magic|Swarm Survival)$/ }).count(),
    0,
  );
  await button('Aim Relay').click();
  await button('Aim Relay home').waitFor();
  assert.match(await action('arena').innerText(), /Carbon Grid/i);
  await action('library').click();
  assert.equal(await dialog.locator('#libraryGrid .tile').count(), 24);
  await action('codes').click();
  const code = dialog.getByLabel('Six-digit challenge code');
  await code.fill('123');
  assert.ok(await action('runCode').isDisabled());
  await code.fill('001226');
  const first = await dialog.locator('#preview').innerText();
  assert.match(first, /Simulated median/);
  await action('shuffle').click();
  await code.fill('001226');
  assert.equal(await dialog.locator('#preview').innerText(), first);
  await action('close').click();
  await action('select-17').click();
  await action('tune').click();
  assert.equal(await action('pattern-1').getAttribute('aria-pressed'), 'true');
  await action('pattern-2').click();
  assert.equal(await dialog.locator('.route img').count(), 1);
  await action('apply').click();
  assert.match(await dialog.locator('.style-pick').innerText(), /evasive/i);
  await action('library').click();
  await action('select-0').click();
  await action('tune').click();
  await dialog.getByLabel('Opening').selectOption('0');
  await action('apply').click();
  const canvas = dialog.locator('#game');
  const locked = () => canvas.evaluate((el) => (el.getRootNode() as ShadowRoot).pointerLockElement === el);
  // A rejected request must pause the run instead of silently switching to a free desktop cursor.
  await page.evaluate(() => {
    const request = Element.prototype.requestPointerLock;
    Element.prototype.requestPointerLock = () => {
      Element.prototype.requestPointerLock = request;
      return Promise.reject(new DOMException('Capture denied', 'SecurityError'));
    };
  });
  await action('play').click();
  await dialog.getByText(/Could not capture the mouse/).waitFor();
  await button('Resume').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  assert.ok(await locked());
  // Sweep through the timer and the top edge in a live, resumed round.
  await page.keyboard.press('p');
  await button('Resume').waitFor();
  await button('Dock activity').click();
  await button('Resume Arcade').click();
  await button('Resume').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  await page.waitForFunction((el) => getComputedStyle(el).cursor === 'none', await canvas.elementHandle());
  const fades = await dialog.locator('#gameHud').evaluate(async (canvas) => {
    const ctx = (canvas as HTMLCanvasElement).getContext('2d')!;
    const draw = ctx.fillText;
    const samples: number[] = [];
    ctx.fillText = function (label, ...args) {
      if (label === 'TIME') samples.push(this.globalAlpha);
      draw.call(this, label, ...args);
    };
    try {
      for (const direction of [1, -1]) {
        for (let i = 0; i < 36; i++) {
          window.dispatchEvent(new MouseEvent('mousemove', { movementY: 20 * direction }));
          await new Promise(requestAnimationFrame);
        }
      }
    } finally {
      ctx.fillText = draw;
    }
    return samples;
  });
  assert.ok(fades.includes(0) && fades.some((alpha) => alpha > 0 && alpha < 1));
  assert.equal(fades.at(-1), 1);
  await page.mouse.move(1, 1);
  await page.mouse.move(1279, 799);
  assert.ok(await locked());
  await page.keyboard.press('Escape');
  await button('Resume').waitFor();
  assert.ok(!(await locked()));
  await button('Resume').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  await page.evaluate(() => document.exitPointerLock());
  await button('Leave run').click();

  await page.setViewportSize({ width: 960, height: 560 });
  await button('Aim settings').click();
  const settings = dialog.locator('#layer .settings');
  const apply = action('apply');
  const dpi = settings.getByLabel('Mouse DPI');
  const scale = settings.getByLabel('Sensitivity scale');
  const sens = settings.getByLabel('Sensitivity', { exact: true });
  const cm = settings.getByLabel('cm / 360°');
  const saved = await dpi.inputValue();
  assert.equal(await cm.inputValue(), '40.8214');
  assert.ok(!(await apply.isVisible()));
  await dpi.fill(String(Number(saved) * 2));
  assert.equal(await cm.inputValue(), '20.4107');
  assert.equal(await sens.inputValue(), '0.4');
  await apply.waitFor();
  assert.ok(await settings.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollTop === 0));
  await dpi.fill(saved);
  await apply.waitFor({ state: 'hidden' });
  await scale.selectOption({ label: 'CS2 / Apex' });
  assert.ok(Math.abs(Number(await sens.inputValue()) - 14 / 11) < 1e-8);
  await sens.fill('1');
  assert.equal(await cm.inputValue(), '51.9545');
  await scale.selectOption({ label: 'The Finals' });
  assert.equal(await sens.inputValue(), '22');
  await sens.fill('45');
  assert.equal(await cm.inputValue(), '25.4');
  await cm.fill('28.575');
  assert.equal(await sens.inputValue(), '40');
  assert.equal(await settings.locator('#sense').innerText(), '0.04° / count');
  const names = settings.locator('#profileName');
  const games = settings.locator('#gameProfile');
  const fov = settings.locator('[data-key="fov"]');
  const axis = settings.locator('[data-key="fovAxis"]');
  const arrows = settings.getByLabel('Off-screen target arrows');
  assert.ok(!(await arrows.isChecked()));
  await names.fill('Game A');
  await action('saveProfile').click();
  await fov.fill('72.5');
  await axis.selectOption('1');
  await arrows.check();
  await cm.fill('36');
  await settings.locator('[data-key="cross"]').selectOption('4');
  await names.fill('Game B');
  await action('saveProfile').click();
  await action('close').click();
  await button('Aim settings').click();
  await games.selectOption({ label: 'Game B' });
  assert.equal(await cm.inputValue(), '36');
  assert.equal(await fov.inputValue(), '72.5');
  assert.equal(await axis.inputValue(), '1');
  assert.equal(await settings.locator('[data-key="cross"]').inputValue(), '4');
  assert.ok(await arrows.isChecked());
  // Model a raw-capable device for this single request. Headless Chromium
  // can reject unadjustedMovement and fall back to adjusted pointer lock.
  await page.evaluate(() => {
    const lock = Element.prototype.requestPointerLock;
    Element.prototype.requestPointerLock = async function (options) {
      Element.prototype.requestPointerLock = lock;
      if (!options?.unadjustedMovement) throw new Error('Expected a raw calibration request');
      await lock.call(this);
    };
  });
  await action('calibrate').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  await page.evaluate(() => window.dispatchEvent(new MouseEvent('mousemove', { movementX: 6300 })));
  await page.keyboard.press('p');
  await action('useDpi').click();
  assert.equal(await settings.getByLabel('Hive DPI').inputValue(), '1600');
  assert.equal(await cm.inputValue(), '36');
  await games.selectOption({ label: 'Game A' });
  assert.equal(await cm.inputValue(), '28.575');
  assert.equal(await fov.inputValue(), '103');
  assert.ok(!(await arrows.isChecked()));
  await settings.getByLabel('Direct cursor').check();
  await settings.locator('select[data-key="cross"]').selectOption({ label: 'Ring' });
  const speed = settings.locator('[data-key="cursorSpeed"]');
  await speed.press('End');
  assert.equal(await speed.inputValue(), '3');
  await action('testAim').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  await page.keyboard.press('p');
  await settings.waitFor();
  assert.equal(await sens.inputValue(), '40');
  assert.equal(await settings.locator('select[data-key="cross"]').inputValue(), '3');
  assert.equal(await dialog.locator('#results').count(), 0);
  // The dialog can still be sliding into place. Measure stickiness within it.
  const footerTop = () =>
    settings.evaluate(
      (el) =>
        el.querySelector('.settings-actions')!.getBoundingClientRect().top - el.getBoundingClientRect().top,
    );
  const top = await footerTop();
  await settings.evaluate((el) => (el.scrollTop = el.scrollHeight));
  assert.ok(Math.abs((await footerTop()) - top) < 1);
  await settings.evaluate((el) => (el.scrollTop = 0));
  // Locator.click scrolls automatically. Hit the visible button with the mouse instead.
  await apply.waitFor();
  await settings.locator('.settings-apply').evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });
  const rect = await apply.boundingBox();
  assert.ok(rect);
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await settings.waitFor({ state: 'detached' });
  await action('settings').click();
  assert.equal(await sens.inputValue(), '40');
  assert.equal(await cm.inputValue(), '28.575');
  await action('close').click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await action('duration').click();
  await action('seconds-10').click();
  await action('play').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  assert.ok(await locked());
  const flick = (x: number, y: number) =>
    page.evaluate(
      ([movementX, movementY]) => {
        window.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY }));
      },
      [x, y],
    );
  await page.keyboard.press('p');
  await button('Resume').waitFor();
  await button('Dock activity').click();
  await button('Resume Arcade').click();
  await button('Resume').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  await page.waitForFunction((el) => getComputedStyle(el).cursor === 'none', await canvas.elementHandle());
  // Overshoot the bottom right corner, then return directly to the first
  // target. A cursor accumulating movement beyond the edge misses this shot.
  const area = await canvas.boundingBox();
  assert.ok(area);
  const f = area.width / 2 / Math.tan((103 * Math.PI) / 360);
  await flick(100000, 100000);
  assert.ok(await locked());
  // The saved 300% cursor speed must apply once, including after docking.
  await flick((-area.width / 2 - 0.16 * f + 8) / 3, (-area.height / 2 - 0.128 * f + 8) / 3);
  await page.mouse.down();
  await page.mouse.up();
  await dialog.locator('#results').waitFor({ timeout: 18000 });
  assert.ok(Number(await dialog.locator('.loud').innerText()) > 0);
  await page.mouse.click(2, 2);
  await action('replay').click();
  await canvas.waitFor();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await canvas.waitFor({ state: 'hidden' });
  await action('boards').click();
  await dialog.locator('#boards tr.me').waitFor();
  assert.equal(await dialog.locator('[data-lookup]').count(), 0);
  await button('All games').click();
  await button('Aim Relay').click();
  await dialog.locator('#boards').waitFor();
  await button('Close game').click();
  return 'Aim Relay passed its library, settings, mouse capture, aiming, pause, dock, results and replay checks';
};
export default check;

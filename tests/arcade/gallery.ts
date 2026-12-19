import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, dialog, grid, button, back }) => {
  await page.addInitScript(`
    window.hiveDesktop = { customTitle: true, arcade: {
      onAction() { return () => {}; }, close() {}
    }};
    localStorage.setItem('rush-league-2', JSON.stringify({ detail: 'speed' }));
  `);
  await page.reload();
  await button('Open Agent Arcade').click();
  await grid.waitFor();
  await dialog.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
  });

  // A stationary press at the lower edge used to end on the grid when
  // the hover animation lifted the entire button by three pixels.
  const aim = button('Aim Relay');
  const box = await aim.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height - 1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await aim.evaluate(async (el) => {
    for (const animation of el.getAnimations()) {
      animation.pause();
      animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
    }
  });
  assert.ok(await aim.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y }));
  await page.mouse.up();
  await button('Aim Relay home').waitFor();
  await back.click();

  // A drag off a tile must cancel. A completed press should work even
  // without the click that normally follows pointerup.
  await button('Lock Shift').hover();
  await page.mouse.down();
  await button('Signal Link').hover();
  await page.mouse.up();
  assert.ok(await grid.isVisible());
  await grid.evaluate((el) => el.addEventListener('click', (e) => e.stopPropagation(), { capture: true }));
  await button('Lock Shift').click();
  await button('Start Lock Shift').waitFor();
  await back.click();
  await button('Signal Link').press('Enter');
  await dialog.locator('.circuit-grid').waitFor();
  await back.click();

  for (const [name, selector] of [
    ['Rooftop Rhythm', '.rr-menu'],
    ['Floe Fox', '.floe-fox'],
    ['Vault Tanks', '.vault-tanks'],
    ['Emberwing', '.ember-flight'],
    ['Agent Roll', '[aria-label="Rolling course"]'],
    ['Rush League', 'iframe[title="Rush League"]'],
  ]) {
    await button(name).click();
    await dialog.locator(selector).waitFor({ timeout: 30000 });
    if (name === 'Rush League')
      await dialog.frameLocator(selector).locator('#court').waitFor({ timeout: 45000 });
    await back.click();
  }
  await button('Close game').click();
  return 'Desktop Arcade opened the bundled games and passed hover, cancelled press and keyboard checks';
};
export default check;

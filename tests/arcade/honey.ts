import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, button, dialog, back }) => {
  const start = button('Start Honey Hop');
  const board = button('Hop in Honey Hop');
  const resume = button('Resume Honey Hop');
  const retry = button('Retry Honey Hop');
  const distance = dialog.locator('.honey-distance b');
  const paused = dialog.locator('.honey-card').filter({ hasText: 'Paused' });
  await button('Honey Hop').click();
  await start.press('ArrowUp');
  await distance.filter({ hasText: /^1$/ }).waitFor();
  await dialog.getByLabel('1 of 3 nectar').waitFor();
  await board.press('p');
  await resume.waitFor();
  const opacity = await paused.evaluate((el) => {
    const fade = el.getAnimations().find((a) => (a as CSSTransition).transitionProperty === 'opacity')!;
    fade.pause();
    fade.currentTime = 80;
    const value = Number(getComputedStyle(el).opacity);
    fade.play();
    return value;
  });
  assert.ok(opacity > 0 && opacity < 1);
  await back.click();
  await button('Honey Hop').click();
  await resume.press('Space');
  assert.equal(await distance.textContent(), '1');
  await board.press('w');
  // Waiting in the first cart lane always ends the run.
  await retry.waitFor();
  await dialog.getByText('Wait for a gap between fruit carts.').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 760 });
  await page.waitForTimeout(370);
  await retry.tap();
  await board.waitFor();
  await distance.filter({ hasText: /^1$/ }).waitFor();
  const bounds = await board.boundingBox();
  assert.ok(bounds && bounds.width <= 390);
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 80);
  await page.mouse.up();
  await page.waitForTimeout(320);
  // A downward swipe returned to the start. Another tap can only reach row one.
  await board.tap();
  await page.waitForTimeout(300);
  assert.equal(await distance.textContent(), '1');
  await button('Pause Honey Hop').click();
  await resume.waitFor();
  assert.equal(await paused.evaluate((el) => el.getAnimations().length), 0);
  await button('Reset Honey Hop').click();
  await start.waitFor();
  assert.equal(await distance.textContent(), '0');
  assert.ok(Number(await page.evaluate(() => localStorage.getItem('arcade.honey-hop.best'))) >= 1);
  return 'Honey Hop passed hopping, score, pause, navigation, loss, retry, narrow touch, swipe and reduced motion';
};
export default check;

import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, button, back, dialog }) => {
  await button('Emberwing').click();
  const start = button('Start Emberwing');
  await start.waitFor();
  await page.waitForTimeout(350);
  await start.tap();
  await button('Flap Emberwing').waitFor();
  await page.keyboard.press('p');
  await button('Resume Emberwing').waitFor();
  const panel = dialog.locator('.ember-message').nth(1);
  const middle = await panel.evaluate((el) => {
    const fade = el.getAnimations().find((a) => (a as CSSTransition).transitionProperty === 'opacity');
    if (!fade) return -1;
    fade.pause();
    fade.currentTime = 80;
    const opacity = Number(getComputedStyle(el).opacity);
    fade.play();
    return opacity;
  });
  assert.ok(middle > 0 && middle < 1);
  await back.click();
  await button('Emberwing').click();
  await button('Resume Emberwing').press('Space');
  await button('Retry Emberwing').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(360);
  await button('Retry Emberwing').tap();
  await button('Pause Emberwing').click();
  await button('Resume Emberwing').waitFor();
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  await button('Reset Emberwing').click();
  await start.waitFor();
  return 'Emberwing passed touch, pause, navigation, retry, motion and reset checks';
};
export default check;

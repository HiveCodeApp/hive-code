import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';
const check: ArcadeCheck = async ({ page, button, back }) => {
  await button('Star Tilt').click();
  const board = button('Star Tilt board');
  await board.focus();
  const canvas = board.locator('canvas');
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() =>
    /rotateY\([1-4]/.test(document.querySelector<HTMLCanvasElement>('.tilt-board canvas')!.style.transform),
  );
  await page.keyboard.up('ArrowRight');
  await board.press('p');
  const card = board.locator('.tilt-card').first();
  assert.equal(await card.getAttribute('aria-hidden'), 'false');
  const opacity = await card.evaluate((el) => {
    const anim = el.getAnimations().find((a) => (a as CSSTransition).transitionProperty === 'opacity')!;
    anim.pause();
    anim.currentTime = 90;
    const v = Number(getComputedStyle(el).opacity);
    anim.play();
    return v;
  });
  assert.ok(opacity > 0 && opacity < 1);
  await board.press('p');
  await button('Reset Star Tilt').click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const box = await canvas.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 100);
  await page.waitForFunction(
    () => document.querySelector<HTMLCanvasElement>('.tilt-board canvas')?.style.transform === 'none',
  );
  await page.mouse.up();
  assert.equal(await button('Pause Star Tilt').isEnabled(), true);
  await back.click();
  return 'Star Tilt keyboard, pause transition, reset, drag and reduced motion passed';
};
export default check;

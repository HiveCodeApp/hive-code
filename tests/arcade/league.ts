import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, dialog, search, grid, back, button }) => {
  // Bound the pixel count on software WebGL.
  await page.setViewportSize({ width: 720, height: 540 });
  page.setDefaultTimeout(45_000);
  await page.evaluate(() => {
    localStorage.setItem('rush-league-2', JSON.stringify({ detail: 'speed' }));
  });
  for (const mode of ['court', 'field']) {
    const name = 'Rush League';
    await search.fill(name);
    await button(name).click();
    const game = dialog.frameLocator('iframe[title="' + name + '"]');
    await game.locator('#' + mode).click();
    await game.locator('#play').click();
    // A new venue compiles its shaders and draws its first scene before play.
    await game.locator('#stop').waitFor({ timeout: 90_000 });
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('p');
    await game.locator('#resume').waitFor();
    if (mode === 'court') {
      await button('Dock activity').click();
      await button('Resume Arcade').click();
      await game.locator('#resume').waitFor();
    }
    await game.locator('#quit').click();
    await back.click();
    await grid.waitFor();
  }
  return 'Rush League passed both sports and dock recovery';
};
export default check;

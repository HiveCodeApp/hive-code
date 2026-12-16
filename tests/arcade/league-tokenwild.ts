import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, dialog, search, grid, back, button }) => {
  // Bound the pixel count on software WebGL. Keep real clicks, rendering
  // and storage throughout the switches between the two games.
  await page.setViewportSize({ width: 720, height: 540 });
  page.setDefaultTimeout(45_000);
  await page.evaluate(() => {
    localStorage.setItem('tokenwild.options', JSON.stringify({ quality: 'eco' }));
    localStorage.setItem('rush-league-2', JSON.stringify({ detail: 'speed' }));
  });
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
    }
    await back.click();
    await grid.waitFor();
  }
  return 'Rush League and Tokenwild passed both sports, dock recovery and harvest persistence';
};
export default check;

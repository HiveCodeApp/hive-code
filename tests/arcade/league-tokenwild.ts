import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, dialog, search, grid, back, button }) => {
  // The first frame and input can each span several seconds on software WebGL.
  // Give both games the same allowance as the opening match.
  page.setDefaultTimeout(45_000);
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
      await game.locator('#stop').waitFor();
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

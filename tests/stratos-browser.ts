import assert from 'node:assert/strict';
import type { Page } from 'playwright';

export async function checkStratos(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Agent Arcade' });
  const action = (name: string) => dialog.locator('[data-do="' + name + '"]').first();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Stratos').click();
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
  await action('settings').click();
  await dialog.getByLabel('Direct cursor').check();
  await action('apply').click();
  await action('duration').click();
  await action('seconds-10').click();
  await action('play').click();
  const canvas = dialog.locator('#game');
  await canvas.waitFor();
  const clickTarget = async () => {
    const area = await canvas.boundingBox();
    assert.ok(area);
    // The Classic opening has three known cells at depth 10.
    const x = area.width / 2;
    const y = area.height / 2;
    const f = x / Math.tan((103 * Math.PI) / 360);
    for (const [dx, dy] of [
      [-1.6, -1.28],
      [3.2, 0],
      [-1.6, 1.28],
    ]) {
      await page.mouse.click(area.x + x + (dx * f) / 10, area.y + y + (dy * f) / 10);
    }
  };
  await page.keyboard.press('p');
  await button('Resume').waitFor();
  await button('Dock activity').click();
  await button('Resume Arcade').click();
  await button('Resume').click();
  await page.waitForTimeout(1800);
  await clickTarget();
  await dialog.locator('#results').waitFor({ timeout: 18000 });
  assert.ok(Number(await dialog.locator('.loud').innerText()) > 0);
  await action('replay').click();
  await canvas.waitFor();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await canvas.waitFor({ state: 'hidden' });
  await action('boards').click();
  await dialog.locator('#boards tr.me').waitFor();
  assert.equal(await dialog.locator('[data-lookup]').count(), 0);
  await button('All games').click();
  await button('Stratos').click();
  await dialog.locator('#boards').waitFor();
  await button('Close game').click();
}

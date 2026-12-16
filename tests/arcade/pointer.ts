import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, dialog, button, back }) => {
  // Use the Windows preload's policy, even on a browser with working pointer lock.
  await page.addInitScript(`
    window.hiveDesktop = { customTitle: true, arcade: {
      pointerLock: false,
      onAction() { return () => {}; }
    }};
    localStorage.setItem('arcade.stratos.v1', JSON.stringify({ settings: { direct: false }, runs: [] }));
  `);
  await page.reload();
  await button('Open Agent Arcade').click();
  const probe = await page.evaluateHandle(() => {
    const probe = { requests: 0, lock: Element.prototype.requestPointerLock };
    Element.prototype.requestPointerLock = async () => {
      probe.requests++;
      throw new DOMException('Desktop mouse lock disabled', 'SecurityError');
    };
    return probe;
  });

  await button('Aim Relay').click();
  await dialog.getByText('Direct aim').waitFor();
  await button('Start drill').click();
  const range = dialog.locator('.aim[data-phase="live"] canvas');
  await range.waitFor();
  await range.click();
  await page.waitForFunction(() => Number(document.querySelector('.aim-top span')?.textContent) > 0);
  await button('Pause').click();
  await button('Resume').click();
  await back.click();

  await button('Stratos').click();
  await dialog.locator('[data-do="settings"]').click();
  await dialog.getByText(/Direct aim keeps/).waitFor();
  assert.equal(await dialog.getByLabel('Sensitivity scale').count(), 0);
  assert.equal(await dialog.getByLabel('Direct cursor').count(), 0);
  await dialog.getByLabel('Score display').click();
  await dialog.locator('[data-do="apply"]').click();
  await dialog.locator('#start').click();
  const field = dialog.locator('#game');
  await field.hover();
  await page.mouse.down();
  await back.hover();
  assert.ok(await back.evaluate((el) => el.matches(':hover')));
  await page.mouse.up();
  await back.click();

  await button('Lock Shift').click();
  await button('Sequences').click();
  await button('Start Lock Shift').click();
  await dialog.getByText('Too late!').waitFor();
  assert.equal(await probe.evaluate((p) => p.requests), 0);

  // Simulate a late grant after switching games, bypassing the desktop denial.
  await probe.evaluate((p) => p.lock.call(document.querySelector('.lock-surface')!));
  await page.waitForFunction(() => !document.pointerLockElement);
  await button('Reset Lock Shift').click();
  await button('Start Lock Shift').waitFor();
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });
  await button('Open Agent Arcade').click();
  await button('Lock Shift').click();
  await button('Close game').click();
  return 'Windows Arcade kept the mouse free across Aim Relay, Stratos, Lock Shift and reopening';
};
export default check;

import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, dialog, button, back }) => {
  // Older Stratos saves have no raw mouse preference.
  await page.addInitScript(`
    window.hiveDesktop = { customTitle: true, arcade: {
      prepareRawMouse: async () => true,
      onAction() { return () => {}; }
    }};
    localStorage.setItem('arcade.stratos.v1', JSON.stringify({ settings: { direct: false }, runs: [] }));
  `);
  await page.reload();
  await button('Open Agent Arcade').click();
  const probe = await page.evaluateHandle(() => {
    const probe = {
      requests: [] as boolean[],
      lock: Element.prototype.requestPointerLock,
      deny: false,
      delay: false,
      grant: undefined as (() => Promise<void>) | undefined,
    };
    Element.prototype.requestPointerLock = async function (options) {
      probe.requests.push(!!options?.unadjustedMovement);
      if (probe.deny) throw new DOMException('Raw input unavailable', 'NotSupportedError');
      // Headless Linux rejects unadjustedMovement. Record the raw request,
      // then exercise real Chromium lock and release with synthetic movement.
      if (probe.delay) {
        return new Promise<void>((resolve, reject) => {
          probe.grant = () => probe.lock.call(this).then(resolve, reject);
        });
      }
      return probe.lock.call(this);
    };
    return probe;
  });
  const free = () => page.waitForFunction(() => !document.pointerLockElement);
  const locked = () => page.waitForFunction(() => !!document.pointerLockElement);
  const raw = dialog.getByLabel('Raw mouse input');
  const mouse = dialog.getByRole('button', { name: /Valorant sens/ });
  const action = (name: string) => dialog.locator('[data-do="' + name + '"]').first();

  await button('Aim Relay').click();
  await mouse.click();
  assert.ok(await raw.isChecked());
  await button('Close sensitivity settings').click();
  await free();
  await button('Start drill').click();
  await locked();
  await back.focus();
  await free();
  await button('Resume').click();
  await locked();
  await page.evaluate(() => window.dispatchEvent(new Event('hive-backgrounding')));
  await free();

  // Finish a pending capture after pausing. Even the same canvas must let go.
  await probe.evaluate((p) => (p.delay = true));
  await button('Resume').click();
  await page.waitForFunction((p) => !!p.grant, probe);
  await page.keyboard.press('p');
  await button('Resume').waitFor();
  await probe.evaluate(async (p) => {
    p.delay = false;
    await p.grant!();
  });
  await free();
  await mouse.click();
  await raw.uncheck();
  await button('Apply settings').click();
  await button('Resume').click();
  const range = dialog.locator('.aim[data-phase="live"] canvas');
  await range.click();
  await page.waitForFunction(() => Number(document.querySelector('.aim-top span')?.textContent) > 0);
  await button('Pause').click();
  await button('Resume').click();
  await back.click();

  await button('Stratos').click();
  await action('settings').click();
  assert.ok(await raw.isChecked());
  assert.equal(await dialog.getByLabel('Direct cursor').count(), 0);
  await action('close').click();
  await free();
  await dialog.locator('#start').click();
  await locked();
  // Stratos owns its lock in a shadow root. Both leaving the field and
  // hiding the desktop window must release it without recapturing on focus.
  await back.focus();
  await free();
  await button('Resume').click();
  await locked();
  await page.evaluate(() => window.dispatchEvent(new Event('hive-backgrounding')));
  await free();
  await button('Resume').click();
  await locked();
  // Chromium can deliver pointerlockchange before the Esc key event.
  await page.evaluate(() => document.exitPointerLock());
  await button('Resume').waitFor();
  await page.keyboard.press('Escape');
  await button('Leave run').click();
  await free();
  assert.deepEqual(await probe.evaluate((p) => p.requests.splice(0)), Array(6).fill(true));
  await action('settings').click();
  await raw.uncheck();
  await action('apply').click();
  await dialog.locator('#start').click();
  const field = dialog.locator('#game');
  await field.hover();
  await page.mouse.down();
  await back.hover();
  assert.ok(await back.evaluate((el) => el.matches(':hover')));
  await page.mouse.up();
  await back.click();
  assert.deepEqual(await probe.evaluate((p) => p.requests), []);

  await button('Aim Relay').click();
  await mouse.click();
  assert.equal(await raw.isChecked(), false);
  await raw.check();
  await dialog.getByLabel('In-game sensitivity').fill('0.42');
  await dialog.getByLabel('Valorant DPI').fill('1600');
  await dialog.getByLabel('Different DPI in Hive').check();
  await dialog.getByLabel('Hive mouse DPI').fill('800');
  await dialog.getByText('672 eDPI · 19.44 cm/360°').waitFor();
  await button('Apply settings').click();
  await button('Resume').click();
  await locked();
  await page.keyboard.press('p');
  await free();
  await mouse.click();
  assert.ok(await raw.isChecked());
  assert.equal(await dialog.getByLabel('In-game sensitivity').inputValue(), '0.42');
  await button('Close sensitivity settings').click();
  await probe.evaluate((p) => (p.deny = true));
  await button('Resume').click();
  await button('Direct aim').waitFor();
  assert.deepEqual(await probe.evaluate((p) => p.requests), [true, true]);
  await probe.evaluate((p) => (p.deny = false));
  await back.click();

  await button('Stratos').click();
  await button('Leave run').click();
  await action('settings').click();
  assert.equal(await raw.isChecked(), false);
  await raw.check();
  await dialog.getByLabel('Sensitivity scale').selectOption({ label: 'Valorant' });
  await dialog.getByLabel('Sensitivity', { exact: true }).fill('0.42');
  await dialog.getByLabel('Mouse DPI').fill('1600');
  await dialog.getByLabel('Hive DPI').fill('800');
  await dialog.getByText(/19.44 cm \/ 360°/).waitFor();
  await action('apply').click();
  await action('duration').click();
  await action('seconds-10').click();
  await dialog.locator('#start').click();
  await locked();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await free();
  await button('Resume').click();
  await locked();
  // At 0.0588 degrees per count this lands on the first Grid Rush target
  // (-1.6, 1.28, 10). The uncompensated rotation misses it.
  await page.waitForFunction(
    (canvas) => getComputedStyle(canvas).cursor === 'none',
    await field.elementHandle(),
  );
  await page.evaluate(() => {
    window.dispatchEvent(new MouseEvent('mousemove', { movementX: -155, movementY: -123 }));
  });
  await page.mouse.down();
  await page.mouse.up();
  await dialog.locator('#results').waitFor({ timeout: 20000 });
  await free();
  await back.hover();
  assert.ok(await back.evaluate((el) => el.matches(':hover')));
  const run = await page.evaluate(() => JSON.parse(localStorage.getItem('arcade.stratos.v1')!).runs[0]);
  assert.equal(run.input, 'Raw mouse input');
  assert.equal(run.hits, 1);
  assert.ok(Math.abs(run.config.yaw - 0.0588) < 1e-8);
  await back.click();

  await button('Lock Shift').click();
  await button('Sequences').click();
  await button('Start Lock Shift').click();
  await dialog.getByText('Too late!').waitFor();
  assert.deepEqual(await probe.evaluate((p) => p.requests), [true, true, true, true]);

  // Simulate a late grant after switching games, bypassing the desktop denial.
  await probe.evaluate((p) => p.lock.call(document.querySelector('.lock-surface')!));
  await free();
  await button('Reset Lock Shift').click();
  await button('Start Lock Shift').waitFor();
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });
  await button('Open Agent Arcade').click();
  await button('Lock Shift').click();
  await button('Close game').click();
  return 'Windows Arcade passed default raw aim, opt-out, denial, pause, focus loss, tray, Esc, results and late lock release';
};
export default check;

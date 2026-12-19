import assert from 'node:assert/strict';
import type { ArcadeCheck } from './check.ts';

const check: ArcadeCheck = async ({ page, dialog, button, back }) => {
  // Older Stratos saves have no raw mouse preference.
  await page.addInitScript(`
    window.hiveDesktop = { customTitle: true, arcade: {
      prepareRawMouse: async () => true,
      confineMouse: async () => {
        if (!document.pointerLockElement || sessionStorage.denyClip) return false;
        sessionStorage.clips = String(Number(sessionStorage.clips || 0) + 1);
        return true;
      },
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
  const action = (name: string) => dialog.locator('[data-do="' + name + '"]').first();

  const field = dialog.locator('#game');
  const flickAndClick = async (movementX: number) => {
    await field.evaluate((canvas, movementX) => {
      window.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY: -100000 }));
      canvas.addEventListener('pointerdown', () => canvas.setAttribute('data-shot', 'yes'), { once: true });
    }, movementX);
    await page.mouse.down();
    await page.mouse.up();
    assert.equal(await field.getAttribute('data-shot'), 'yes');
    await field.evaluate((canvas) => canvas.removeAttribute('data-shot'));
    assert.ok(await page.evaluate(() => !!document.pointerLockElement && document.hasFocus()));
  };

  await button('Aim Relay').click();
  await dialog.locator('#start').click();
  await locked();
  await flickAndClick(0);
  assert.equal(await page.evaluate(() => sessionStorage.clips), '1');
  await page.keyboard.press('p');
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
  await button('Leave run').click();
  await action('settings').click();
  assert.ok(await raw.isChecked());
  assert.equal(await dialog.getByLabel('Direct cursor').count(), 0);
  await action('close').click();
  await free();
  await dialog.locator('#start').click();
  await locked();
  // Aim Relay owns its lock in a shadow root. Both leaving the field and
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
  assert.deepEqual(await probe.evaluate((p) => p.requests.splice(0)), Array(5).fill(true));
  await action('settings').click();
  await raw.uncheck();
  await action('apply').click();
  await dialog.locator('#start').click();
  await locked();
  await flickAndClick(-100000);
  assert.equal(await page.evaluate(() => sessionStorage.clips), '5');
  await page.mouse.down();
  await page.mouse.move(0, 0);
  await page.mouse.move(1279, 799);
  await page.mouse.up();
  await locked();
  await page.keyboard.press('p');
  await free();
  await button('Leave run').click();
  assert.deepEqual(await probe.evaluate((p) => p.requests.splice(0)), [false]);
  await action('settings').click();
  assert.equal(await raw.isChecked(), false);
  await raw.check();
  await dialog.getByLabel('Sensitivity scale').selectOption({ label: 'Valorant' });
  await dialog.getByLabel('Sensitivity', { exact: true }).fill('0.42');
  await dialog.getByLabel('Mouse DPI').fill('1600');
  await dialog.getByLabel('Hive DPI').fill('800');
  await dialog.getByText(/19.44 cm \/ 360°/).waitFor();
  await action('apply').click();
  // The DPI check below aims at a known cell. Ordinary openings are shuffled.
  await action('tune').click();
  await dialog.getByLabel('Opening').selectOption('0');
  await action('apply').click();
  await action('duration').click();
  await action('seconds-10').click();
  await probe.evaluate((p) => (p.deny = true));
  await dialog.locator('#start').click();
  await dialog.getByText(/Could not capture the mouse/).waitFor();
  await free();
  await probe.evaluate((p) => (p.deny = false));
  // Chromium can grant pointer lock even if Windows refuses the tighter clip.
  await page.evaluate(() => (sessionStorage.denyClip = 'yes'));
  await button('Resume').click();
  await page.waitForFunction((p) => p.requests.length === 2, probe);
  await dialog
    .getByRole('dialog', { name: 'Run paused' })
    .getByText(/Could not capture the mouse/)
    .waitFor();
  await free();
  await page.evaluate(() => sessionStorage.removeItem('denyClip'));
  await button('Resume').click();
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
  return 'Windows Arcade passed upward flick-and-click, default raw aim, opt-out, denial, pause, focus loss, tray, Esc, results and late lock release';
};
export default check;

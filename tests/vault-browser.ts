import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { rim, table, unit } from '../apps/web/src/rush/vault/workshop.ts';
import { vaults } from '../apps/web/src/rush/vault/vaults.ts';

// Run via rush-browser.ts --vault. Use only public controls, including the
// real gallery session and the demo decision flow.
export async function checkVault(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Agent Arcade' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const game = dialog.locator('.vault-tanks');
  const field = game.getByLabel('Vault Tanks playfield');
  const stage = (phase: string) => dialog.locator(`.vault-tanks[data-phase="${phase}"]`);
  const menu = button('Play solo');
  const snap = async (name: string) => {
    await dialog.screenshot({ path: join(tmpdir(), 'hive-rush-vault-' + name + '.png') });
  };
  async function position(x: number, y: number) {
    const box = await field.boundingBox();
    assert.ok(box);
    const u = (rim + unit * x) / table.w;
    const v = (rim + unit * y) / table.h;
    return box.width < box.height
      ? { x: box.width * v, y: box.height * (1 - u) }
      : { x: box.width * u, y: box.height * v };
  }
  const fits = async () => {
    assert.ok(
      await dialog.evaluate(
        (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
      ),
    );
    const panel = game.locator('.vt-overlay[data-show=true] .vt-panel');
    if (await panel.count()) {
      assert.ok(
        await panel.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
        ),
        'all instructions and actions fit',
      );
    }
  };
  const search = dialog.getByRole('textbox', { name: 'Search games' });
  await search.fill('tanks');
  await button('Agent Roll').waitFor({ state: 'detached' });
  await search.press('Enter');
  await menu.waitFor();
  await page.waitForTimeout(380);
  await snap('menu');

  const fades = await game.evaluateHandle((root) => {
    const samples: string[] = [];
    root.addEventListener('transitionrun', (event) => {
      const element = event.target;
      if (!(element instanceof HTMLElement) || (event as TransitionEvent).propertyName !== 'opacity') return;
      if (!element.matches('.vt-overlay, .vt-menu, .vt-notices > div')) return;
      const animation = element
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
      if (!animation?.effect) return;
      const { duration, delay = 0 } = animation.effect.getTiming();
      animation.currentTime = Number(duration) / 2 + delay;
      const opacity = Number(getComputedStyle(element).opacity);
      if (opacity > 0 && opacity < 1)
        samples.push((element.className || 'notice') + '-' + element.dataset.show);
    });
    return samples;
  });
  await button('How to play').click();
  await button('Got it').waitFor();
  await page.waitForTimeout(250);
  await fits();
  await button('Got it').click();
  await button('Two players').click();
  await stage('ready').waitFor();
  await page.waitForTimeout(280);
  const guard = vaults[0].spawns.find((s) => s.kind === 'guard')!;
  const aim = await position(guard.x, guard.y);
  await field.click({ position: aim });
  // A guest's right stick and trigger must leave the mouse player's reticle alone.
  const pad = await page.evaluateHandle(() => {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 7 }));
    const controller = { axes: [0, 0, 1, 0], buttons, mapping: 'standard' };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value() {
        return [controller];
      },
    });
    return () => Reflect.deleteProperty(navigator, 'getGamepads');
  });
  await stage('play').waitFor();
  await page.waitForTimeout(180);
  assert.ok(
    await field.evaluate((node, p) => {
      const canvas = node as HTMLCanvasElement;
      const box = canvas.getBoundingClientRect();
      const x = (p.x * canvas.width) / box.width,
        y = (p.y * canvas.height) / box.height;
      const pixels = canvas.getContext('2d')!.getImageData(x - 6, y - 6, 12, 12).data;
      for (let i = 0; i < pixels.length; i += 4)
        if (pixels[i] < 170 && pixels[i + 1] > 240 && pixels[i + 2] > 230) return true;
      return false;
    }, aim),
    'blue reticle remains on the top guard',
  );
  await pad.evaluate((remove) => remove());
  await snap('duo');
  await stage('clear').waitFor();
  await game.locator('[aria-label="Player 2 · 1 knockout"]').waitFor({ state: 'attached' });
  await page.waitForFunction(() => localStorage.getItem('arcade.vault.unlocked') === '1');
  assert.equal(await page.evaluate(() => localStorage.getItem('arcade.vault.best.2')), '200');
  await dialog.locator('.vault-tanks[data-mission="2"]').waitFor();
  await page.waitForTimeout(260);
  await page.keyboard.press('p');
  await button('Resume').waitFor();
  assert.equal(await game.getAttribute('data-running'), 'false');
  await fits();
  const transitions = await fades.jsonValue();
  for (const key of ['vt-menu-false', 'vt-overlay-true', 'vt-overlay-false', 'notice-true', 'notice-false'])
    assert.ok(transitions.includes(key), 'missing intermediate frame on ' + key);
  await button('Resume').click();
  await button('All games').click();
  await button('Vault Tanks').click();
  await button('Resume').waitFor();
  assert.equal(await game.getAttribute('data-mission'), '2');
  await button('Resume').click();
  await button('Dock activity').click();
  await button('Resume Arcade').click();
  await button('Resume').waitFor();
  await button('Resume').click();
  await page.evaluate(async () => {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: crypto.randomUUID(),
        command: { kind: 'create', provider: 'demo', prompt: '/approval private-marker' },
      }),
    });
    if (!response.ok) throw Error('Demo command failed');
  });
  await button('Waiting for you').waitFor({ timeout: 90000 });
  assert.equal(await game.getAttribute('data-running'), 'true');
  assert.doesNotMatch(await dialog.innerText(), /private-marker|simulated edit/);
  await button('Waiting for you').click();
  await button('Deny').click();
  await page.getByText('Edit declined.').waitFor();
  await button('Open Agent Arcade').click();
  await button('Vault Tanks').click();
  await button('End run').click();
  await button('Previous mission').click();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await menu.tap();
  await stage('ready').waitFor();
  assert.equal(await game.getAttribute('data-mission'), '1');
  await field.tap({ position: await position(guard.x, guard.y) });
  await game.locator('[aria-label="1 rival left"]').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('arcade.vault.best.1')), '100');
  await button('Drop mine').tap();
  await game.locator('[aria-label="1 mine ready"]').waitFor({ state: 'attached' });
  const stick = game.getByRole('group', { name: 'Drive' });
  const box = await stick.boundingBox();
  assert.ok(box && box.height > 40);
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + 8 }],
  });
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.vt-pad i')!).transform !== 'matrix(1, 0, 0, 1, 0, 0)',
  );
  await page.waitForTimeout(510);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await snap('portrait');
  await button('Pause').tap();
  await fits();
  assert.equal(await game.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await page.setViewportSize({ width: 824, height: 396 });
  await fits();
  await button('End run').tap();
  await button('Previous mission').tap();
  await menu.tap();
  for (let life = 3; life > 0; life--) {
    await stage('ready').waitFor();
    const pos = await position(0.2, 3.5);
    await field.tap({ position: pos });
    await stage('lost').waitFor();
  }
  await button('Play again').waitFor();
  await snap('results');
  await button('Play again').tap();
  await stage('ready').waitFor();
  await game.locator('[aria-label="3 lives"]').waitFor();
  await button('Close game').click();
  await dialog.waitFor({ state: 'detached' });
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';

const secret = randomUUID();
const app = await serve({ secret, port: 0, cwd: tmpdir(), db: ':memory:', limit: 8, available: ['demo'] });
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 840 },
    reducedMotion: 'no-preference',
  });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  await button('Settings').click();
  await button('Machines').click();
  const group = page.getByRole('group', { name: 'Heavy task limit' });
  const auto = group.getByRole('button', { name: 'Auto', exact: true });
  const count = group.locator('output');
  const more = button('Increase heavy task limit');
  const less = button('Decrease heavy task limit');
  await group.waitFor();
  const initial = Number(await count.textContent());
  assert.ok(initial >= 1 && initial < 8);
  assert.equal(await auto.getAttribute('aria-pressed'), 'true');
  const samples = await auto.evaluateHandle((el) => {
    const frames: { selected: string | null; progress: number }[] = [];
    el.addEventListener('transitionrun', (event) => {
      if (!(event instanceof TransitionEvent) || event.propertyName !== 'background-color') return;
      const anim = el
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === 'background-color');
      if (!anim) return;
      anim.currentTime = Number(anim.effect!.getTiming().duration) / 2;
      frames.push({
        selected: el.getAttribute('aria-pressed'),
        progress: anim.effect!.getComputedTiming().progress ?? -1,
      });
    });
    return frames;
  });
  const expectCount = async (n: number) => {
    await group
      .locator('output')
      .filter({ hasText: new RegExp('^' + n + '$') })
      .waitFor();
    await auto.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  };
  await more.click();
  await expectCount(initial + 1);
  assert.equal(await auto.getAttribute('aria-pressed'), 'false');
  await page.screenshot({ path: join(tmpdir(), 'hive-heavy-desktop.png'), animations: 'disabled' });
  await auto.press('Enter');
  await expectCount(initial);
  await group.getByRole('button', { name: 'Auto', pressed: true }).waitFor();
  await page.waitForFunction((frames) => frames.some((frame) => frame.selected === 'true'), samples);
  const frames = await samples.jsonValue();
  for (const selected of ['false', 'true']) {
    assert.ok(
      frames.some((frame) => frame.selected === selected && frame.progress > 0 && frame.progress < 1),
      JSON.stringify(frames),
    );
  }
  await page.getByRole('searchbox').fill('heavy tasks');
  await group.waitFor();
  await page.route('**/api/heavy-turns', (route) => route.fulfill({ status: 409, json: 'Update pending' }), {
    times: 1,
  });
  await more.click();
  await page.getByRole('alert').filter({ hasText: 'Couldn’t save this limit' }).waitFor();
  assert.equal(Number(await count.textContent()), initial);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await more.click();
  await expectCount(initial + 1);
  await less.click();
  await expectCount(initial);
  await auto.click();
  await group.getByRole('button', { name: 'Auto', pressed: true }).waitFor();
  assert.equal(await auto.evaluate((el) => el.getAnimations().length), 0);
  assert.ok(
    await group.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return (
        bounds.left >= 0 && bounds.right <= innerWidth && bounds.width > 0 && el.scrollWidth <= el.clientWidth
      );
    }),
  );
  await page.screenshot({ path: join(tmpdir(), 'hive-heavy-phone.png'), animations: 'disabled' });
  assert.deepEqual(errors, []);
  console.log(
    'Heavy task settings passed · automatic and manual limits, failed save, motion, search and mobile.',
  );
} finally {
  await browser.close();
  await app.close();
}

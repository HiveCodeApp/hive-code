import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { chooseOption } from './dropdown.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  port: 0,
  cwd: tmpdir(),
  db: ':memory:',
  limit: 2,
  available: ['demo'],
  sampleHost: () => syntheticSample(),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
    timezoneId: 'America/New_York',
    reducedMotion: 'no-preference',
  });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('Message', { exact: true });
  const dialog = page.getByRole('dialog');
  const repeat = page.getByRole('combobox', { name: 'Repeat' });
  const zone = page.getByRole('combobox', { name: 'Time zone' });
  const manage = button('Manage schedule');
  const done = () => dialog.waitFor({ state: 'hidden' });
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  await input.fill('Other thread');
  await button('Send').click();
  await page
    .getByText(/This is a simulated run/)
    .first()
    .waitFor();
  await button('New thread').click();
  await input.fill('Check pending builds');
  await button('Schedule').click();
  await button('Tomorrow').click();
  const frames = await page
    .locator('.schedule-expand')
    .last()
    .evaluateHandle((el) => {
      const progress: number[] = [];
      el.addEventListener('transitionrun', (event) => {
        if (!(event instanceof TransitionEvent) || event.propertyName !== 'grid-template-rows') return;
        const anim = el
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows');
        if (!anim) return;
        anim.currentTime = Number(anim.effect!.getTiming().duration) / 2;
        progress.push(anim.effect!.getComputedTiming().progress ?? -1);
      });
      return progress;
    });
  await chooseOption(repeat, 'calendarDay');
  await zone.waitFor();
  await chooseOption(repeat, '');
  await page.waitForFunction((p) => p.length >= 2, frames);
  assert.ok((await frames.jsonValue()).every((p) => p > 0 && p < 1));
  await chooseOption(repeat, 'calendarWeek');
  await chooseOption(zone, 'UTC');
  const runs = page.getByLabel('Total runs');
  await runs.fill('366');
  await button('Set schedule').click();
  await dialog.getByRole('alert').waitFor();
  await runs.fill('3');
  await page.screenshot({ path: join(tmpdir(), 'hive-schedule-desktop.png'), animations: 'disabled' });
  await button('Set schedule').click();
  await done();
  await page.locator('nav .thread-link').filter({ hasText: 'Other thread' }).first().click();
  await page.locator('nav .thread-draft').click();
  await button('Schedule').click();
  assert.equal(await zone.getAttribute('value'), 'UTC');
  assert.equal(await runs.inputValue(), '3');
  await button('Set schedule').click();
  await done();
  await button('Send').click();
  await manage.click();
  await dialog.getByText(/Weekly · 3 left/).waitFor();
  await button('Pause schedule').click();
  await done();
  await manage.filter({ hasText: 'Schedule paused' }).waitFor();
  await page.reload();
  await manage.click();
  assert.ok(await button('Run now').isDisabled());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Edit timing').click();
  await chooseOption(repeat, 'calendarDay');
  await page.getByLabel('Runs left').fill('2');
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.equal(
    await page
      .locator('.schedule-expand')
      .last()
      .evaluate((el) => el.getAnimations().length),
    0,
  );
  await page.screenshot({ path: join(tmpdir(), 'hive-schedule-phone.png'), animations: 'disabled' });
  await button('Save timing').click();
  await done();
  await manage.click();
  await dialog.getByText(/Paused · Daily · 2 left/).waitFor();
  await button('Resume schedule').click();
  await done();
  await manage.click();
  await button('Run now').click();
  await done();
  await page
    .getByText(/This is a simulated run/)
    .first()
    .waitFor();
  await manage.click();
  await dialog.getByText(/Daily · 1 left/).waitFor();
  await page.screenshot({ path: join(tmpdir(), 'hive-schedule-manager.png'), animations: 'disabled' });
  await button('Cancel schedule').click();
  await button('Keep schedule').click();
  await button('Cancel schedule').click();
  await button('Remove schedule').click();
  await done();
  await manage.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log('Schedule browser passed: motion, draft, timezone, pause, edit, resume, run, cancel.');
} finally {
  await browser.close();
  await app.close();
}

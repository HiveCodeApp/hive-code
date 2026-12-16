import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from '../apps/server/src/server.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  port: 0,
  cwd: process.cwd(),
  db: ':memory:',
  limit: 1,
  available: ['demo'],
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 780 } });
  page.setDefaultTimeout(15000);
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const mode = page.locator('.mode-trigger');
  const menu = page.locator('.mode-list');
  const input = page.getByLabel('Message', { exact: true });
  const choose = async (name: string) => {
    await mode.click();
    await button(name).click();
  };
  const icon = (name: string) =>
    page.locator('nav .chosen').getByRole('img', { name: name + ' mode', exact: true });
  async function checkDescriptions() {
    const rows = await menu.locator('button').evaluateAll((items) =>
      items.map((item) => {
        const caption = item.querySelector('small')!;
        const title = document.createRange();
        title.selectNodeContents(item.querySelector('span')!.firstChild!);
        const label = title.getBoundingClientRect();
        const hint = caption.getBoundingClientRect();
        return (
          hint.top >= label.bottom &&
          Math.abs(label.left - hint.left) < 1 &&
          hint.height <= Math.ceil(parseFloat(getComputedStyle(caption).lineHeight))
        );
      }),
    );
    assert.deepEqual(rows, [true, true, true, true]);
  }
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  await mode.waitFor();
  const frames = await menu.evaluateHandle((el) => {
    const values: number[] = [];
    // End the probe after the measured open and close. Later rapid reversals
    // can cancel a transition before its queued transitionrun event arrives.
    const controller = new AbortController();
    el.addEventListener(
      'transitionrun',
      (event) => {
        if (!(event instanceof TransitionEvent) || event.propertyName !== 'opacity' || event.target !== el)
          return;
        const fade = el
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity')!;
        fade.currentTime = Number(fade.effect!.getTiming().duration) / 2;
        values.push(Number(getComputedStyle(el).opacity));
        if (values.length === 2) controller.abort();
      },
      { signal: controller.signal },
    );
    return values;
  });
  await mode.click();
  await menu.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  assert.equal(await menu.getByRole('button').count(), 4);
  assert.equal(await button('Normal').count(), 0);
  assert.equal(await mode.innerText(), '');
  await checkDescriptions();
  await page.screenshot({ path: join(tmpdir(), 'hive-chat-modes.png') });
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  const samples = await frames.jsonValue();
  assert.equal(samples.length, 2);
  assert.ok(samples.every((v) => v > 0 && v < 1));
  await input.fill('Complete a simulated check');
  await icon('Normal').waitFor();
  await choose('Zerg');
  await icon('Zerg').waitFor();
  await mode.dblclick();
  await icon('Normal').waitFor();
  await choose('Review');
  await button('Turn off Review').click();
  await icon('Normal').waitFor();
  await choose('Swarm');
  await mode.click();
  await button('Swarm').locator('.lucide-x').click();
  await icon('Normal').waitFor();
  await choose('Persistent');
  await icon('Persistent').waitFor();
  await button('Send').click();
  await page.getByText(/Goal complete · The simulated check passed/).waitFor();
  await page.reload();
  await icon('Persistent').waitFor();
  await page.locator('header [aria-label=Sleep]').waitFor();
  async function checkDone(label: string) {
    await button(label).click();
    const done = button('Done');
    await done.waitFor();
    assert.equal(
      await done.evaluate((el) => getComputedStyle(el).backgroundColor),
      await button('Send').evaluate((el) => getComputedStyle(el).backgroundColor),
    );
    await done.click();
    await done.waitFor({ state: 'hidden' });
  }
  await choose('Review');
  await checkDone('Edit reviewer');
  await input.fill('Check work');
  await button('Send').click();
  await page.getByText(/Pass · Simulated review/).waitFor();
  await page.locator('.agent-author time').waitFor();
  assert.equal(await page.getByText(/Pass · Simulated review/).count(), 1);
  await icon('Review').waitFor();
  await choose('Zerg');
  await checkDone('Edit agents');
  // Hold a worker at a real decision while changing priority. A fast demo can
  // otherwise finish the round before the browser reaches Stop.
  await input.fill('/approval');
  await button('Send').click();
  const decisions = page.getByRole('region', { name: 'Team decisions' });
  await decisions.waitFor();
  await button('Stop swarm').waitFor();
  await page.locator('.mode-clear').waitFor({ state: 'hidden' });
  await icon('Zerg').waitFor();
  await choose('Swarm');
  await icon('Swarm').waitFor();
  await button('Stop swarm').click();
  await decisions.waitFor({ state: 'hidden' });
  await page.getByText('Stopped. Check for partial changes.').first().waitFor();
  await menu.waitFor({ state: 'hidden' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await mode.click();
  assert.deepEqual(
    await menu.evaluate((el) =>
      el.getAnimations().map((a) => (a instanceof CSSTransition ? a.transitionProperty : a.id)),
    ),
    [],
  );
  assert.ok(
    await menu.evaluate(
      (el) => el.getBoundingClientRect().right <= innerWidth && el.getBoundingClientRect().top >= 0,
    ),
  );
  await checkDescriptions();
  await page.screenshot({ path: join(tmpdir(), 'hive-modes-mobile.png') });
  await button('Turn off Swarm').click();
  await button('Chat mode · Normal').waitFor();
  await page.locator('.mode-clear').waitFor({ state: 'hidden' });
  assert.deepEqual(issues, []);
  console.log(
    'Chat modes passed · all icons, transitions, goal, review, priority switch, stop, reload and mobile',
  );
} finally {
  await browser.close();
  await app.close();
}

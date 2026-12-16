import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

let busy = true;
const app = await serve({
  cwd: tmpdir(),
  db: ':memory:',
  port: 0,
  limit: 2,
  available: ['demo'],
  sampleHost: () => syntheticSample({ cpuPercent: busy ? 98 : 25 }),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({
    viewport: { width: 1260, height: 800 },
    reducedMotion: 'no-preference',
  });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await page.goto(app.origin);
  await button('Try the local demo').click();
  const frames = await page.evaluateHandle(() => {
    const samples: { closing: boolean; height: number; opacity: number }[] = [];
    document.addEventListener('transitionrun', (event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement) || !el.matches('.queue-collapse') || event.propertyName !== 'height')
        return;
      for (const animation of el.getAnimations()) animation.currentTime = 85;
      samples.push({
        closing: el.hidden,
        height: el.getBoundingClientRect().height,
        opacity: Number(getComputedStyle(el).opacity),
      });
    });
    return samples;
  });
  const draft = page.getByLabel('Message', { exact: true });
  await draft.fill('Test the queue');
  await button('Send').click();
  const queue = page.locator('.queue-status');
  await queue.getByText(/CPU usage is at 98%/).waitFor();
  await button('Start anyway').waitFor();
  await page.locator('.queue-collapse').screenshot({
    path: join(tmpdir(), 'hive-queue-cpu.png'),
    animations: 'disabled',
  });
  // A rejected action belongs beside its queue notice, even in the slim
  // desktop gutter. Neither the log nor the composer may jump during it.
  const failure = 'Could not start this turn. Check the selected account and try again.';
  await page.route('**/api/command', (route) => route.fulfill({ status: 409, json: failure }), { times: 1 });
  const layout = () =>
    page.evaluate(() =>
      ['.log', '.composer', '.queued-message'].map((selector) => {
        const el = document.querySelector(selector)!;
        const { y, height } = el.getBoundingClientRect();
        return [y, height, el.scrollTop];
      }),
    );
  const before = await layout();
  await button('Start anyway').click();
  const alert = page.locator('.chat-alerts').getByRole('alert').filter({ hasText: failure });
  await alert.waitFor();
  await page.waitForFunction(() => {
    const ring = document.querySelector('.notice-ring circle:last-child')!;
    const elapsed = parseFloat(getComputedStyle(ring).strokeDashoffset);
    return elapsed > 0 && elapsed < 1;
  });
  assert.deepEqual(await layout(), before);
  await alert.hover();
  const closeShown = () =>
    page.waitForFunction(() => {
      const card = document.querySelector('.chat-notice:is(:hover, :focus-within)');
      return (
        card &&
        getComputedStyle(card.querySelector('.notice-ring circle:last-child')!).animationPlayState ===
          'paused' &&
        getComputedStyle(card.querySelector('.notice-ring')!).opacity === '0' &&
        getComputedStyle(card.querySelector('.lucide-x')!).opacity === '1'
      );
    });
  await closeShown();
  await button('Dismiss').focus();
  await page.mouse.move(0, 0);
  await closeShown();

  // A second alert enters above the first. Keyboard focus must hold both
  // timers while the cards move and the user reads the message.
  await page.route('**/api/state', (route) => route.abort('internetdisconnected'));
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await refresh();
  const disconnect = button('Dismiss connection notice');
  await disconnect.waitFor();
  const cards = page.locator('.queue-status, .chat-notice');
  for (const width of [1260, 1536, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(() => {
      const slots = document.querySelectorAll('.chat-notice-slot');
      return (
        slots.length === 2 &&
        [...slots].every((el) => {
          const ring = el.querySelector('.notice-ring circle:last-child')!;
          return (
            !el.getAnimations().length &&
            el.clientHeight === (el.firstElementChild as HTMLElement).offsetHeight + 8 &&
            getComputedStyle(ring).animationPlayState === 'paused'
          );
        })
      );
    });
    const positions = await cards.evaluateAll((elements) =>
      elements.map((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return { left, right, top, bottom, overflow: el.scrollWidth - el.clientWidth };
      }),
    );
    const [cpu, offline, rejected] = positions;
    assert.equal(offline.top - cpu.bottom, 8);
    assert.equal(rejected.top - offline.bottom, 8);
    for (const card of positions) {
      assert.equal(card.left, cpu.left);
      assert.equal(card.right, cpu.right);
      assert.ok(card.right <= width && card.overflow <= 0, 'Stacked notices at ' + width);
    }
    assert.ok(rejected.bottom < (await page.locator('.composer').boundingBox())!.y);
  }
  await page.setViewportSize({ width: 1260, height: 800 });
  await disconnect.click();
  await disconnect.waitFor({ state: 'detached' });
  await page.mouse.move(0, 0);
  await draft.focus();
  await alert.waitFor({ state: 'detached' });
  assert.ok(await button('Start anyway').isDisabled());
  assert.deepEqual(await layout(), before);
  await page.unroute('**/api/state');
  await refresh();
  await button('Start anyway').click();
  await queue.waitFor({ state: 'detached' });
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  // The first turn ran at 98% CPU. The next must still wait under the same load.
  await draft.fill('Another CPU-bound turn');
  await button('Send').click();
  await queue.getByText(/CPU usage is at 98%/).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await queue.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.locator('.queue-collapse').screenshot({
    path: join(tmpdir(), 'hive-queue-cpu-phone.png'),
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 1260, height: 800 });
  busy = false;
  await button('Start anyway').waitFor();
  await queue.getByText(/Starting in about (9|[1-6])s/).waitFor();
  await page
    .locator('.queue-collapse')
    .screenshot({ path: join(tmpdir(), 'hive-queue-recovery.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Switch to light mode').click();
  assert.ok(await queue.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page
    .locator('.queue-collapse')
    .screenshot({ path: join(tmpdir(), 'hive-queue-recovery-phone.png'), animations: 'disabled' });
  await button('Start anyway').click();
  await queue.waitFor({ state: 'detached' });
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  const samples = await frames.jsonValue();
  for (const closing of [false, true]) {
    assert.ok(
      samples.some((s) => s.closing === closing && s.height > 0 && s.opacity > 0 && s.opacity < 1),
      JSON.stringify(samples),
    );
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await draft.fill('Check the next turn');
  await button('Send').click();
  await button('Start anyway').waitFor();
  assert.equal(await queue.evaluate((el) => el.parentElement!.getAnimations({ subtree: true }).length), 0);
  await queue.waitFor({ state: 'hidden', timeout: 20000 });
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  assert.deepEqual(errors, []);
  console.log(
    'Queue passed · active CPU and recovery overrides, automatic retry, mobile, motion and reduced motion.',
  );
} finally {
  await browser.close();
  await app.close();
}

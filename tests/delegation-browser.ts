import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from '../apps/server/src/server.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  port: 0,
  cwd: process.cwd(),
  db: ':memory:',
  limit: 1,
  available: ['demo'],
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (e) => {
  await app.close();
  throw e;
});
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 770 } });
  const issues: string[] = [];
  page.on('pageerror', (e) => issues.push(e.message));
  page.setDefaultTimeout(12500);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const state = () => page.evaluate(async () => (await (await fetch('/api/state')).json()) as Snapshot);
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  await button('Chat mode · Normal').click();
  await button('Swarm').click();
  await button('Edit agents').click();
  assert.equal(await button('All agents').getAttribute('aria-pressed'), 'true');
  const picker = page.locator('.dispatch-choice');
  const sample = await picker.evaluateHandle((el) => {
    const values: number[] = [];
    const caption = el.querySelector('.dispatch-caption span')!;
    caption.addEventListener(
      'transitionrun',
      () => {
        const animation = caption
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity')!;
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        values.push(Number(getComputedStyle(caption).opacity));
      },
      { once: true },
    );
    return values;
  });
  await button('Lead decides').click();
  await page.waitForFunction((values) => values.length > 0, sample);
  const [middle] = await sample.jsonValue();
  assert.ok(middle > 0 && middle < 1);
  await button('All agents').click();
  await button('Lead decides').click();
  await button('Agent 2 start order').click();
  await page.getByRole('checkbox', { name: 'Agent 1', exact: true }).check();
  await page.keyboard.press('Escape');
  assert.equal(await button('Agent 2 start order').getAttribute('aria-description'), 'After 1');
  assert.equal(await button('Lead decides').getAttribute('aria-pressed'), 'true');
  await message.fill('Check this request and verify the result');
  await picker.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await page.screenshot({ path: join(tmpdir(), 'hive-delegation.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('All agents').click();
  await button('Lead decides').click();
  assert.equal(await picker.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.screenshot({ path: join(tmpdir(), 'hive-delegation-phone.png') });
  await button('Send').click();
  await page.getByRole('region', { name: 'Swarm agents' }).waitFor();
  await page.getByText(/2 of 2 agents finished/).waitFor();
  await button('Edit agents').waitFor();
  const { threads } = await state();
  const lead = threads.find((t) => t.delegate)!;
  assert.equal(lead.reviewers?.length, 8);
  assert.equal(lead.children.length, 2);
  assert.equal(threads.length, 3);
  assert.ok(
    threads.every((t) => t.status === 'idle'),
    JSON.stringify(threads.map((t) => [t.status, t.messages.map((m) => m.text.slice(-200))])),
  );
  // The original brief belongs to the engine. The reader gets its masked
  // history entry, without a second copy of the provider input.
  const workers = app.threads().filter((t) => t.parent === lead.id);
  assert.equal(workers.length, 2);
  for (const worker of workers) {
    assert.ok(worker.delegatedBrief);
    const visible = threads.find((t) => t.id === worker.id)!;
    assert.ok(!('delegatedBrief' in visible));
    assert.ok(visible.messages.some((m) => m.text === 'Lead assignment · ' + worker.delegatedBrief));
  }
  assert.doesNotMatch(JSON.stringify(threads), /HIVE_DELEGATE/);
  await page.reload();
  await button('Edit agents').click();
  assert.equal(await button('Lead decides').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(issues, []);
  console.log(
    'Lead decides selected two of eight ordered slots, finished, and survived reload. Transition opacity',
    middle,
  );
} finally {
  await browser.close();
  await app.close();
}

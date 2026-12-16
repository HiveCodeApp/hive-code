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
  limit: 2,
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
  await button('Lead decides').click();
  await button('Done').click();
  await message.fill('/approval');
  await button('Send').click();
  const inbox = page.getByRole('region', { name: 'Team decisions' });
  await inbox.getByText('2 decisions needed').waitFor();
  const snapshot = await state();
  const parent = snapshot.threads.find((t) => t.delegate)!;
  const [first, second] = parent.children.map((id) => snapshot.threads.find((t) => t.id === id)!);
  assert.equal(first.status, 'approval');
  assert.equal(second.status, 'approval');
  assert.equal(await inbox.getByRole('button', { name: 'Approve once' }).count(), 0);
  const row = (slot: number) => inbox.locator('.team-question').filter({ hasText: 'Agent ' + slot });
  const sample = await row(2)
    .locator('.decision-body')
    .evaluateHandle((el) => {
      const frames: number[] = [];
      el.addEventListener('transitionrun', (event) => {
        if (!(event instanceof TransitionEvent) || event.propertyName !== 'opacity') return;
        const animation = el
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
        if (!animation) return;
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        frames.push(Number(getComputedStyle(el).opacity));
      });
      return frames;
    });
  await row(2).locator('.decision-toggle').click();
  await page.waitForFunction((values) => values.length > 0, sample);
  assert.equal(
    await row(2)
      .locator('.provider-icon svg')
      .evaluate((icon) => getComputedStyle(icon).transform),
    'none',
  );
  await row(2).getByText('Allow a simulated edit in the demo workspace?').waitFor();
  await row(2).evaluate((el) =>
    Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  await page.screenshot({ path: join(tmpdir(), 'hive-team-decisions.png') });
  await row(2).locator('.decision-toggle').click();
  await page.waitForFunction((values) => values.length >= 2, sample);
  assert.ok((await sample.jsonValue()).every((value) => value > 0 && value < 1));
  // Switching the media preference does not cancel an already-running
  // CSS transition. Finish the desktop collapse before the phone check.
  await row(2).evaluate((el) =>
    Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await row(2).locator('.decision-toggle').click();
  assert.equal(await row(2).evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await page.screenshot({ path: join(tmpdir(), 'hive-team-decisions-phone.png') });
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  const decide = async (slot: number, accept: boolean) => {
    const [req] = await Promise.all([
      page.waitForRequest('**/api/command'),
      row(slot)
        .getByRole('button', { name: accept ? 'Approve once' : 'Deny' })
        .click(),
    ]);
    const worker = slot === 1 ? first : second;
    assert.deepEqual(req.postDataJSON().command, {
      kind: 'decide',
      id: worker.id,
      approval: worker.approval!.id,
      accept,
    });
  };
  await decide(2, true);
  await inbox.getByText('1 decision needed').waitFor();
  assert.equal(await inbox.getByRole('button', { name: 'Approve once' }).count(), 0);
  assert.equal((await state()).threads.find((t) => t.id === first.id)?.approval?.id, first.approval!.id);
  await page.reload();
  await inbox.getByText('1 decision needed').waitFor();
  await row(1).locator('.decision-toggle').click();
  await decide(1, false);
  await inbox.waitFor({ state: 'hidden' });
  await page.getByText(/2 of 2 agents finished/).waitFor();
  const end = await state();
  assert.match(end.threads.find((t) => t.id === first.id)!.reviewResult!, /declined/);
  assert.match(end.threads.find((t) => t.id === second.id)!.reviewResult!, /confirmed/);
  assert.deepEqual(issues, []);
  console.log(
    'Team decisions passed · separate requests, one-shot approval, reload, denial, motion and phone',
  );
} finally {
  await browser.close();
  await app.close();
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import type { Command } from '../packages/contracts/src/index.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';
import { chooseOption } from './dropdown.ts';

let replied: () => void;
const quickReply = new Promise<void>((resolve) => {
  replied = resolve;
});
const app = await serve({
  cwd: tmpdir(),
  db: ':memory:',
  available: ['demo'],
  limit: 1,
  port: 0,
  sampleHost: () => syntheticSample(),
  discover: async () => basicInventory(),
  simulation: async ({ prompt, emit, approve }) => {
    if (prompt === 'Automatic') await approve('Finish this chat?');
    emit({ type: 'text', text: 'Simulated reply' });
    if (prompt === 'Quick follow-up') replied();
  },
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({ viewport: { width: 1234, height: 806 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(9500);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await page.addInitScript(() => localStorage.setItem('hive.account', 'demo'));
  const command = async (command: Command) => {
    const response = await page.request.post(app.origin + '/api/command', {
      headers: { origin: app.origin },
      data: { key: randomUUID(), command },
    });
    assert.equal(response.status(), 200);
    return (await response.json()) as string;
  };
  const create = (prompt: string) => command({ kind: 'create', provider: 'demo', prompt });
  const first = await create('Already settled');
  await command({ kind: 'settle', id: first, settled: true });
  const manual = await create('Manual');
  const automatic = await create('Automatic');
  await page.goto(app.origin + '/#' + manual);
  const nav = page.getByRole('navigation', { name: 'Thread list' });
  const row = (id: string) => nav.locator('[data-thread-id="' + id + '"]');
  const heading = nav.locator('.settled-label button');
  await row(automatic).getByRole('img', { name: 'Needs approval' }).waitFor();
  await row(manual).getByRole('img', { name: 'Done' }).waitFor();
  assert.equal(await row(first).locator('.thread-footer, .done').count(), 0);
  const project = row(first).locator('.thread-project');
  assert.equal(await project.innerText(), basename(tmpdir()));
  assert.equal(await project.getAttribute('data-tip'), tmpdir());
  await row(first)
    .getByRole('button', { name: 'Already settled ' + basename(tmpdir()) })
    .waitFor();
  const title = row(first).locator('.thread-summary');
  const bounds = await title.boundingBox();
  await title.hover();
  assert.equal(await project.evaluate((el) => getComputedStyle(el).opacity), '0');
  assert.deepEqual(await title.boundingBox(), bounds);
  const message = page.getByLabel('Message', { exact: true });
  await message.fill('Unsent notes');
  await heading.click();
  assert.equal(await heading.getAttribute('aria-expanded'), 'false');
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // Check the actual snapshot, including the frame between the fade finishing
  // and Chromium tearing down the transition. A missing fill flashes it back.
  async function checkExit(id: string, move: () => Promise<unknown>) {
    const [samples] = await Promise.all([
      page.waitForFunction((id) => {
        const old = '::view-transition-old(thread-' + id + ')';
        // A different card may still be moving this row out of its way.
        const fade = document
          .getAnimations()
          .find(
            (a) =>
              a instanceof CSSAnimation &&
              a.animationName === 'thread-fold' &&
              a.effect instanceof KeyframeEffect &&
              a.effect.pseudoElement === old,
          );
        if (!fade) return;
        const original = fade.currentTime;
        const duration = Number(fade.effect!.getTiming().duration);
        const frames = [0, 0.5, 1.05].map((progress) => {
          fade.currentTime = duration * progress;
          return Number(getComputedStyle(document.documentElement, old).opacity);
        });
        fade.currentTime = original;
        return frames;
      }, id),
      move(),
    ]);
    const [start, middle, end] = (await samples.jsonValue())!;
    assert.equal(start, 1);
    assert.ok(middle > 0 && middle < 1);
    assert.equal(end, 0, 'The outgoing card must stay invisible after its fade');
    await page.evaluate(async () => {
      await (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition?.finished;
    });
    assert.equal(await heading.getAttribute('aria-expanded'), 'false');
    assert.ok(await row(id).isHidden());
  }
  await row(manual).hover();
  await checkExit(manual, () => row(manual).getByRole('button', { name: 'Settle thread' }).click());
  assert.equal(await row(manual).locator('.thread-link').getAttribute('aria-current'), 'page');
  await heading.click();
  await row(manual).getByRole('img', { name: 'Unsent draft' }).waitFor();
  await message.clear();
  await heading.click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const toggle = settings.getByRole('group', { name: 'Auto-settle threads' });
  const delay = settings.getByRole('combobox', { name: 'Auto-settle delay' });
  const timing = settings.locator('.settle-timing');
  await settings.getByRole('searchbox').fill('auto settle');
  await toggle.getByRole('button', { name: 'Off', pressed: true }).waitFor();
  await page.route('**/api/auto-settle', (route) => route.fulfill({ status: 503, json: 'Unavailable' }), {
    times: 1,
  });
  await toggle.getByRole('button', { name: 'On' }).click();
  await settings.getByRole('alert').filter({ hasText: 'Couldn’t save auto-settle settings' }).waitFor();
  assert.ok(await timing.evaluate((el) => el.hasAttribute('inert') && el.clientHeight === 0));
  const duringToggle = () =>
    page.waitForFunction(() => {
      const panel = document.querySelector('.settle-timing')!;
      const opacity = Number(getComputedStyle(panel).opacity);
      return (
        opacity > 0 &&
        opacity < 1 &&
        panel.clientHeight > 0 &&
        panel.clientHeight < panel.firstElementChild!.scrollHeight
      );
    });
  await Promise.all([duringToggle(), toggle.getByRole('button', { name: 'On' }).click()]);
  await delay.waitFor();
  assert.equal(await delay.getAttribute('value'), '5');
  await chooseOption(delay, '0');
  await delay.getByText('Immediately').waitFor();
  await Promise.all([duringToggle(), toggle.getByRole('button', { name: 'Off' }).click()]);
  await timing.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  assert.equal(await timing.evaluate((el) => el.clientHeight), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 720 });
  await toggle.getByRole('button', { name: 'On' }).click();
  await delay.waitFor();
  assert.equal(await delay.getAttribute('value'), '0');
  assert.equal(await timing.evaluate((el) => el.getAnimations().length), 0);
  assert.ok(await settings.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 1234, height: 806 });
  await settings.getByRole('button', { name: 'Close settings' }).click();
  await settings.waitFor({ state: 'detached' });
  await page.reload();
  await row(automatic).waitFor();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // The pending approval holds the only slot. Its release lets a queued
  // follow-up finish immediately, while the sidebar is still moving.
  const transfers = await page.evaluateHandle((id) => {
    const finished: string[] = [];
    document.addEventListener('animationend', (event) => {
      if (
        event.pseudoElement.endsWith('(thread-' + id + ')') &&
        /^thread-(un)?fold$/.test(event.animationName)
      )
        finished.push(event.animationName);
    });
    return finished;
  }, manual);
  await command({ kind: 'send', id: manual, prompt: 'Queued follow-up', mode: 'queue' });
  await page.locator('.queue-status').waitFor();
  const approval = app.threads().find((t) => t.id === automatic)!.approval!.id;
  await checkExit(automatic, () => command({ kind: 'decide', id: automatic, approval, accept: true }));
  await page.waitForFunction((finished) => finished.length >= 2, transfers);
  assert.deepEqual(await transfers.jsonValue(), ['thread-unfold', 'thread-fold']);
  assert.match(await heading.innerText(), /3/);
  await heading.click();
  await row(automatic).waitFor();
  // A fast reply can finish between two snapshots. The move controls should
  // still work if this window never saw the thread briefly return to Working.
  await page.route('**/api/state', async (route) => {
    await quickReply;
    await route.continue();
  });
  await message.fill('Quick follow-up');
  await message.press('Enter');
  await page.getByText('Quick follow-up', { exact: true }).waitFor();
  assert.equal(await row(manual).getAttribute('data-status'), 'settled');
  await row(manual).hover();
  await row(manual).getByRole('button', { name: 'Move to Working' }).click();
  await nav.locator('#working-threads [data-thread-id="' + manual + '"]').waitFor();
  assert.deepEqual(errors, []);
  console.log('Thread settling and timing checks passed');
} finally {
  await browser.close();
  await app.close();
}

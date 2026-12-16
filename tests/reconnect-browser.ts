import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  cwd: tmpdir(),
  db: ':memory:',
  port: 0,
  limit: 1,
  available: ['demo'],
  sampleHost: () => syntheticSample({ cpuPercent: 12 }),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const approve = button('Approve once');
  const unlock = async () => {
    await page.getByLabel('Access key').fill(secret);
    await button('Unlock workspace').click();
  };
  await page.goto(app.origin);
  await unlock();
  await button('Try the local demo').click();
  await message.fill('/approval');
  await button('Send').tap();
  await approve.waitFor();
  const [{ id, approval }] = app.threads();
  assert.ok(approval);

  // Restore the chat after a phone tab was discarded. The snapshot endpoint
  // works but the first stream fails permanently, so the browser won't retry
  // that EventSource itself. Require a new, working subscription.
  await page.route('**/api/events', (route) => route.fulfill({ status: 503 }), { times: 1 });
  const stream = (status: number) =>
    page.waitForResponse((r) => r.url() === app.origin + '/api/events' && r.status() === status);
  await Promise.all([stream(503), stream(200), page.reload()]);
  await approve.waitFor();
  assert.equal(app.threads()[0].approval?.id, approval.id);
  const draft = 'Unsent notes from the phone';
  await message.fill(draft);
  const chatLayout = () =>
    page.evaluate(() =>
      ['.log', '.timeline', '.bottom', '.composer', '.message-field', '.tools'].map((selector) => {
        const el = document.querySelector(selector)!;
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height, el.scrollTop];
      }),
    );
  await page.evaluate(() => document.fonts.ready);
  const original = await chatLayout();

  // The host broadcasts even when idle. Lose snapshot requests for one
  // interval, then restore them without a reload or a second sign-in.
  let offline = true;
  await page.route('**/api/state', (route) =>
    offline ? route.abort('internetdisconnected') : route.continue(),
  );
  const paused = page.locator('.chat-alerts').getByText('Disconnected · commands paused');
  await paused.waitFor();
  assert.deepEqual(await chatLayout(), original);
  assert.ok(
    await paused.evaluate((el) => {
      const card = el.closest('.chat-notice')!.getBoundingClientRect();
      const chat = el.closest('.conversation')!.getBoundingClientRect();
      return card.left === chat.left + 16 && card.top === chat.top + 16 && card.right <= chat.right;
    }),
  );
  assert.equal(await page.locator('.composer [role="alert"]').count(), 0);
  assert.ok(await approve.isDisabled());
  assert.ok(await button('Send').isDisabled());
  offline = false;
  await paused.waitFor({ state: 'hidden' });
  assert.deepEqual(await chatLayout(), original);
  assert.equal(await message.inputValue(), draft);
  assert.ok(await approve.isEnabled());

  // Simulate returning from the back/forward cache with a decision pending.
  await Promise.all([
    page.waitForResponse(app.origin + '/api/state'),
    page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))),
  ]);
  await paused.waitFor({ state: 'hidden' });
  assert.equal(await message.inputValue(), draft);
  assert.equal(app.threads()[0].approval?.id, approval.id);

  // Bringing a desktop window back into view immediately pauses commands
  // for a fresh snapshot. A quick response must not flash an offline alert.
  await page.setViewportSize({ width: 1240, height: 820 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const desktop = await chatLayout();
  const refresh = await page.evaluateHandle(() => {
    const send = document.querySelector<HTMLButtonElement>('.submit')!;
    const result = { paused: false, flashed: false, done: false };
    const observer = new MutationObserver(() => {
      if (document.querySelector('.conversation [role="alert"]')) result.flashed = true;
      if (send.disabled) result.paused = true;
      else if (result.paused) {
        result.done = true;
        observer.disconnect();
      }
    });
    observer.observe(document.querySelector('.conversation')!, {
      attributes: true,
      attributeFilter: ['disabled'],
      childList: true,
      subtree: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));
    return result;
  });
  await page.waitForFunction((result) => result.done, refresh);
  assert.deepEqual(await refresh.jsonValue(), { paused: true, flashed: false, done: true });
  assert.deepEqual(await chatLayout(), desktop);
  // Dismiss the overlay to read underneath a longer outage. Only a fresh
  // snapshot may enable commands again.
  offline = true;
  const resume = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await resume();
  await paused.waitFor();
  assert.deepEqual(await chatLayout(), desktop);
  await button('Dismiss connection notice').tap();
  await paused.waitFor({ state: 'detached' });
  assert.ok(await approve.isDisabled());
  assert.ok(await button('Send').isDisabled());
  assert.deepEqual(await chatLayout(), desktop);
  offline = false;
  await resume();
  await page.getByRole('button', { name: 'Approve once', disabled: false }).waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });

  // Double tap and then lose the first response *after* the real server
  // committed. Only the automatic transport retry may reach the server again.
  const keys: string[] = [];
  const decision = { kind: 'decide', id, approval: approval.id, accept: true };
  await page.route('**/api/command', async (route) => {
    const body = route.request().postDataJSON();
    assert.deepEqual(body.command, decision);
    keys.push(body.key);
    if (keys.length === 1) {
      const committed = await route.fetch();
      assert.equal(committed.status(), 200);
      return route.abort('failed');
    }
    return route.continue();
  });
  const [receipt] = await Promise.all([
    page.waitForResponse(app.origin + '/api/command'),
    approve.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    }),
  ]);
  assert.equal(receipt.status(), 200);
  assert.equal(await receipt.json(), id);
  await approve.waitFor({ state: 'hidden' });
  await page
    .getByText(/Simulated edit confirmed/)
    .first()
    .waitFor();
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  assert.equal(await message.inputValue(), draft);
  assert.equal(keys.length, 2);
  assert.ok(keys[0] && keys[0] === keys[1]);

  // An independent client answering the now-expired question cannot change
  // the decision. BrowserContext.request goes straight to the real host.
  const stale = await page.request.post(app.origin + '/api/command', {
    headers: { origin: app.origin },
    data: { key: randomUUID(), command: { ...decision, accept: false } },
  });
  assert.equal(stale.status(), 409);
  assert.equal(await stale.json(), 'Decision expired');
  assert.equal(app.threads().length, 1);
  const [thread] = app.threads();
  assert.equal(thread.status, 'idle');
  assert.equal(thread.approval, undefined);
  assert.equal(thread.messages.filter((m) => m.text === 'Approved once.').length, 1);
  assert.equal(thread.messages.filter((m) => m.role === 'user').length, 1);
  assert.equal(thread.messages.filter((m) => m.text.includes('Simulated edit confirmed.')).length, 1);

  // A lost session must lock the workspace, even with a healthy event stream.
  await page.context().clearCookies();
  await page.getByLabel('Access key').waitFor();
  assert.ok(await message.isHidden());
  await unlock();
  await page
    .getByText(/Simulated edit confirmed/)
    .first()
    .waitFor();
  assert.ok(await approve.isHidden());

  // A restored deep link to an absent thread must never become a fresh chat.
  await page.unroute('**/api/command');
  const attempted: string[] = [];
  await page.route('**/api/command', (route) => {
    attempted.push(route.request().postDataJSON().command.kind);
    return route.abort('failed');
  });
  await page.evaluate((missing) => history.replaceState(null, '', '#' + missing), randomUUID());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  const frames = await page.evaluateHandle(() => {
    const samples: { closing: boolean; middle: boolean; height: number; opacity: number }[] = [];
    for (const name of ['transitionrun', 'transitionend'] as const)
      document.addEventListener(name, (event) => {
        const el = event.target;
        if (
          !(el instanceof HTMLElement) ||
          event.propertyName !== 'height' ||
          !el.matches('.chat-notice-slot') ||
          !el.textContent?.includes('This thread is unavailable.')
        )
          return;
        const middle = event.type === 'transitionrun';
        if (middle) {
          for (const effect of el.getAnimations()) {
            if (effect instanceof CSSTransition)
              effect.currentTime = Number(effect.effect!.getTiming().duration) / 2;
          }
        }
        samples.push({
          closing: el.hidden,
          middle,
          height: el.getBoundingClientRect().height,
          opacity: Number(getComputedStyle(el).opacity),
        });
      });
    return samples;
  });
  const warning = page
    .locator('.chat-alerts')
    .getByText('This thread is unavailable. Choose another thread or start a new one.');
  await page.waitForFunction((samples) => samples.length >= 2, frames);
  await warning.waitFor();
  assert.ok(await warning.evaluate((el) => el.scrollWidth <= el.clientWidth));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const unsent = 'This belongs only to the missing thread';
  await message.fill(unsent);
  await message.press('Enter');
  assert.ok(await button('Send').isDisabled());
  assert.equal(await message.inputValue(), unsent);
  // Typing adds a recovery action, with its own resize of this notice.
  // Measure the exit from its expanded height, independently of that resize.
  const move = button('Move unsent draft to new thread');
  await move.waitFor();
  const expanded = await move.evaluate(async (el) => {
    const slot = el.closest('.chat-notice-slot')!;
    await Promise.allSettled(slot.getAnimations({ subtree: true }).map((animation) => animation.finished));
    return slot.getBoundingClientRect().height;
  });
  await button('Threads').tap();
  await button('New thread').tap();
  await page.waitForFunction((samples) => samples.some((s) => s.closing && !s.middle), frames);
  await warning.waitFor({ state: 'hidden' });
  const samples = await frames.jsonValue();
  const [opening, shown] = samples;
  const [closing, hidden] = samples.filter((s) => s.closing);
  assert.ok(!opening.closing && opening.middle && !shown.closing && !shown.middle);
  assert.ok(closing.closing && closing.middle && hidden.closing && !hidden.middle);
  assert.equal(shown.opacity, 1);
  assert.equal(hidden.height, 0);
  assert.equal(hidden.opacity, 0);
  assert.ok(expanded > shown.height);
  for (const frame of [opening, closing]) {
    assert.ok(
      frame.height > 0 && frame.height < (frame.closing ? expanded : shown.height),
      JSON.stringify(frame),
    );
    assert.ok(frame.opacity > 0 && frame.opacity < 1, JSON.stringify(frame));
  }
  assert.deepEqual(attempted, []);
  assert.equal(app.threads().length, 1);
  assert.equal(await message.inputValue(), '');
  await page.unroute('**/api/command');
  // The first create is committed. Its transport retry cannot see the
  // receipt because the cookie expired. Retrying after unlock must reuse it.
  const attempts: string[] = [];
  await page.route('**/api/command', async (route) => {
    attempts.push(route.request().postDataJSON().key);
    if (attempts.length !== 1) return route.continue();
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    await page.context().clearCookies();
    await route.abort('failed');
  });
  await message.fill('A separate new draft');
  await button('Send').tap();
  await page.getByLabel('Access key').waitFor();
  assert.equal(attempts.length, 2);
  await unlock();
  await message.waitFor();
  assert.equal(await message.inputValue(), 'A separate new draft');
  await button('Send').tap();
  await page
    .getByText(/This is a simulated run/)
    .first()
    .waitFor();
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  assert.equal(attempts.length, 3);
  assert.equal(new Set(attempts).size, 1);
  assert.equal(app.threads().length, 2);
  assert.ok(app.threads().some((t) => t.messages.some((m) => m.text === 'A separate new draft')));
  assert.deepEqual(issues, []);
  console.log('Phone browser passed stream recovery, draft retention, one approval and session expiry.');
} finally {
  await browser.close();
  await app.close();
}

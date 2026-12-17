import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { chooseOption } from './dropdown.ts';

const now = Date.now();
const account = {
  id: randomUUID(),
  label: 'Work',
  provider: 'codex',
  plan: 'Pro',
  connected: true,
  verified: true,
};
const other = { ...account, id: randomUUID(), provider: 'claude', label: 'Studio', plan: 'Max' };
const third = { ...account, id: randomUUID(), label: 'Personal' };
const pending = { ...account, id: randomUUID(), label: 'Pending', verified: false };
const consoleAccount = { ...other, id: randomUUID(), label: 'Console', billing: 'api', plan: undefined };
const date = (i: number) => new Date(now - (6 - i) * 86400000).toISOString().slice(0, 10);

const counts = (n: number, turns: number, write = false) => ({
  input: Math.round(n * 990000),
  output: Math.round(n * 10000),
  cached: Math.round(n * 940000),
  turns,
  ...(write ? { cacheWrite: Math.round(n * 26000) } : {}),
});
const hour = 3600000;
const weekly = { label: '7d', usedPercent: 7, updatedAt: now, resetsAt: now + 163.5 * hour };
const windows = [weekly];
const usage = [
  {
    accountId: account.id,
    provider: account.provider,
    windows,
    days: [160, 310, 490, 250, 80, 200, 90].map((n, i) => ({
      date: date(i),
      ...counts(n, i === 0 ? 15 : 18),
      models: [
        { model: 'gpt-6.3-astra', ...counts(n * 0.9, i === 0 ? 10 : 11) },
        { model: 'gpt-6.2-sol', ...counts(n * 0.1, i === 0 ? 5 : 7) },
      ],
    })),
  },
  {
    accountId: other.id,
    provider: other.provider,
    windows: [
      { ...weekly, usedPercent: 26, resetsAt: now + 132.5 * hour },
      { ...weekly, label: '7d Fable', usedPercent: 52, resetsAt: now + 132.5 * hour },
    ],
    days: [
      { date: date(-1), ...counts(800, 60) },
      { date: date(-2), ...counts(90, 5), models: [{ model: 'unknown-model', ...counts(90, 5) }] },
      ...[110, 450, 620, 180, 260, 420, 140].map((n, i) => ({
        date: date(i),
        ...counts(n, i === 0 ? 23 : 22, true),
        models: [
          { model: 'claude-fable-5-2', ...counts(n * 0.64, i === 0 ? 17 : 16, true) },
          { model: 'claude-opus-5-5', ...counts(n * 0.36, 6, true) },
        ],
      })),
    ],
  },
];
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const app = await serve({
    db: ':memory:',
    cwd: tmpdir(),
    port: 0,
    available: ['demo'],
    limit: 1,
    discover: async () => {
      throw Error('offline');
    },
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 1020 }, locale: 'en-US' });
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    const project = [{ ...usage[0], days: usage[0].days.slice(-1) }];
    await page.route('**/api/state', async (route) => {
      const state = await (await route.fetch()).json();
      await route.fulfill({
        json: {
          ...state,
          checkingAccounts: false,
          installed: ['codex', 'claude', 'demo'],
          accounts: [account, other, third, pending, consoleAccount],
          usage: project,
        },
      });
    });
    let source = 'full';
    let reads = 0;
    const requests: string[] = [];
    let active = 0;
    let peak = 0;
    let failClaude = false;
    let wait: Promise<void> | undefined;
    await page.route('**/api/usage', (route) => {
      reads++;
      return route.fulfill({
        status: source === 'error' ? 503 : 200,
        json: { usage, partial: source === 'partial' },
      });
    });
    await page.route('**/api/accounts', async (route) => {
      const { kind, id } = route.request().postDataJSON();
      if (kind !== 'limits') return route.fulfill({ json: [] });
      requests.push(id);
      peak = Math.max(peak, ++active);
      await wait;
      --active;
      if (id === third.id) return route.fulfill({ json: [{ label: 'Primary', status: 'allowed' }] });
      if (id === other.id)
        return route.fulfill({
          status: failClaude ? 503 : 200,
          json: failClaude ? 'offline' : [{ ...weekly, usedPercent: 41 }],
        });
      return route.fulfill({
        json: [
          { ...weekly, usedPercent: 48 },
          { label: '5h', usedPercent: 33, resetsAt: now + 2 * hour },
          { label: 'Other', status: 'allowed_warning' },
        ],
      });
    });
    const dialog = page.getByRole('dialog', { name: 'Usage' });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const capture = async (name: string) => {
      await page.evaluate(async () => {
        await (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition
          ?.finished;
        await Promise.allSettled(
          document
            .getAnimations()
            .filter((a) => a.effect?.getTiming().iterations === 1)
            .map((a) => a.finished),
        );
      });
      await dialog.screenshot({
        path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-' + name + '.png'),
      });
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    };
    await page.goto(app.origin);
    await page.evaluate(() => {
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = (options) => {
        const dialog = document.querySelector('.tool-dialog[open]');
        if (dialog?.getAnimations().length) reportError(Error('Usage snapshot during dialog motion'));
        performance.mark('usage-transition');
        return start(options);
      };
    });
    await button('Usage').click();

    const tab = (name: string) => dialog.getByRole('tab', { name, exact: true });
    // Limits open first. The token history is one tab away.
    await tab('Limits').and(page.locator('[aria-selected=true]')).waitFor();
    assert.deepEqual(await dialog.getByRole('tab').allTextContents(), ['Limits', 'Tokens']);
    await tab('Tokens').click();
    const refresh = button('Refresh all accounts');
    async function captureTransition(name: string, selector: string, trigger: () => Promise<void>) {
      await dialog.evaluate((el, selector) => {
        el.querySelector(selector)!.addEventListener(
          'transitionrun',
          () => {
            for (const a of el.getAnimations({ subtree: true })) {
              if (!(a instanceof CSSTransition)) continue;
              a.pause();
              a.currentTime = Number(a.effect!.getTiming().duration) * 0.35;
            }
          },
          { once: true },
        );
      }, selector);
      await trigger();
      await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
      await dialog.screenshot({
        path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-' + name + '.png'),
      });
      await dialog.evaluate((el) =>
        el.getAnimations({ subtree: true }).forEach((a) => {
          if (a.playState === 'paused') a.play();
        }),
      );
    }
    async function switchTabs() {
      const frames = await dialog.evaluate(async (dialog) => {
        const tabs = dialog.querySelectorAll<HTMLButtonElement>('[role=tab]');
        // Start from the selected tab and alternate, ending where it began.
        const first = [...tabs].findIndex((t) => t.getAttribute('aria-selected') === 'true');
        const active = dialog.querySelector<HTMLElement>('[role=tabpanel][aria-hidden=false]')!;
        const frames = [];
        const controls = [
          dialog,
          ...dialog.querySelectorAll(
            '.tool-title,[role=tab],.usage-account,.segments[aria-label="Usage period"],.usage-refresh',
          ),
        ];
        const start = performance.now();
        const times = [0, 90, 160, 430];
        let step = 0;
        do {
          await new Promise(requestAnimationFrame);
          const elapsed = performance.now() - start;
          if (frames.length && elapsed >= times[step]) {
            tabs[(first + ++step) % 2].click();
            await Promise.resolve();
            // Sample the midpoint even when a busy worker skips several animation frames.
            for (const a of active.getAnimations()) {
              if (a instanceof CSSTransition && a.transitionProperty === 'opacity') {
                a.currentTime = Number(a.effect!.getTiming().duration) / 2;
              }
            }
          }
          frames.push({
            opacity: +getComputedStyle(active).opacity,
            bounds: controls.map((el) => {
              const { x, y, width, height } = el.getBoundingClientRect();
              return [x, y, width, height];
            }),
          });
        } while (step < times.length || performance.now() - start < 680);
        return frames;
      });
      for (const frame of frames) assert.deepEqual(frame.bounds, frames[0].bounds);
      assert.ok(frames.some((f) => f.opacity > 0 && f.opacity < 1));
    }
    const rows = dialog.locator('tbody tr');
    const total = dialog.locator('.token-total');
    await dialog.getByText('All projects', { exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(0, 0);
    await capture('overview');
    // Headless Chromium doesn't emit visibilitychange for frozen/active pages.
    // Exercise the actual resume listener with a newer project quota reading.
    const resume = async () => {
      await Promise.all([
        page.waitForResponse(app.origin + '/api/state'),
        page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
      ]);
    };
    await page.evaluate(() => {
      performance.clearMarks('usage-transition');
    });
    const baseline = reads;
    project[0].windows = [{ ...weekly, updatedAt: now + 1, usedPercent: 8 }];
    await resume();
    await page
      .locator('.usage-button[data-tip="Usage"] .mini-limit span[style*="width: 8%"]')
      .waitFor({ state: 'attached' });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert.equal(reads, baseline);
    await page.screenshot({ path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-resume.png') });
    // A changed project can also return the same aggregate. Neither case
    // should snapshot unchanged text. A real increase should animate.
    const todayUsage = usage[0].days.at(-1)!;
    project[0].days = [{ ...todayUsage, turns: todayUsage.turns + 1 }];
    await Promise.all([page.waitForResponse(app.origin + '/api/usage'), resume()]);
    await capture('same-aggregate');
    assert.equal(await page.evaluate(() => performance.getEntriesByName('usage-transition').length), 0);
    await pauseNextUpdate();
    todayUsage.turns += 2;
    project[0].days = [todayUsage];
    await resume();
    await dialog.getByText('280 turns').waitFor();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    await page.screenshot({
      path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-data-intermediate.png'),
    });
    await resumeUpdate();
    todayUsage.turns -= 2;
    await resume();
    await dialog.getByText('278 turns').waitFor();
    await capture('restored');
    assert.deepEqual(errors, []);
    await switchTabs();
    await total.waitFor();
    assert.equal(await total.innerText(), '3.76B');
    await dialog.getByText('278 turns').waitFor();
    assert.deepEqual(await dialog.locator('.provider-count strong').allTextContents(), ['2.18B', '1.58B']);
    assert.match(await dialog.locator('.provider-count').first().innerText(), /58\.0% of tokens/);
    assert.equal(await dialog.locator('.usage-totals strong').last().innerText(), '$23,473.87');
    assert.equal(await rows.first().locator('td').nth(3).innerText(), '$1,672.27');
    assert.equal(await dialog.locator('.usage-plot svg g').count(), 2);
    assert.equal(await dialog.locator('.usage-plot button').count(), 7);
    assert.deepEqual(await dialog.locator('.usage-types b').allTextContents(), [
      '131M',
      '3.53B',
      '56.7M',
      '37.6M',
    ]);
    assert.match(await rows.first().innerText(), /gpt-6.3-astra/);
    const plot = dialog.locator('.usage-plot');
    const today = plot.locator('button').last();
    await today.focus();
    const detail = dialog.locator('.daily-detail > [data-active=true]');
    await detail.getByText('227,700,000', { exact: true }).waitFor();
    await detail.getByText('216,200,000', { exact: true }).waitFor();
    await detail.getByText('2,300,000', { exact: true }).waitFor();
    await capture('day');
    await today.press('ArrowLeft');
    await detail.getByText('420,000,000', { exact: true }).waitFor();
    const box = (await plot.boundingBox())!;
    const hover = async (fraction: number) =>
      page.mouse.move(box.x + fraction * box.width, box.y + box.height / 2);
    await hover(0.48);
    await capture('cursor-left');
    const tip = dialog.locator('.daily-detail');
    assert.equal(await tip.count(), 1);
    const before = (await tip.boundingBox())!;
    await captureTransition('cursor-intermediate', '.daily-detail', () => hover(0.52));
    await capture('cursor-right');
    const after = (await tip.boundingBox())!;
    assert.equal(before.width, after.width);
    assert.ok(after.x > before.x && after.x - before.x < box.width * 0.05);
    await hover(0.58);
    await detail.getByText('180,000,000', { exact: true }).waitFor();
    await hover(0.59);
    await detail.getByText('260,000,000', { exact: true }).waitFor();
    await page.mouse.move(0, 0);
    await captureTransition('tab-intermediate', '.usage-panel[inert]', () => tab('Limits').click());
    await dialog.getByText('Weekly', { exact: true }).first().waitFor();
    await page.mouse.move(0, 0);
    await capture('limits');
    await dialog.getByText('Console · API billing').waitFor();
    assert.deepEqual(await dialog.locator('.usage-account-tokens b').allTextContents(), [
      '1.58B',
      '90M',
      '2.18B',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
    ]);
    assert.deepEqual(await dialog.locator('.quota-left strong').allTextContents(), ['92%', '74%', '48%']);
    assert.equal(await dialog.locator('.quota-bar i').count(), 3);
    assert.ok(
      await dialog
        .locator('.quota-bar i')
        .first()
        .evaluate((marker) => marker.clientHeight === marker.parentElement?.clientHeight),
    );
    await dialog.getByRole('meter', { name: /Weekly.*Fable left/ }).waitFor();
    await dialog.getByText('6d 19h').waitFor();
    assert.equal(await dialog.locator('.usage-refresh').count(), 1);
    await pauseNextUpdate();
    await chooseOption(dialog.getByLabel('Usage account'), account.id);
    let finish!: () => void;
    wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const prior = reads;
    // Click once during the account filter animation, then wait for the busy state to render.
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    const control = (await refresh.boundingBox())!;
    await page.mouse.click(control.x + control.width / 2, control.y + control.height / 2);
    await resumeUpdate();
    await refresh.and(page.locator(':disabled')).waitFor();
    await refresh.evaluate((el) => (el as HTMLButtonElement).click());
    await tab('Tokens').click();
    await tab('Tokens').and(page.locator('[aria-selected=true]')).waitFor();
    assert.equal(await refresh.isDisabled(), true);
    await tab('Limits').click();
    await tab('Limits').and(page.locator('[aria-selected=true]')).waitFor();
    finish();
    wait = undefined;
    await dialog.getByText('52%', { exact: true }).waitFor();
    assert.equal(reads, prior + 1);
    assert.equal(peak, 2);
    assert.deepEqual(requests.sort(), [account.id, other.id, third.id].sort());
    await chooseOption(dialog.getByLabel('Usage account'), '');
    await dialog.getByText('59%', { exact: true }).waitFor();
    await dialog.getByText('Near limit').waitFor();
    assert.equal(await dialog.locator('.quota-bar i').count(), 4);
    assert.equal(await dialog.getByRole('meter').count(), 4);
    await capture('refreshed');
    await captureTransition('return-intermediate', '.usage-panel[inert]', () => tab('Tokens').click());
    await total.waitFor();
    source = 'error';
    failClaude = true;
    await refresh.click();
    await dialog.getByRole('alert').filter({ hasText: 'Studio' }).waitFor();
    assert.equal(await total.innerText(), '3.76B');
    await tab('Limits').click();
    await dialog.getByText('59%', { exact: true }).waitFor();
    await capture('partial-refresh');
    async function pauseNextUpdate() {
      await page.evaluate(() => {
        const controller = new AbortController();
        document.addEventListener(
          'animationstart',
          (e) => {
            if (!e.pseudoElement.startsWith('::view-transition-')) return;
            controller.abort();
            for (const a of document.getAnimations()) {
              if (!(a.effect instanceof KeyframeEffect)) continue;
              if (!a.effect.pseudoElement?.startsWith('::view-transition-')) continue;
              a.pause();
              a.currentTime = 100;
            }
          },
          { signal: controller.signal },
        );
      });
    }
    async function resumeUpdate() {
      await page.evaluate(() =>
        document
          .getAnimations()
          .filter((a) => a.playState === 'paused')
          .forEach((a) => a.play()),
      );
    }
    source = 'full';
    failClaude = false;
    await pauseNextUpdate();
    await refresh.click();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    // Click directly during the refresh animation without Playwright waiting for an overlay to clear.
    const tokens = (await tab('Tokens').boundingBox())!;
    await page.mouse.click(tokens.x + tokens.width / 2, tokens.y + tokens.height / 2);
    await resumeUpdate();
    await dialog.getByRole('alert').waitFor({ state: 'detached' });
    await total.waitFor();
    await capture('after-refresh');
    // A real pointer can reverse the period before the previous graph has finished.
    // Locator.click() alone can wait out the very animation we're trying to test.
    await pauseNextUpdate();
    await button('30 days').click();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    await page.screenshot({
      path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-range-intermediate.png'),
    });
    assert.equal(await dialog.evaluate((el) => getComputedStyle(el).viewTransitionName), 'none');
    assert.match(
      await page.evaluate(() => getComputedStyle(document.documentElement, '::view-transition').clipPath),
      /^inset\(/,
    );
    for (const name of ['7 days', 'Day', 'Turns', 'Close usage']) {
      assert.ok(
        await button(name).evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }),
        name + ' should be interactive mid-transition',
      );
    }
    const week = (await button('7 days').boundingBox())!;
    await page.mouse.click(week.x + week.width / 2, week.y + week.height / 2);
    await resumeUpdate();
    await dialog.locator('.usage-plot button').nth(7).waitFor({ state: 'detached' });
    assert.equal(await button('7 days').getAttribute('aria-pressed'), 'true');
    await capture('week-again');
    await pauseNextUpdate();
    await button('Turns').click();
    await rows.first().getByText('claude-fable-5-2').waitFor();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    await page.screenshot({
      path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-intermediate.png'),
    });
    await resumeUpdate();

    await button('Day').click();
    await dialog.getByRole('columnheader', { name: 'Day' }).waitFor();
    assert.equal(await rows.count(), 7);
    await capture('days');
    await button('Model').click();
    await button('30 days').click();
    const missing = dialog.getByText('Model not recorded');
    await missing.waitFor();
    assert.equal(await dialog.locator('.usage-plot button').count(), 30);
    assert.equal(await rows.filter({ hasText: 'unknown-model' }).locator('td').nth(3).innerText(), '\u2014');
    assert.match(await dialog.locator('.usage-totals strong').last().innerText(), /partial$/);
    await capture('month');
    await missing.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await missing.hover();
    await page
      .locator('.hive-tip:popover-open')
      .filter({ hasText: "Hive doesn't guess which model was used." })
      .waitFor();
    await page.screenshot({
      path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-model-tip.png'),
    });
    await page.mouse.move(0, 0);
    // Offscreen rows must stay clipped to the panel when sorting a scrolled table.
    const panel = dialog.getByRole('tabpanel', { name: 'Tokens' });
    await panel.evaluate((el) => (el.scrollTop = el.scrollHeight));
    assert.ok(await panel.evaluate((el) => el.scrollTop > 0));
    await pauseNextUpdate();
    await button('Turns').click();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    await page.screenshot({
      path: join(process.env.HIVE_USAGE_SHOTS || tmpdir(), 'hive-usage-scrolled-intermediate.png'),
    });
    await resumeUpdate();
    await panel.evaluate((el) => (el.scrollTop = 0));
    await chooseOption(dialog.getByLabel('Usage account'), other.id);
    await total.filter({ hasText: '3.07B' }).waitFor();
    await capture('filtered');
    await chooseOption(dialog.getByLabel('Usage projects'), 'project');
    await dialog.getByText(/No token activity/).waitFor();
    await chooseOption(dialog.getByLabel('Usage account'), account.id);
    await total.filter({ hasText: '90M' }).waitFor();
    await capture('project');
    const bounds = (await dialog.boundingBox())!;
    const inside = { clientX: bounds.x + 40, clientY: bounds.y + 25 };
    await dialog.dispatchEvent('pointerdown', inside);
    await dialog.dispatchEvent('click', inside);
    assert.equal(await dialog.getAttribute('inert'), null);
    await page.mouse.move(inside.clientX, inside.clientY);
    await page.mouse.down();
    await page.mouse.move(3, 3);
    await page.mouse.up();
    assert.equal(await dialog.getAttribute('inert'), null);
    await page.mouse.click(3, 3);
    await dialog.waitFor({ state: 'detached' });
    source = 'partial';
    await button('Switch to light mode').click();
    await page.setViewportSize({ width: 375, height: 812 });
    await button('Threads').click();
    await button('Usage').click();
    await dialog.getByText(/Partial totals/).waitFor();
    await capture('mobile-initial');
    await switchTabs();
    await tab('Tokens').click();
    await total.waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button('30 days').click();
    assert.equal(await dialog.locator('.usage-plot button').count(), 30);
    assert.equal(await dialog.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    await capture('mobile');
    await page.setViewportSize({ width: 320, height: 680 });
    await capture('small');
    await rows.first().scrollIntoViewIfNeeded();
    await capture('breakdown');
    await tab('Limits').click();
    await capture('accounts');
    assert.equal(await dialog.evaluate((el) => el.scrollTop), 0);
    await tab('Limits').press('ArrowLeft');
    await total.waitFor();
    assert.equal(await dialog.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    await button('Close usage').click();
    source = 'error';
    await button('Usage').click();
    await dialog.getByText(/This project only/).waitFor();
    await tab('Tokens').click();
    await total.waitFor();
    assert.equal(await total.innerText(), '90M');
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(browser.contexts().map((ctx) => ctx.close()));
    await app.close();
  }
} finally {
  await browser.close();
}

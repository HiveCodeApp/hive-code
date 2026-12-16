import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { Profiles } from '../apps/server/src/profiles.ts';
import { reviewShots } from './review-shot.ts';

const shot = reviewShots(process.env.HIVE_ACCOUNT_SHOTS);
const root = mkdtempSync(join(tmpdir(), 'hive-drainage-'));
const app = await serve({
  cwd: root,
  accountRoot: root,
  db: ':memory:',
  port: 0,
  limit: 1,
  available: ['demo', 'codex', 'claude'],
  discover: async () => {
    throw Error('Offline fixture');
  },
});
try {
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1152, height: 800 } });
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    const linked = {
      id: randomUUID(),
      provider: 'codex' as const,
      system: false as const,
      connected: true,
      verified: true,
      label: 'ChatGPT 2',
      email: 'work@example.invalid',
      plan: 'Team',
    };
    const personal = {
      ...linked,
      id: randomUUID(),
      label: 'Personal',
      email: 'home@example.invalid',
      plan: 'Plus',
    };
    const claude = {
      ...linked,
      id: randomUUID(),
      provider: 'claude' as const,
      label: 'Studio',
      email: 'studio@example.invalid',
      plan: 'Pro',
    };
    const file = join(root, 'account-drainage.json');
    const saved = () => JSON.parse(readFileSync(file, 'utf8'));
    // Show the same synthetic inventory to the server's stale-order guard and UI.
    const paid = { ...claude, id: randomUUID(), label: 'Metered', billing: 'api' as const };
    mock.method(Profiles.prototype, 'list', () => [linked, personal, claude, paid]);
    const requests: Array<{ accountId: string; drainOrder?: string[] }> = [];
    await page.route('**/api/command', (route) => {
      requests.push(route.request().postDataJSON().command);
      return route.fulfill({ status: 409, json: 'Stopped before dispatch' });
    });
    await page.route('**/api/accounts', (route) =>
      route.fulfill({ json: route.request().postDataJSON().kind === 'effort' ? null : [] }),
    );
    await page.goto(app.origin);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const draft = page.getByLabel('Message', { exact: true });
    await draft.fill('Drafted before consent');
    await button('Settings').click();
    await button('Providers').click();
    const panel = page.locator('.account-drainage');
    const settled = () =>
      page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
    await panel.waitFor();
    await settled();
    await panel.scrollIntoViewIfNeeded();
    const toggle = (name: string) => panel.getByRole('button', { name, exact: true });
    assert.equal(await toggle('Off').getAttribute('aria-pressed'), 'true');
    await toggle('On').click();
    await panel.locator('.drainage-order:not([inert])').waitFor();
    await settled();
    await shot('drainage', panel);
    assert.equal(await panel.getByText('Metered').count(), 0);
    assert.equal(await panel.getByRole('list', { name: 'Claude' }).getByRole('button').count(), 0);
    const first = panel.locator('li').first();
    assert.ok(await button('Move ChatGPT 2 up').isDisabled());
    await page.evaluate(() => {
      const controller = new AbortController();
      document.addEventListener(
        'animationstart',
        (event) => {
          if (!event.pseudoElement.startsWith('::view-transition-')) return;
          controller.abort();
          for (const animation of document.getAnimations()) {
            const effect = animation.effect;
            if (
              !(effect instanceof KeyframeEffect) ||
              !effect.pseudoElement?.startsWith('::view-transition-')
            )
              continue;
            animation.pause();
            animation.currentTime = Number(effect.getTiming().duration) / 2;
          }
        },
        { signal: controller.signal },
      );
    });
    await button('Move Personal up').click();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    await shot('drainage-mid', panel, true);
    await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === 'paused')
        .forEach((a) => a.finish()),
    );
    await first.filter({ hasText: 'Personal' }).waitFor();
    assert.deepEqual(saved().order, { codex: [personal.id, linked.id], claude: [claude.id] });
    await settled();
    await page.route('**/api/account-drainage', (route) => route.fulfill({ status: 400, json: 'Rejected' }), {
      times: 1,
    });
    await toggle('Off').click();
    await panel.getByRole('alert').waitFor();
    assert.equal(saved().enabled, true);
    await toggle('Off').click();
    await panel.locator('.drainage-order[inert]').waitFor();
    assert.equal(saved().enabled, false);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await settled();
    await toggle('On').click();
    await button('Move Personal down').click();
    await first.filter({ hasText: 'ChatGPT 2' }).waitFor();
    assert.equal(
      await page.evaluate(() =>
        document
          .getAnimations()
          .some(
            (a) =>
              a.effect instanceof KeyframeEffect &&
              Number(a.effect.getTiming().duration) > 0 &&
              a.effect.pseudoElement?.startsWith('::view-transition-'),
          ),
      ),
      false,
    );
    await settled();
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    await panel.scrollIntoViewIfNeeded();
    await shot('drainage-light', panel);
    await button('Close settings').click();
    await draft.waitFor();
    const pin = button('Keep selected account');
    assert.ok(!(await pin.isVisible()));
    assert.equal(await draft.inputValue(), 'Drafted before consent');
    const trySend = async () => {
      await Promise.all([page.waitForResponse('**/api/command'), button('Send').click()]);
      return requests.at(-1)!;
    };
    assert.equal((await trySend()).drainOrder, undefined);
    await draft.fill('');
    await pin.waitFor();
    await draft.fill('New automatic request');
    assert.deepEqual((await trySend()).drainOrder, [linked.id, personal.id]);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const composer = page.locator('.composer');
    await shot('drainage-pin', composer);
    await pin.evaluate((el) => {
      const row = el.closest('.team-collapse')!;
      row.addEventListener(
        'transitionrun',
        () => {
          for (const animation of row.getAnimations()) {
            if (!(animation instanceof CSSTransition)) continue;
            animation.pause();
            animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
          }
        },
        { once: true },
      );
    });
    const row = page.locator('.team-collapse').filter({ hasText: 'Keep selected account' });
    const startHeight = (await row.boundingBox())!.height;
    await pin.click();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    const halfway = (await row.boundingBox())!.height;
    assert.ok(halfway > 0 && halfway < startHeight);
    await shot('drainage-pin-mid', composer, true);
    await row.evaluate((el) => el.getAnimations().forEach((a) => a.finish()));
    await row.waitFor({ state: 'hidden' });
    await shot('drainage-pinned', composer);
    const pinned = await trySend();
    assert.equal(pinned.accountId, linked.id);
    assert.equal(pinned.drainOrder, undefined);
    assert.deepEqual(errors, []);
    console.log('Account order, opt-in, draft pinning, save failure, transition and reduced motion passed');
  } finally {
    await browser.close();
  }
} finally {
  mock.restoreAll();
  await app.close();
  rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';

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
      provider: 'codex',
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
      provider: 'claude',
      label: 'Studio',
      email: 'studio@example.invalid',
      plan: 'Pro',
    };
    const file = join(root, 'account-drainage.json');
    const saved = () => JSON.parse(readFileSync(file, 'utf8'));
    // Simulate linked profiles while exercising the real save and broadcast.
    await page.route('**/api/state', async (route) => {
      const state = await (await route.fetch()).json();
      state.accounts = [linked, personal, claude, ...state.accounts];
      state.drainage.order = existsSync(file)
        ? saved().order
        : { codex: [linked.id, personal.id], claude: [claude.id] };
      await route.fulfill({ json: state });
    });
    await page.route('**/api/accounts', (route) =>
      route.fulfill({ json: route.request().postDataJSON().kind === 'effort' ? null : [] }),
    );
    await page.goto(app.origin);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('Settings').click();
    await button('Providers').click();
    const panel = page.locator('.account-drainage');
    const settled = () =>
      page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
    await panel.waitFor();
    await settled();
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(tmpdir(), 'hive-drainage.png') });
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
    await page.screenshot({ path: join(tmpdir(), 'hive-drainage-mid.png') });
    await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === 'paused')
        .forEach((a) => a.finish()),
    );
    await first.filter({ hasText: 'Personal' }).waitFor();
    assert.deepEqual(saved().order, { codex: [personal.id, linked.id], claude: [claude.id] });
    await settled();
    const toggle = (name: string) => panel.getByRole('button', { name, exact: true });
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
    await page.screenshot({ path: join(tmpdir(), 'hive-drainage-light.png') });
    assert.deepEqual(errors, []);
    console.log('Account drainage ordering, save failure, toggle and reduced motion passed');
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
  rmSync(root, { recursive: true, force: true });
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { reviewShots } from './review-shot.ts';
import { chooseOption } from './dropdown.ts';

const shot = reviewShots(process.env.HIVE_ACCOUNT_SHOTS);

// Keep the real local profile store for add, rename and disconnect. Supply a
// connected account in snapshots only, without a provider login or live turn.
const root = mkdtempSync(join(tmpdir(), 'hive-provider-settings-'));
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
    await page.route('**/api/state', async (route) => {
      const state = await (await route.fetch()).json();
      await route.fulfill({
        json: {
          ...state,
          machine: 'Studio',
          project: 'Sample project',
          accounts: [linked, ...state.accounts],
        },
      });
    });
    await page.route('**/api/accounts', (route) => {
      const { kind } = route.request().postDataJSON();
      if (['add', 'instructions', 'rename', 'remove'].includes(kind)) return route.continue();
      assert.ok(['models', 'effort', 'limits'].includes(kind), 'No real sign-in or verification');
      return route.fulfill({ json: kind === 'effort' ? null : [] });
    });
    await page.goto(app.origin);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('Settings').click();
    await button('Providers').click();
    const panel = page.locator('.provider-settings');
    const row = (name: string) => panel.locator('.connect-row').filter({ hasText: name });
    await row(linked.email).waitFor();
    const settled = () =>
      page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
    await settled();
    await shot('hive-providers', page);
    // Pause the outgoing and incoming views at halfway, independent of CPU speed.
    await page.evaluate(() => {
      const controller = new AbortController();
      document.addEventListener(
        'animationstart',
        (e) => {
          if (!e.pseudoElement.startsWith('::view-transition-')) return;
          controller.abort();
          for (const a of document.getAnimations()) {
            if (
              !(a.effect instanceof KeyframeEffect) ||
              !a.effect.pseudoElement?.startsWith('::view-transition-')
            )
              continue;
            a.pause();
            a.currentTime = Number(a.effect.getTiming().duration) / 2;
          }
        },
        { signal: controller.signal },
      );
    });
    await row(linked.email).click();
    await page.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
    await shot('hive-provider-transition', page, true);
    // The transition layer can be 0 x 0. Clip relative to the dialog's edges
    // so the snapshots remain visible when Chromium omits the root snapshot.
    assert.ok(
      await page.locator('dialog').evaluate((dialog) => {
        if (!(dialog instanceof HTMLDialogElement)) return false;
        const clip = getComputedStyle(document.documentElement, '::view-transition').clipPath;
        return (
          clip.includes('100% - ' + (dialog.offsetLeft + dialog.offsetWidth) + 'px') &&
          clip.includes('100% - ' + (dialog.offsetTop + dialog.offsetHeight) + 'px')
        );
      }),
    );
    const fades = await page.evaluate(() => {
      const samples = new Set<string>();
      for (const a of document.getAnimations()) {
        if (a.playState !== 'paused' || !(a.effect instanceof KeyframeEffect)) continue;
        const pseudo = a.effect.pseudoElement;
        if (pseudo) {
          const opacity = Number(getComputedStyle(document.documentElement, pseudo).opacity);
          if (opacity > 0 && opacity < 1) samples.add(pseudo.split('(')[0]);
        }
        a.play();
      }
      return [...samples];
    });
    assert.ok(fades.includes('::view-transition-old') && fades.includes('::view-transition-new'));
    await settled();
    const input = panel.getByRole('textbox', { name: 'Account name' });
    assert.equal(await input.inputValue(), linked.label);
    assert.ok(await button('Save name').isDisabled());
    await shot('hive-provider-edit', page);
    await page.keyboard.press('Escape');
    // Repeated Escape must keep returning to the account list even when
    // Chromium stops making the native dialog cancel event cancelable.
    for (let i = 0; i < 2; i++) {
      await row(linked.email).click();
      await input.waitFor();
      await page.keyboard.press('Escape');
    }
    await row('Add Claude').click();
    assert.equal(await button('Claude subscription').getAttribute('aria-pressed'), 'true');
    await settled();
    await panel.locator('.previous').click();
    await row('Add ChatGPT').click();
    await button('Sign in with ChatGPT').click();
    await panel.getByText(/codex login/).waitFor();
    assert.equal(await input.inputValue(), 'ChatGPT 3');
    await input.fill('  Personal  ');
    await button('Save name').click();
    await row('Personal').waitFor();
    await row(linked.email).waitFor();
    await settled();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await row('Add ChatGPT').click();
    await input.fill('personal');
    await button('Sign in with ChatGPT').click();
    await panel
      .getByRole('alert')
      .filter({ hasText: /already in use/ })
      .waitFor();
    await page.setViewportSize({ width: 360, height: 740 });
    await chooseOption(page.getByLabel('Settings category'), 'Models');
    await chooseOption(page.getByLabel('Settings category'), 'Providers');
    await row('Personal').waitFor();
    await shot('hive-providers-mobile', page);
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await row('Personal').click();
    assert.equal(
      await page.evaluate(() => document.documentElement.matches(':active-view-transition')),
      false,
    );
    assert.equal(await input.inputValue(), 'Personal');
    await button('Remove from Hive').click();
    await button('Keep').click();
    await button('Remove from Hive').click();
    await button('Disconnect').click();
    await row(linked.email).waitFor();
    await row('Personal').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log('Provider settings, isolated account creation, rename and disconnect passed');
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
  rmSync(root, { recursive: true, force: true });
}

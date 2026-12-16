import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Locator, type Page } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { reviewShots } from './review-shot.ts';

export async function ownerBrowser(
  exercise: (page: Page, origin: string, unlock: () => Promise<void>) => Promise<void>,
) {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'hive-ui-'));
  const secret = randomUUID();
  const app = await serve({
    cwd: dir.path,
    secret,
    db: ':memory:',
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample({ cpuPercent: 12 }),
  });
  try {
    const browser = await chromium.launch({ args: ['--disable-gpu'] });
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
      page.setDefaultTimeout(12000);
      const errors: string[] = [];
      page.on('pageerror', (error) => {
        // Report the error type and bundled location without including
        // workspace contents, URLs or submitted values.
        const location = error.stack?.match(/assets\/[\w.-]+\.js:\d+:\d+/)?.[0];
        const reason = error.message.match(
          /ResizeObserver loop|Failed to fetch|not defined|transition|aborted/i,
        )?.[0];
        errors.push([error.name, reason, location].filter(Boolean).join(' '));
      });
      await exercise(page, app.origin, async () => {
        await page.getByLabel('Access key').fill(secret);
        await page.getByRole('button', { name: 'Unlock workspace' }).click();
        await page.getByRole('button', { name: 'Try the local demo' }).click();
      });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  } finally {
    await app.close();
  }
}
export async function shot(page: Page, name: string) {
  await reviewShots(process.env.HIVE_HOST_SHOTS)(name, page);
}

export async function openDialog(page: Page, button: Locator, name: string) {
  // Arm the listener before clicking. A round trip to the test process
  // can take longer than the entire entrance on a busy machine.
  await page.evaluate(() => {
    const controller = new AbortController();
    document.addEventListener(
      'transitionrun',
      (event) => {
        const el = event.target;
        if (!(el instanceof HTMLDialogElement) || event.propertyName !== 'opacity' || event.pseudoElement)
          return;
        controller.abort();
        for (const animation of el.getAnimations()) {
          animation.pause();
          animation.currentTime = Number(animation.effect?.getTiming().duration) / 2;
        }
      },
      { signal: controller.signal },
    );
  });
  await button.click();
  const dialog = page.locator('dialog[open]');
  await page.waitForFunction(() =>
    document
      .querySelector('dialog[open]')
      ?.getAnimations()
      .some((a) => a.playState === 'paused'),
  );
  const opacity = await dialog.evaluate((el) => Number(getComputedStyle(el).opacity));
  assert.ok(opacity > 0 && opacity < 1);
  await reviewShots(process.env.HIVE_HOST_SHOTS)(name, page, true);
  await dialog.evaluate((el) => el.getAnimations().forEach((a) => a.play()));
}

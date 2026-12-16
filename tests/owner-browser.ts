import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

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
      let errors = 0;
      page.on('pageerror', () => errors++);
      await exercise(page, app.origin, async () => {
        await page.getByLabel('Access key').fill(secret);
        await page.getByRole('button', { name: 'Unlock workspace' }).click();
        await page.getByRole('button', { name: 'Try the local demo' }).click();
      });
      assert.equal(errors, 0);
    } finally {
      await browser.close();
    }
  } finally {
    await app.close();
  }
}
export async function shot(page: Page, name: string, midway = false) {
  const dir = join(tmpdir(), 'hive-ui-review');
  await mkdir(dir, { recursive: true });
  if (midway) {
    await page.locator('dialog[open]').evaluate((el) => {
      for (const animation of el.getAnimations()) {
        animation.pause();
        animation.currentTime = 100;
      }
    });
    const opacity = await page.locator('dialog[open]').evaluate((el) => Number(getComputedStyle(el).opacity));
    assert.ok(opacity > 0 && opacity < 1);
  }
  await page.screenshot({ path: join(dir, name + '.png'), animations: midway ? 'allow' : 'disabled' });
  if (midway)
    await page.locator('dialog[open]').evaluate((el) => el.getAnimations().forEach((a) => a.play()));
}

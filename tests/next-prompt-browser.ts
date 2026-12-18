import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { nextPrompt } from '../apps/web/src/nextPrompt.ts';

const prompt = 'List the remaining steps.';
assert.equal(nextPrompt('Try asking: “' + prompt + '”'), prompt);
assert.equal(nextPrompt('### Recommended prompt\n```text\n' + prompt + '\n```'), prompt);
assert.equal(nextPrompt('Should I continue?'), undefined);
assert.equal(nextPrompt('Next prompt: Old\nMore text'), undefined);
const browser = await chromium.launch({ args: ['--disable-gpu'] });
const cwd = mkdtempSync(join(tmpdir(), 'hive-suggestion-'));
try {
  const app = await serve({
    cwd,
    db: ':memory:',
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample({ cpuPercent: 10 }),
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    await page.route('**/api/state', async (route) => {
      const state = await (await route.fetch()).json();
      for (const thread of state.threads)
        for (const m of thread.messages)
          if (m.role === 'assistant') m.text = 'Ready.\n\n**Next prompt:** ' + prompt;
      await route.fulfill({ json: state });
    });
    await page.goto(app.origin);
    await page.getByRole('button', { name: 'Try the local demo' }).click();
    const box = page.getByLabel('Message', { exact: true });
    await box.fill('Summarize progress');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const hint = page.locator('#next-prompt .runtime-copy > span:last-child');
    for (const key of ['Tab', 'Space', 'Escape']) {
      if (key !== 'Tab') await page.reload();
      await hint.filter({ hasText: prompt }).waitFor();
      assert.equal(await box.inputValue(), '');
      await box.fill('My');
      await box.press('Space');
      assert.equal(await box.inputValue(), 'My ');
      await box.fill('');
      await hint.filter({ hasText: prompt }).waitFor();
      await box.press(key);
      assert.equal(await box.inputValue(), key === 'Escape' ? '' : prompt);
      if (key === 'Tab') {
        const opacity = await page.locator('#next-prompt [aria-hidden]').evaluate((el) => {
          const animation = el.getAnimations()[0];
          animation.currentTime = 70;
          return Number(getComputedStyle(el).opacity);
        });
        assert(opacity > 0 && opacity < 1);
      }
      await box.fill('');
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
  } finally {
    await app.close();
  }
} finally {
  await browser.close();
  rmSync(cwd, { recursive: true, force: true });
}

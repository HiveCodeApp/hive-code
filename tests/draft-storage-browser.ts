// Real tab storage failures, without using the browser's actual disk quota.
// All drafts are synthetic, with an ephemeral loopback owner and demo provider.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-draft-storage-'));
let service: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
try {
  const app = (service = await serve({
    port: 0,
    cwd,
    db: ':memory:',
    limit: 1,
    available: ['demo'],
    simulation: demo(8),
    sampleGpu: async () => [],
    sampleHost: () => syntheticSample(),
    discover: async () => {
      throw Error('Offline fixture');
    },
  }));
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  for (const denied of [true, false]) {
    const page = await browser.newPage({ viewport: { width: 1240, height: 850 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(12000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.name));
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const message = page.getByLabel('Message', { exact: true });
    const warning = page.getByText(/Draft recovery is unavailable/).last();
    const send = button('Send');
    const done = page.locator('nav .chosen [aria-label="Done"]');
    const starter = button('Try an approval');
    const inputIs = (text: string) =>
      page.waitForFunction(
        (v) => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.value === v,
        text,
      );
    await page.addInitScript((disabled) => {
      if (disabled) {
        for (const key of ['localStorage', 'sessionStorage']) {
          Object.defineProperty(window, key, {
            get() {
              throw new DOMException('Fixture denied storage', 'SecurityError');
            },
          });
        }
        return;
      }
      localStorage.setItem('hive.account', 'demo');
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'hive.composer.v1' && Reflect.get(window, 'outOfSpace'))
          throw new DOMException('Full', 'QuotaExceededError');
        write.call(this, key, value);
      };
    }, denied);
    await page.goto(app.origin);
    if (denied) {
      await button('Try the local demo').click();
      await warning.waitFor();
      await message.fill('Open tabs still work');
      assert.ok(await starter.isDisabled());
      await send.click();
      await done.waitFor({ state: 'attached' });
      await warning.waitFor();
      await button('New thread').click();
      await inputIs('');
      assert.ok(await starter.isEnabled());
      await button('See a streamed reply').click();
      await inputIs('Hello Hive');
      assert.ok(await starter.isDisabled());
      await warning.waitFor();
      assert.equal(app.threads().length, 1);
    } else {
      await message.waitFor();
      await page.evaluate(() => Reflect.set(window, 'outOfSpace', true));
      await message.fill('Local scratch text');
      await warning.waitFor();
      await inputIs('Local scratch text');
      assert.equal(await page.evaluate(() => sessionStorage.getItem('hive.composer.v1')), null);
      const fresh = 'Keep the revised draft';
      await page.evaluate(() => Reflect.set(window, 'outOfSpace', false));
      await message.fill(fresh);
      await warning.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => !!sessionStorage.getItem('hive.composer.v1'));
      assert.ok(await page.evaluate((s) => !sessionStorage.getItem('hive.composer.v1')!.includes(s), fresh));

      // The bookmarked conversation no longer exists. Its unsent draft can
      // be recovered without overwriting a different one or sending by mistake.
      const broken = randomUUID();
      await page.evaluate((id) => history.replaceState(null, '', '#' + id), broken);
      await page.reload();
      const move = button('Move unsent draft to new thread');
      await page
        .getByText(/This thread is unavailable/)
        .first()
        .waitFor();
      assert.ok(await starter.isDisabled());
      const orphan = 'Keep this attachment with the original note';
      await message.fill(orphan);
      await message.press('End');
      await page.locator('.composer input[type=file]').setInputFiles({
        name: 'fixture.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Test only'),
      });
      await button('Remove fixture.txt').waitFor();
      await move.waitFor();
      assert.ok(await move.isDisabled());
      assert.ok(await send.isDisabled());
      await button('New thread').click();
      await inputIs(fresh);
      assert.ok(await starter.isDisabled());
      await message.fill('');
      await page.locator('nav .thread-draft').filter({ hasText: 'Unavailable thread' }).click();
      await button('Remove fixture.txt').waitFor();
      await move.click();
      await button('Review complete').waitFor();
      await button('Remove fixture.txt').waitFor();
      assert.ok(await starter.isDisabled());
      assert.ok(await send.isDisabled());
      assert.equal(app.threads().length, 1);
      await button('Review complete').click();
      await send.click();
      await done.waitFor({ state: 'attached' });
      assert.equal(app.threads().length, 2);
      const delivered = app
        .threads()
        .flatMap((t) => t.messages)
        .filter((m) => m.role === 'user' && m.text.includes(orphan));
      assert.equal(delivered.length, 1);
      assert.equal(delivered[0].attachments?.[0]?.name, 'fixture.txt');

      // Removing the only attachment on reload must preserve the reminder,
      // including when the sender had an unavailable chat selected.
      const reattach = page.locator('nav .thread-draft').filter({ hasText: 'Reattach files' });
      for (const orphaned of [false, true]) {
        await button('New thread').click();
        if (orphaned) {
          await page.evaluate((id) => history.replaceState(null, '', '#' + id), broken);
          await page.reload();
          await page
            .getByText(/This thread is unavailable/)
            .first()
            .waitFor();
        }
        await inputIs('');
        await page.waitForFunction(() => !sessionStorage.getItem('hive.composer.v1'));
        await page.locator('.composer input[type=file]').setInputFiles({
          name: 'solo.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('Synthetic attachment'),
        });
        await button('Remove solo.txt').waitFor();
        await page.waitForFunction(() => !!sessionStorage.getItem('hive.composer.v1'));
        await page.reload();
        await reattach.waitFor();
        await button('Review complete').waitFor();
        await inputIs('');
        assert.ok(await send.isDisabled());
        assert.ok(await starter.isDisabled());
        if (orphaned) {
          await button('New thread').click();
          await reattach.click();
          await page
            .getByText(/This thread is unavailable/)
            .first()
            .waitFor();
        }
        await button('Review complete').click();
        await reattach.waitFor({ state: 'hidden' });
        if (orphaned) await button('New thread').click();
        await inputIs('');
        assert.ok(await starter.isEnabled());
      }
      assert.equal(app.threads().length, 2);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Denied browser storage, checkpoint recovery and safe draft moves passed.');
} finally {
  await browser?.close();
  await service?.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}

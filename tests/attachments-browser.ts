import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from '../apps/server/src/server.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  port: 0,
  cwd: process.cwd(),
  db: ':memory:',
  limit: 2,
  available: ['demo'],
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (e) => {
  await app.close();
  throw e;
});
try {
  const page = await browser.newPage({
    viewport: { width: 1180, height: 770 },
    reducedMotion: 'no-preference',
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const tray = page.locator('.attachment-tray');
  const picker = page.locator('.composer input[type=file]');
  async function paste() {
    await message.evaluate(async (el) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffcc48';
      ctx.fillRect(0, 0, 300, 150);
      ctx.fillStyle = '#342814';
      ctx.font = '48px sans-serif';
      ctx.fillText('Demo', 70, 90);
      const image = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([image], 'screen.png', { type: 'image/png' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
  }
  async function midpoint(open: boolean, trigger: () => Promise<void>) {
    // The tray can finish its 200 ms transition before Playwright gets back
    // from paste or click. Observe the React commit in the page itself.
    const probe = await tray.evaluateHandle((el, open) => {
      const sample = { start: el.getBoundingClientRect().height, height: -1, end: -1 };
      const observer = new MutationObserver(() => {
        if (el.getAttribute('data-open') !== String(open)) return;
        const anim = el
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows');
        if (!anim) return;
        observer.disconnect();
        anim.pause();
        anim.currentTime = Number(anim.effect!.getTiming().duration) / 2;
        sample.height = el.getBoundingClientRect().height;
        anim.finish();
        sample.end = el.getBoundingClientRect().height;
      });
      observer.observe(el, { attributes: true, attributeFilter: ['data-open'] });
      return sample;
    }, open);
    try {
      await trigger();
      await page.waitForFunction((sample) => sample.end >= 0, probe, { timeout: 5000 });
      const { start, height, end } = await probe.jsonValue();
      assert.ok(height > 0 && height < 66, 'Expected intermediate tray height, got ' + height);
      assert.ok(open ? start < height && height < end : start > height && height > end);
    } finally {
      await probe.dispose();
    }
  }
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  await message.focus();
  await midpoint(true, paste);
  assert.equal(await message.textContent(), 'Image 1 ');
  assert.equal(
    await message.locator('.inline-image').evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(255, 255, 255)',
  );
  await midpoint(false, () => button('Remove Image 1').click());
  assert.equal(await message.inputValue(), '');
  await paste();
  await message.pressSequentially('Look here then compare.');
  await message.evaluate((el) => window.getSelection()?.collapse(el.lastChild!, 11));
  await paste();
  assert.equal(await message.textContent(), 'Image 1 Look here Image 2 then compare.');
  await message.press('End');
  await message.press('Shift+Enter');
  await message.pressSequentially('With');
  const note = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.alloc(180000, 65) };
  await picker.setInputFiles(note);
  assert.equal(await message.textContent(), 'Image 1 Look here Image 2 then compare.\nWith notes.txt ');
  await button('View Image 2 screen.png').click();
  await page.getByRole('dialog', { name: 'Attachment' }).waitFor();
  await button('Close attachment').click();
  await page.getByRole('dialog', { name: 'Attachment' }).waitFor({ state: 'hidden' });
  await page.screenshot({ path: join(tmpdir(), 'hive-attachments.png') });
  await button('Send').click();
  await page.locator('.user .attachment-preview').first().waitFor({ timeout: 45000 });
  const state = await page.evaluate(async () => (await (await fetch('/api/state')).json()) as Snapshot);
  const sent = state.threads[0].messages.find((m) => m.role === 'user')!;
  assert.equal(sent.text, '[Image 1] Look here [Image 2] then compare.\nWith [File 3]');
  const refs = sent.attachments!;
  assert.deepEqual(
    refs.map((f) => f.marker),
    ['[Image 1]', '[Image 2]', '[File 3]'],
  );
  assert.ok(!JSON.stringify(state).includes(note.buffer.toString('base64').slice(0, 200)));
  assert.equal(
    await page.locator('.user .attached-text').textContent(),
    ' Look here  then compare.\nWith notes.txt',
  );
  assert.equal(await page.locator('.user .attachment-preview img').count(), 2);
  const sizes = await page
    .locator('.user .attachment-preview img, .user .attachment-label')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
  assert.deepEqual(sizes, [30, 30, 30]);
  await page.screenshot({ path: join(tmpdir(), 'hive-attachments-chat.png') });
  await button('View screen.png').first().click();
  const full = page.locator('dialog .attachment-full img');
  await full.waitFor();
  assert.ok((await full.boundingBox())!.height > 30);
  await button('Close attachment').click();
  const url = app.origin + '/api/attachments/' + refs[0].id;
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await page.request.get(url)).headers()['content-type'], 'image/png');
  await page.reload();
  await page.waitForFunction(
    () => document.querySelector<HTMLImageElement>('.user .attachment-preview img')?.naturalWidth === 300,
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await picker.setInputFiles(note);
  assert.equal(await tray.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await button('New thread').click();
  assert.equal(await message.inputValue(), '');
  assert.equal(await tray.locator('.attachment-chip').count(), 0);
  await page.locator('nav .thread-link:not(.thread-draft)').first().click();
  assert.equal(await message.textContent(), 'notes.txt ');
  await message.press('End');
  await message.press('Backspace');
  await message.press('Backspace');
  assert.equal(await message.inputValue(), '');
  await page.setViewportSize({ width: 390, height: 844 });
  await picker.setInputFiles([note, note]);
  const hardware = await page.locator('.tools button.task-hardware').boundingBox();
  const previews = await tray.boundingBox();
  assert.ok(hardware && previews && hardware.x >= previews.x + previews.width);
  await page.screenshot({ path: join(tmpdir(), 'hive-attachments-phone.png') });
  await button('Remove notes.txt').last().click();
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await button('Send').click();
  await page.locator('.user .attachment-label, .queued-text .attachment-label').nth(1).waitFor();
  assert.deepEqual(errors, []);
  console.log('Attachment composer, placement, motion, local storage and history passed.');
} finally {
  await browser.close();
  await app.close();
}

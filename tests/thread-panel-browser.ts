import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';

async function exercise(page: Page, origin: string, secret: string) {
  page.setDefaultTimeout(6000);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.addInitScript(() => Object.assign(window, { hiveDesktop: { customTitle: true } }));
  await page.goto(origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  const draft = page.getByLabel('Message', { exact: true });
  await draft.fill('Check the layout. '.repeat(120));
  await button('Send').click();
  const toggle = button('Thread details');
  await toggle.waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Thread mode', exact: true }).count(), 0);
  const panel = page.locator('#thread-panel');
  async function transition(open: boolean) {
    const frames = await toggle.evaluate(async (el) => {
      const p = document.querySelector('#thread-panel')!;
      const chat = document.querySelector('.conversation')!;
      const samples = [];
      (el as HTMLElement).click();
      const start = performance.now();
      do {
        await new Promise(requestAnimationFrame);
        samples.push([Number(getComputedStyle(p).opacity), chat.clientWidth]);
      } while (performance.now() - start < 350);
      return samples;
    });
    assert.ok(frames.some(([a]) => a > 0 && a < 1));
    assert.equal(new Set(frames.map((f) => f[1])).size, 1);
    assert.equal(await panel.isVisible(), open);
  }
  await transition(true);
  await transition(false);
  await toggle.click();
  await toggle.click();
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('#thread-panel')!).display === 'none',
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('Control+Shift+B');
  await panel.waitFor();
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  const bounds = (await panel.boundingBox())!;
  const caption = (await page.locator('#window-caption').boundingBox())!;
  const close = (await button('Close thread details').boundingBox())!;
  assert.ok(bounds.y >= caption.y + caption.height + 8);
  assert.ok(close.x + close.width < caption.x);
  assert.ok(bounds.width <= 310 && bounds.height < 340);
  assert.equal(await panel.locator('input, iframe').count(), 0);
  const recap = button('Summarize thread');
  const request = page.waitForRequest((r) => r.url().endsWith('/api/command') && r.method() === 'POST');
  await recap.click();
  const command = (await request).postDataJSON().command;
  assert.equal(command.kind, 'send');
  assert.match(command.prompt, /newer open or merged PRs/);
  await panel.getByText('Latest recap').waitFor();
  const stages = page.getByRole('navigation', { name: 'Chat stages' });
  const first = stages.getByRole('button', { name: /^Turn 1/ });
  const second = stages.getByRole('button', { name: /^Turn 2/ });
  await second.waitFor();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const scrollFrames = await first.evaluate(async (el) => {
    const log = document.querySelector('.log')!;
    const start = log.scrollTop;
    (el as HTMLElement).click();
    const frames = [];
    for (let i = 0; i < 18; i++) {
      await new Promise(requestAnimationFrame);
      frames.push(log.scrollTop);
    }
    return frames.some((y) => y > 40 && y < start);
  });
  assert.ok(scrollFrames);
  await page.waitForFunction(() => document.querySelector('.log')!.scrollTop < 40);
  await page.waitForFunction(() =>
    document.querySelector('[aria-current=step]')?.getAttribute('aria-label')?.startsWith('Turn 1'),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await second.click();
  await page.waitForFunction(() => document.querySelector('.log')!.scrollTop > 40);
  await button('Close thread details').click();
  await button('Open thread recap').click();
  await panel.getByText('Latest recap').waitFor();
  const browserButton = button('Browser panel');
  const site = page.locator('#website-panel');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const expanding of [true, false]) {
    const widths = await browserButton.evaluate(async (el) => {
      const chat = document.querySelector('.conversation')!;
      const widths = [chat.clientWidth];
      (el as HTMLElement).click();
      const start = performance.now();
      while (performance.now() - start < 320) {
        await new Promise(requestAnimationFrame);
        widths.push(chat.clientWidth);
      }
      return widths;
    });
    assert.ok(new Set(widths).size > 2);
    assert.equal(widths[0] > widths.at(-1)!, expanding);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await browserButton.click();
  await site.waitFor();
  assert.equal(await site.evaluate((el) => el.getAnimations().length), 0);
  const handle = page.getByRole('separator', { name: 'Resize website preview' });
  const siteBounds = (await site.boundingBox())!;
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(siteBounds.x - 80, siteBounds.y + 100);
  await page.mouse.up();
  assert.ok((await site.boundingBox())!.width > siteBounds.width + 70);
  await handle.press('Home');
  assert.equal((await site.boundingBox())!.width, 324);
  await handle.press('ArrowLeft');
  assert.equal((await site.boundingBox())!.width, 334);
  await handle.press('Escape');
  await site.waitFor({ state: 'hidden' });
  await browserButton.click();
  assert.equal((await site.boundingBox())!.width, 334);

  const input = site.getByLabel('Local website');
  await input.fill('https://example.invalid');
  await input.press('Enter');
  await site.getByText(/Use an HTTP/).waitFor();
  assert.equal(await site.locator('iframe').count(), 0);
  await page.route('http://localhost:3210/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>Project preview</p>' }),
  );
  await input.fill('localhost:3210/home?private=ignored');
  await input.press('Enter');
  await page.frameLocator('#website-panel iframe').getByText('Project preview').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await site.evaluate((el) => el.getBoundingClientRect().left >= 0 && el.scrollWidth <= el.clientWidth),
  );
  await page.setViewportSize({ width: 1280, height: 820 });
  await draft.fill('Existing draft');
  await toggle.click();
  assert.ok(await recap.isDisabled());
  assert.ok(await site.isVisible());
  await button('Close thread details').click();
  await button('Annotate').click();
  await button('Place annotation pin').click();
  await page.getByLabel('Annotation', { exact: true }).fill('Move the heading');
  await button('Add to draft').click();
  assert.match(await draft.inputValue(), /^Existing draft.*localhost:3210\/home .*Move the heading$/s);
  assert.ok(!(await draft.inputValue()).includes('private'));
}
async function run() {
  await using project = await mkdtempDisposable(join(tmpdir(), 'hive-notices-'));
  const secret = randomUUID();
  const app = await serve({
    cwd: project.path,
    db: ':memory:',
    secret,
    port: 0,
    limit: 1,
    available: ['demo'],
    discover: async () => basicInventory(),
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
  });
  try {
    const browser = await chromium.launch({ args: ['--disable-gpu', '--no-proxy-server'] });
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 820 },
        reducedMotion: 'no-preference',
        serviceWorkers: 'block',
      });
      await exercise(page, app.origin, secret);
    } finally {
      await browser.close();
    }
  } finally {
    await app.close();
  }
}

await run();

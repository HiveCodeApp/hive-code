import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const url = 'https://example.org/guide?platform=win&version=2#install';
const reply = [
  'Start with the [**setup guide**][guide] or visit https://example.org/help.',
  '| Platform | Version | Status | Notes |\n| --- | ---: | --- | --- |\n| Windows | 2 | Ready | [Install][guide] |',
  '- [x] ~~Download~~\n- [ ] Install',
  'Keep `https://example.org/code` literal. [Local path](file:///sample)',
  '![Project sample](./preview%20chart.png)',
  '![Remote sample](https://example.org/pixel)',
  '[guide]: ' + url,
].join('\n\n');

const browser = await chromium.launch({ args: ['--disable-gpu'] });
const cwd = mkdtempSync(join(tmpdir(), 'hive-chat-links-'));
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
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 } });
    page.setDefaultTimeout(9000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const context = page.context();
    await context.addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    const png = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 720;
        canvas.height = 300;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#212734';
        ctx.fillRect(0, 0, 720, 300);
        ctx.fillStyle = '#ffc741';
        for (const [index, height] of [60, 110, 85, 185, 140, 210].entries())
          ctx.fillRect(50 + index * 105, 265 - height, 89, height);
        return canvas.toDataURL().split(',')[1];
      }),
      'base64',
    );
    writeFileSync(join(cwd, 'preview chart.png'), png);
    const requests: string[] = [];
    await context.route('https://example.org/**', (route) => {
      requests.push(route.request().url());
      if (route.request().url().endsWith('/pixel')) {
        assert.equal(route.request().headers().referer, undefined);
        return route.fulfill({ contentType: 'image/png', body: png });
      }
      return route.fulfill({ contentType: 'text/html', body: 'Local test page' });
    });
    await page.route('**/api/state', async (route) => {
      const state = await (await route.fetch()).json();
      for (const thread of state.threads) {
        for (const message of thread.messages) {
          if (message.role === 'assistant') message.text = reply;
        }
      }
      await route.fulfill({ json: state });
    });
    await page.goto(app.origin);
    await page.getByRole('button', { name: 'Try the local demo' }).click();
    await page.getByLabel('Message', { exact: true }).fill('How do I install the update?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.locator('nav .chosen [aria-label="Done"]').waitFor();
    const chat = page.locator('article.assistant');
    const guide = chat.getByRole('link', { name: 'setup guide' });
    const fade = await page.evaluateHandle(() => {
      const frames: number[] = [];
      document.addEventListener('transitionrun', (event) => {
        const tip = event.target;
        if (
          !(tip instanceof HTMLElement) ||
          !tip.matches('.hive-tip[popover]') ||
          event.propertyName !== 'opacity'
        )
          return;
        for (const animation of tip.getAnimations()) {
          if (animation instanceof CSSTransition && animation.transitionProperty === 'opacity') {
            animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
            frames.push(Number(getComputedStyle(tip).opacity));
          }
        }
      });
      return frames;
    });
    const local = chat.getByRole('button', { name: 'Enlarge Project sample' });
    await local.waitFor();
    const src = await local.locator('img').evaluate((img: HTMLImageElement) => img.src);
    assert.equal((await fetch(src)).status, 401);
    await local.click();
    const dialog = page.getByRole('dialog', { name: 'Image preview' });
    await dialog.getByRole('img', { name: 'Project sample' }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    // Let the transcript finish scrolling before hover starts the tooltip timer.
    await guide.scrollIntoViewIfNeeded();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await guide.hover();
    const tip = page.getByRole('tooltip', { name: url });
    await tip.waitFor();
    await tip.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    assert.ok((await fade.jsonValue()).some((opacity) => opacity > 0 && opacity < 1));
    assert.equal(await chat.getByRole('link').count(), 3);
    assert.deepEqual(requests, []);
    const original = page.url();
    const opened = page.waitForEvent('popup');
    await guide.locator('strong').click();
    const tab = await opened;
    await tab.waitForLoadState();
    assert.equal(tab.url(), url);
    assert.equal(await tab.evaluate(() => window.opener === null && !document.referrer), true);
    await tab.close();
    assert.equal(page.url(), original);
    assert.equal(requests.length, 1);

    const load = chat.getByRole('button', { name: /Load image from example.org/ });
    const heights = await load.evaluateHandle((button) => {
      const samples: number[] = [];
      button.addEventListener('transitionrun', (event) => {
        if (!(event instanceof TransitionEvent) || event.propertyName !== 'grid-template-rows') return;
        for (const anim of button.getAnimations({ subtree: true })) {
          if (anim instanceof CSSTransition && anim.transitionProperty === event.propertyName) {
            anim.currentTime = Number(anim.effect!.getTiming().duration) / 2;
            samples.push(button.getBoundingClientRect().height);
          }
        }
      });
      return samples;
    });
    await load.click();
    const remote = chat.getByRole('button', { name: 'Enlarge Remote sample' });
    await remote.waitFor();
    assert.equal(requests.at(-1), 'https://example.org/pixel');
    await remote.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    const expanded = (await remote.boundingBox())!.height;
    assert.ok((await heights.jsonValue()).some((h) => h > 50 && h < expanded));

    // Run the built desktop preload with the Electron boundary replaced by a recorder.
    const preload = readFileSync('apps/desktop/dist/preload.cjs', 'utf8');
    await page.addInitScript({
      content: `(() => {
      window.sent = [];
      const process = {platform:'win32', arch:'x64'};
      const require = () => ({
        webFrame: {getZoomFactor: () => 1},
        ipcRenderer: {sendSync: () => undefined, send: (...args) => window.sent.push(args), on: (name, handler) => {
          if (name === 'hive:terminal-layout') window.layout = handler;
        }},
        contextBridge: {exposeInMainWorld: (name, bridge) => {window[name] = {closeBrowser: bridge.closeBrowser}}}
      });
      ${preload}
    })()`,
    });
    await page.reload();
    await load.waitFor();
    await local.waitFor();
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty('--terminal-side', '480px');
      root.style.setProperty('--terminal-height', '250px');
      document.addEventListener('transitionrun', (event) => {
        const el = event.target;
        if (!(el instanceof HTMLElement) || el.id !== 'link-menu' || event.propertyName !== 'opacity') return;
        for (const animation of el.getAnimations()) animation.currentTime = 70;
        el.dataset.mid = getComputedStyle(el).opacity;
      });
    });
    await guide.locator('strong').click();
    const menu = page.locator('#link-menu:popover-open');
    await menu.waitFor();
    await page.waitForFunction(() => {
      const opacity = Number(document.getElementById('link-menu')?.dataset.mid);
      return opacity > 0 && opacity < 1;
    });
    const bounds = (await menu.boundingBox())!;
    assert.ok(bounds.x + bounds.width <= 700 && bounds.y + bounds.height <= 550);
    assert.equal(await menu.locator('strong').textContent(), 'example.org');
    assert.deepEqual(await page.evaluate('window.sent'), []);
    await menu.getByRole('button', { name: /Open in Hive/ }).click();
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('--terminal-side');
      document.documentElement.style.removeProperty('--terminal-height');
    });
    await guide.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await guide.click({ modifiers: ['Control'] });
    await guide.click({ modifiers: ['Control', 'Shift'] });
    await guide.press('Enter');
    await menu.waitFor();
    await menu.locator('button').first().dispatchEvent('click');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await chat.getByRole('link', { name: 'https://example.org/help' }).click({ button: 'middle' });
    await page.evaluate(() =>
      window.addEventListener('click', (event) => event.preventDefault(), { once: true }),
    );
    await guide.dispatchEvent('click', { button: 0, cancelable: true, bubbles: true });
    assert.deepEqual(await page.evaluate('window.sent'), [
      ['hive:chat-link', url, 'hive'],
      ['hive:chat-link', url, 'external'],
      ['hive:chat-link', url, 'hive'],
      ['hive:chat-link', url, 'external'],
      ['hive:chat-link', 'https://example.org/help', 'external'],
    ]);
    assert.equal(context.pages().length, 1);
    assert.equal(page.url(), original);
    const browserButton = page.getByRole('button', { name: 'Browser panel' });
    await browserButton.click();
    const address = page.getByLabel('Website address', { exact: true });
    await address.fill('example.org/docs');
    await address.dispatchEvent('keydown', { key: 'Enter' });
    assert.equal(await page.evaluate('window.sent.length'), 5);
    await address.press('Enter');
    assert.deepEqual(await page.evaluate('window.sent.at(-1)'), [
      'hive:chat-link',
      'https://example.org/docs',
      'hive',
    ]);
    await page.evaluate('window.layout(null, {height:0, side:360, visible:false, busy:false})');
    await page.locator('#website-panel[inert]').waitFor({ state: 'attached' });
    await browserButton.click();
    assert.deepEqual(await page.evaluate('window.sent.at(-1)'), ['hive:close-browser']);
    await page.evaluate('window.layout(null, {height:0, side:0, visible:false, busy:false})');
    await page.locator('#website-panel').waitFor({ state: 'hidden' });
    await page.locator('.log').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.screenshot({ path: join(tmpdir(), 'hive-chat-links.png'), animations: 'disabled' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Switch to light mode' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await chat.getByRole('table').scrollIntoViewIfNeeded();
    assert.ok(await chat.locator('.chat-table').evaluate((el) => el.scrollWidth > el.clientWidth));
    assert.ok(await page.locator('.log').evaluate((el) => el.scrollWidth === el.clientWidth));
    await page.screenshot({ path: join(tmpdir(), 'hive-chat-links-mobile.png') });
    await guide.scrollIntoViewIfNeeded();
    await guide.hover();
    await tip.waitFor();
    assert.equal(await tip.evaluate((el) => el.getAnimations().length), 0);
    await guide.click();
    await menu.waitFor();
    assert.equal(await menu.evaluate((el) => el.getAnimations().length), 0);
    await page.keyboard.press('Escape');
    await context.route('https://example.org/pixel', (route) => route.fulfill({ status: 404 }));
    await load.click();
    await chat.getByRole('button', { name: /Retry image/ }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Chat links passed in browser and desktop preload, including keyboard and middle click.');
  } finally {
    await app.close();
  }
} finally {
  await browser.close();
  rmSync(cwd, { recursive: true, force: true });
}

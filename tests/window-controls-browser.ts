import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtempDisposable, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { captionHeight, captionWidth, type CaptionState } from '../apps/desktop/src/caption.ts';
import { serve } from '../apps/server/src/server.ts';

const secret = randomUUID();
await using project = await mkdtempDisposable(join(tmpdir(), 'hive-caption-'));
const shots = join(tmpdir(), 'hive-window-controls');
await mkdir(shots, { recursive: true });
const app = await serve({
  cwd: project.path,
  db: ':memory:',
  available: ['demo'],
  limit: 1,
  port: 0,
  secret,
});
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  // Two sibling frames stand in for Electron's independently composited views.
  // Exercise the actual built preload with only its Electron IPC port replaced.
  const page = await browser.newPage({ viewport: { width: 1080, height: 720 }, deviceScaleFactor: 1.25 });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const desktop = resolve('apps/desktop/dist');
  await page.route(app.origin + '/shell', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>iframe{border:0;position:fixed;inset:0;width:100%;height:100%}
      #controls{left:auto;width:${captionWidth}px;height:${captionHeight}px}</style>
      <iframe id="app" src="/"></iframe><iframe id="controls" src="/caption.html"></iframe>`,
    }),
  );
  await page.route(app.origin + '/', (route) => route.fulfill({ path: join(desktop, 'web/index.html') }));
  for (const file of ['caption.html', 'caption.css'])
    await page.route(app.origin + '/' + file, (route) => route.fulfill({ path: join(desktop, file) }));
  await page.addInitScript(`
    if (location.pathname === '/') window.hiveDesktop = {customTitle:true,terminal(){}};
    if (location.pathname === '/caption.html') {
      window.actions = [];
      const require = () => ({ ipcRenderer: {
        on(channel, listener) { window.receive = state => listener(null, state); },
        send(channel, action) { window.actions.push([channel, action]); }
      }});
      ${await readFile(join(desktop, 'caption-preload.cjs'), 'utf8')}
    }
  `);
  await page.goto(app.origin + '/shell');
  const owner = page.frameLocator('#app');
  const controls = page.frameLocator('#controls');
  const button = (name: string) => owner.getByRole('button', { name, exact: true });
  const state: CaptionState = { dark: true, maximized: false, focused: true };
  const update = (next: Partial<CaptionState>) =>
    page
      .frames()
      .find((frame) => frame.url().endsWith('/caption.html'))!
      .evaluate(`receive(${JSON.stringify(Object.assign(state, next))})`);
  const shot = async (name: string) => {
    await page.screenshot({
      path: join(shots, name + '.png'),
      clip: { x: 568, y: 0, width: 512, height: 208 },
    });
  };
  await update({});
  await owner.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  const maximize = controls.locator('#maximize');
  const close = controls.locator('#close');
  const tip = owner.locator('.hive-tip[popover]:popover-open');
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') {
      await button('Switch to light mode').click();
      await update({ dark: false });
    }
    await page.mouse.move(100, 200);
    await owner.locator('header').waitFor();
    await page.waitForTimeout(350);
    const caption = (await owner.locator('#window-caption').boundingBox())!;
    assert.deepEqual(caption, await page.locator('#controls').boundingBox());
    const toggle = (await owner.locator('.theme-switch').boundingBox())!;
    assert.ok(toggle.x + toggle.width <= caption.x);
    await shot(theme);
    await maximize.hover();
    await page.waitForTimeout(180);
    await shot(theme + '-hover');
    await maximize.click();
    // Start and pause the transition in one frame. A second trip through
    // Playwright can outlast the entire fade on a busy machine.
    const mid = await maximize.evaluate(
      (button, next) => {
        const back = button.querySelector('.back')!;
        const before = Number(getComputedStyle(back).opacity);
        Reflect.get(window, 'receive')(next);
        for (const animation of button.getAnimations({ subtree: true })) {
          animation.pause();
          animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        }
        return { before, during: Number(getComputedStyle(back).opacity) };
      },
      Object.assign(state, { maximized: true }),
    );
    assert.equal(mid.before, 0);
    assert.ok(mid.during > 0 && mid.during < 1);
    await shot(theme + '-transition');
    const after = await maximize.evaluate(async (button) => {
      const animations = button.getAnimations({ subtree: true });
      for (const animation of animations) animation.play();
      await Promise.all(animations.map((a) => a.finished));
      return Number(getComputedStyle(button.querySelector('.back')!).opacity);
    });
    assert.equal(after, 1);
    await controls.getByLabel('Restore').waitFor();
    await close.hover();
    await page.waitForTimeout(180);
    await shot(theme + '-close');
    await page.mouse.down();
    await page.waitForTimeout(180);
    await shot(theme + '-pressed');
    await page.mouse.up();
    await button('Open Agent Arcade').click();
    await owner.locator('dialog.rush-dialog').waitFor();
    if (!(await owner.locator('.rush-large').count())) await button('Expand game').click();
    await owner.locator('.rush-large').waitFor();
    await page.waitForTimeout(380);
    const anchor = button('Close game');
    await anchor.hover();
    await tip.waitFor();
    await page.waitForTimeout(320);
    const box = (await anchor.boundingBox())!;
    const hint = (await tip.boundingBox())!;
    assert.ok(hint.y >= box.y + box.height && hint.y >= caption.height + 8);
    const dialog = (await owner.locator('.rush-large').boundingBox())!;
    assert.ok(hint.x + hint.width <= dialog.x + dialog.width);
    assert.equal(await tip.evaluate((el) => getComputedStyle(el).colorScheme), 'dark');
    await shot(theme + '-arcade');
    await close.hover();
    await page.waitForTimeout(220);
    await shot(theme + '-arcade-close');
    await close.click();
    await owner.locator('dialog:modal').waitFor();
    await update({ focused: false });
    await page.mouse.move(250, 190);
    await page.waitForTimeout(180);
    await shot(theme + '-inactive');
    await anchor.click();
    await owner.locator('dialog:modal').waitFor({ state: 'detached' });
    await update({ maximized: false, focused: true });
  }
  await page.waitForTimeout(200);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await update({ maximized: true });
  await maximize.hover();
  assert.deepEqual(
    await maximize.evaluate((b) => b.getAnimations({ subtree: true }).map((a) => a.playState)),
    [],
  );
  // At the same height as the arcade controls but clear of the caption,
  // keep the usual above-anchor placement. Long hints must account for their width.
  const probe = owner.locator('#tip-probe');
  await owner.locator('body').evaluate((body) => {
    const target = document.createElement('button');
    target.id = 'tip-probe';
    target.dataset.tip = 'Short';
    target.style.cssText = 'position:fixed;right:180px;top:68px;width:30px;height:30px;z-index:10';
    body.append(target);
  });
  await probe.hover();
  await tip.waitFor();
  const above = (await tip.boundingBox())!;
  assert.ok(above.y + above.height < 68);
  await page.mouse.move(200, 300);
  await probe.evaluate((el) => el.setAttribute('data-tip', 'This wider hint reaches the window controls'));
  await probe.hover();
  await tip.waitFor();
  assert.ok((await tip.boundingBox())!.y > 98);
  await page.mouse.click(1079, 1);
  assert.deepEqual(await close.evaluate(() => Reflect.get(window, 'actions')), [
    ...Array(2)
      .fill([
        ['caption:action', 'maximize'],
        ['caption:action', 'close'],
        ['caption:action', 'close'],
      ])
      .flat(),
    ['caption:action', 'close'],
  ]);
  assert.deepEqual(errors, []);
  console.log('Caption, modal tooltips, corner clicks, motion and themes passed');
} finally {
  await browser.close();
  await app.close();
}

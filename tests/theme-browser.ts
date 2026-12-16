import assert from 'node:assert/strict';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Locator } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { chooseOption } from './dropdown.ts';

await using project = await mkdtempDisposable(join(tmpdir(), 'hive-theme-'));
const app = await serve({
  cwd: project.path,
  db: ':memory:',
  port: 0,
  limit: 1,
  available: ['demo'],
  sampleHost: () => syntheticSample({ cpuPercent: 10 }),
  simulation: async ({ emit }) => {
    const lines = Array.from({ length: 60 }, (_, i) => 'Paragraph ' + i + ' in the reading test.');
    emit({ type: 'text', text: ['# Summary', ...lines, 'Run `example` again.'].join('\n\n') });
  },
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 820 } });
  page.setDefaultTimeout(9500);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const style = (locator: Locator) =>
    locator.evaluate((el) => {
      const { fontFamily, fontSize } = getComputedStyle(el);
      return { fontFamily, fontSize };
    });
  const font = page.getByRole('combobox', { name: 'Chat font' });
  const smaller = button('Decrease chat font size');
  const larger = button('Increase chat font size');
  const reset = button('Reset chat font and size');
  const message = page.locator('.composer textarea');
  const reading = page.locator('article.assistant p').nth(30);
  const top = () => reading.evaluate((el) => el.getBoundingClientRect().top);
  await page.goto(app.origin);
  await button('Try the local demo').click();
  await message.fill('Show the results');
  await button('Send').click();
  await reading.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const original = await style(reading);
  assert.equal(original.fontSize, '14px');
  assert.match(original.fontFamily, /Inter Variable/);
  assert.deepEqual(await style(message), original);
  const author = await style(page.locator('article.user .by'));
  await message.fill('Keep this draft');
  await reading.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await button('Scroll to end').waitFor();
  const before = await top();
  await button('Settings').click();
  await button('Theme').click();
  await font.waitFor();
  assert.ok(await reset.isDisabled());

  // Inspect the actual intermediate frames, even if the runner misses them between clicks.
  const frames = await page.locator('.chat-preview').evaluateHandle((preview) => {
    const sample = { size: 0, fade: [] as number[] };
    preview.addEventListener('transitionrun', (event) => {
      const el = event.target;
      if (!(el instanceof HTMLElement) || !el.matches('.chat-sample')) return;
      for (const animation of el.getAnimations()) {
        if (!(animation instanceof CSSTransition) || animation.transitionProperty !== 'font-size') continue;
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        sample.size = parseFloat(getComputedStyle(el).fontSize);
      }
    });
    preview.addEventListener('animationstart', () => {
      if (preview.childElementCount !== 2) return;
      sample.fade = Array.from(preview.children, (el) => {
        for (const animation of el.getAnimations())
          animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        return Number(getComputedStyle(el).opacity);
      });
    });
    return sample;
  });
  await larger.click();
  await page.waitForFunction((sample) => sample.size > 14 && sample.size < 15, frames);
  await chooseOption(font, 'serif');
  await page.waitForFunction((sample) => sample.fade.length === 2, frames);
  assert.ok((await frames.jsonValue()).fade.every((v) => v > 0 && v < 1));
  await page.locator('.chat-sample[aria-hidden]').waitFor({ state: 'detached' });
  const changed = await style(reading);
  assert.equal(changed.fontSize, '15px');
  assert.match(changed.fontFamily, /Georgia/);
  for (const target of [message, page.locator('article.user p'), page.locator('.chat-sample')])
    assert.deepEqual(await style(target), changed);
  assert.deepEqual(await style(page.locator('article.user .by')), author);
  assert.match((await style(page.locator('article.assistant code'))).fontFamily, /JetBrains Mono/);
  assert.equal((await style(page.locator('article.assistant h1'))).fontSize, '30px');
  await button('Light').click();
  await button('Close settings').click();
  await page.locator('dialog').waitFor({ state: 'detached' });
  assert.ok(Math.abs((await top()) - before) < 2);
  assert.equal(await message.inputValue(), 'Keep this draft');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  assert.deepEqual(await style(reading), changed);
  await button('Settings').click();
  await page.getByLabel('Search settings').fill('chat font size');
  await font.press('Home');
  await font.press('ArrowDown');
  await font.press('Enter');
  assert.match((await style(message)).fontFamily, /^system-ui/);
  assert.ok(await font.evaluate((el) => el === document.activeElement));
  await chooseOption(font, 'mono');
  assert.equal(await page.locator('.chat-sample').count(), 1);
  await smaller.click({ clickCount: 3 });
  assert.ok(await smaller.isDisabled());
  assert.equal((await style(message)).fontSize, '12px');
  await larger.click({ clickCount: 12 });
  assert.ok(await larger.isDisabled());
  assert.equal((await style(message)).fontSize, '24px');
  assert.match((await style(message)).fontFamily, /JetBrains Mono/);
  assert.equal(
    await page.locator('.chat-preview').evaluate((el) => el.getAnimations({ subtree: true }).length),
    0,
  );
  await page.setViewportSize({ width: 320, height: 650 });
  await chooseOption(page.getByLabel('Settings category'), 'Theme');
  assert.ok(await page.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await reset.click();
  assert.deepEqual(await style(message), original);
  await page.getByRole('button', { name: 'Light', pressed: true }).waitFor();
  await page.reload();
  assert.deepEqual(await style(reading), original);
  await page.evaluate(() => localStorage.setItem('hive.chatText', '{"font":"unknown","size":-9}'));
  await page.reload();
  assert.deepEqual(await style(reading), original);
  await page.evaluate(() => localStorage.setItem('hive.chatText', '{broken'));
  await page.reload();
  assert.deepEqual(await style(reading), original);
  assert.deepEqual(errors, []);
  console.log('Theme passed across chat, draft, scrollback, preview, reduced motion, reload and reset.');
} finally {
  await browser.close();
  await app.close();
}

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-shortcuts-'));
const service = await serve({ cwd, db: ':memory:', port: 0, available: ['demo'], limit: 1 });
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1250, height: 840 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(7000);
  await page.context().addCookies([{ name: 'hive', value: service.createSession(), url: service.origin }]);
  await page.goto(service.origin);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  const press = (key: string) => page.keyboard.press(key);
  const edit = button('Edit New thread shortcut');
  const panel = page.locator('.shortcut-row').filter({ has: edit }).locator('.shortcut-panel');
  const open = async () => {
    await press('Control+,');
    await button('Keyboard shortcuts').click();
    await edit.waitFor();
  };
  const close = async () => {
    await button('Close settings').click();
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
  };
  const motion = async (opening: boolean) => {
    const frame = await panel.evaluate((el) => {
      const transition = el
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows');
      if (!transition) return null;
      const animations = el.getAnimations();
      for (const a of animations) a.currentTime = 90;
      const values = [
        el.clientHeight,
        el.firstElementChild!.scrollHeight,
        Number(getComputedStyle(el).opacity),
      ];
      for (const a of animations) a.finish();
      return values;
    });
    assert.ok(
      frame && frame[0] > 0 && frame[0] < frame[1] && frame[2] > 0 && frame[2] < 1,
      'Intermediate editor frame ' + opening + ' ' + frame,
    );
  };
  await button('Try the local demo').click();
  await input.fill('First demo thread');
  // A dropdown stays in the top layer while its closing animation finishes.
  const closing = await page.evaluateHandle(() => {
    const menu = document.createElement('div');
    menu.popover = 'manual';
    menu.inert = true;
    document.body.append(menu);
    menu.showPopover();
    return menu;
  });
  await press('Enter');
  await page.waitForFunction(() => location.hash.length > 1);
  await closing.evaluate((menu) => menu.remove());
  await press('Control+k');
  await page.waitForSelector('.search input:focus');
  await press('Control+Shift+m');
  await page.waitForSelector('.message-field textarea:focus');
  await open();
  await edit.click();
  await motion(true);
  await press('Control+k');
  await panel.getByText(/Conflicts with/).waitFor();
  assert.ok(await panel.getByRole('button', { name: 'Save' }).isDisabled());
  await press('Escape');
  await motion(false);
  await edit.click();
  await press('Control+j');
  await press('g');
  await press('n');
  if (process.env.HIVE_SHORTCUT_SHOT)
    await page.screenshot({ path: process.env.HIVE_SHORTCUT_SHOT, animations: 'disabled' });
  await panel.getByRole('button', { name: 'Save' }).click();
  await edit.getByText('Ctrl+J → G → N').waitFor();
  await close();
  await page.reload();
  await input.waitFor();
  await input.fill('Keep this draft');
  await press('Control+n');
  assert.ok(new URL(page.url()).hash);
  await press('Control+j');
  await press('g');
  assert.ok(new URL(page.url()).hash);
  await press('n');
  await page.waitForFunction(() => !location.hash);
  assert.equal(await input.inputValue(), '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open();
  await edit.click();
  assert.equal(await panel.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await button('Clear New thread shortcut').click();
  await edit.getByText('Unassigned').waitFor();
  await edit.click();
  await button('Reset New thread shortcut').click();
  await edit.getByText('Ctrl+N').waitFor();
  await button('Edit Send message shortcut').click();
  await press('Control+Enter');
  await press('Tab');
  await press('Enter');
  await button('Edit Send message shortcut').getByText('Ctrl+Enter').waitFor();
  await press('/');
  await page.waitForSelector('.settings-search input:focus');
  await page.getByRole('searchbox').fill('Ctrl+N');
  await edit.waitFor();
  await close();
  await page.locator('nav .thread-row').first().click();
  await page.waitForFunction(() => location.hash.length > 1);
  await page.waitForFunction(
    () => document.querySelector<HTMLTextAreaElement>('.message-field textarea')?.value === 'Keep this draft',
  );
  await press('Control+n');
  await page.waitForFunction(() => !location.hash);
  await input.fill('A second thread');
  await press('Enter');
  assert.equal(await input.inputValue(), 'A second thread\n');
  await press('Control+Enter');
  await page.waitForFunction(() => location.hash.length > 1);
  assert.equal(service.threads().length, 2);
  assert.deepEqual(errors, []);
  console.log(
    'Shortcut recording, conflicts, motion, persistence, search, clear, reset and draft retention passed',
  );
} finally {
  await browser?.close();
  await service.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}

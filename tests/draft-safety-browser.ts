import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-other-owner-'));
const app = await serve({
  cwd,
  db: join(cwd, 'project.sqlite'),
  port: 0,
  limit: 1,
  available: ['demo'],
  simulation: demo(8),
  sampleHost: () => syntheticSample(),
  sampleGpu: async () => [],
  discover: async () => {
    throw Error('Offline fixture');
  },
});
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}
let browser: Browser | undefined;
const release = gate();
try {
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1220, height: 780 }, reducedMotion: 'reduce' });
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(error.message));
  page.setDefaultTimeout(15000);
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const review = button('Review complete');
  const send = button('Send');
  const notice = page.locator('.chat-alerts .chat-notice-slot').filter({ hasText: 'Review complete' });
  const newMode = async () => {
    const response = await page.request.get(app.origin + '/api/state');
    const current = (await response.json()).permission;
    const other = await page.request.post(app.origin + '/api/permission', {
      headers: { origin: app.origin, 'content-type': 'application/json' },
      data: JSON.stringify(current === 'auto' ? 'ask' : 'auto'),
    });
    assert.equal(other.status(), 200);
  };
  const capture = async () => {
    return page.evaluateHandle(() => {
      const samples: { closing: boolean; start: boolean; h: number; opacity: number }[] = [];
      for (const type of ['transitionrun', 'transitionend'] as const)
        document.addEventListener(type, (event) => {
          const node = event.target;
          if (
            !(node instanceof HTMLElement) ||
            event.propertyName !== 'height' ||
            !node.matches('.chat-notice-slot') ||
            !node.textContent?.includes('Review complete')
          )
            return;
          if (type === 'transitionrun')
            for (const effect of node.getAnimations()) {
              if (effect instanceof CSSTransition)
                effect.currentTime = Number(effect.effect!.getTiming().duration) / 2;
            }
          samples.push({
            closing: node.hidden,
            start: type === 'transitionrun',
            h: node.getBoundingClientRect().height,
            opacity: Number(getComputedStyle(node).opacity),
          });
        });
      return samples;
    });
  };
  // Exercise the same narrow bridge signal as a desktop owner. No draft or
  // credential text can cross this bridge.
  await page.addInitScript(`window.flags=[];
    window.hiveDesktop={draftsChanged:(...args)=>window.flags.push(args)}`);
  const flags = () => page.evaluate('window.flags') as Promise<unknown[][]>;
  await page.goto(app.origin);
  await button('Try the local demo').click();
  assert.deepEqual(await flags(), [[false]]);
  await message.fill('Keep the original draft');
  await page.waitForFunction(() => !!sessionStorage.getItem('hive.composer.v1'));
  assert.deepEqual(await flags(), [[false], [true]]);
  for (const [width, reduce] of [
    [1220, false],
    [390, false],
    [390, true],
  ] as const) {
    await page.setViewportSize({ width, height: 780 });
    await page.emulateMedia({ reducedMotion: reduce ? 'reduce' : 'no-preference' });
    const frames = await capture();
    const composer = page.locator('.composer');
    const before = await composer.boundingBox();
    await newMode();
    await review.waitFor();
    if (!reduce) await page.waitForFunction((s) => s.length >= 2, frames);
    assert.ok(await send.isDisabled());
    assert.equal(await notice.locator('.notice-ring').count(), 0, 'A required review must stay available');
    assert.ok(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert.deepEqual(await composer.boundingBox(), before);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await message.press('Enter');
    assert.equal(app.threads().length, 0);
    assert.equal(await message.inputValue(), 'Keep the original draft');
    await notice.screenshot({ path: join(tmpdir(), 'hive-draft-review-' + width + '.png') });
    await review.click();
    if (!reduce) await page.waitForFunction((s) => s.length >= 4, frames);
    await notice.waitFor({ state: 'hidden' });
    assert.deepEqual(await composer.boundingBox(), before);
    const samples = await frames.jsonValue();
    await frames.dispose();
    if (reduce) assert.deepEqual(samples, []);
    else {
      const [opening, shown, closing, hidden] = samples;
      assert.ok(opening.start && !opening.closing && !shown.start && !shown.closing);
      assert.ok(closing.start && closing.closing && !hidden.start && hidden.closing);
      assert.ok(shown.h > 0 && hidden.h === 0);
      for (const f of [opening, closing])
        assert.ok(f.h > 0 && f.h < shown.h && f.opacity > 0 && f.opacity < 1, JSON.stringify(f));
    }
    assert.ok(await send.isEnabled());
  }

  // The service has committed the first request. Supply a different file
  // at the same position before the browser receives that receipt.
  await page.setViewportSize({ width: 1220, height: 780 });
  await message.fill('');
  assert.deepEqual((await flags()).at(-1), [false]);
  await message.fill('Read the fixture');
  await message.press('End');
  const picker = page.locator('.composer input[type=file]');
  const attach = async (name: string) =>
    picker.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(name) });
  await attach('first.txt');
  const committed = gate();
  let posts = 0;
  await page.route(app.origin + '/api/command', async (route) => {
    posts++;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    committed.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  await send.click();
  await committed.promise;
  await button('Remove first.txt').click();
  await message.fill('');
  assert.deepEqual(
    (await flags()).at(-1),
    [true],
    'in-flight delivery holds restart even when the draft is temporarily clear',
  );
  await message.fill('Read the fixture');
  await message.press('End');
  await attach('replacement.txt');
  await button('Remove replacement.txt').waitFor();
  release.resolve();
  await page.waitForFunction(
    () => !document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')?.disabled,
  );
  await button('Remove replacement.txt').waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await page.reload();
  await review.waitFor();
  assert.deepEqual(
    await flags(),
    [[true]],
    'reload must not signal a clean slate before recovering the draft',
  );
  assert.ok((await message.inputValue()).includes('Read the fixture'));
  assert.ok(await send.isDisabled());
  assert.equal(posts, 1);
  assert.equal(app.threads().length, 1);
  assert.equal(app.threads()[0].messages.find((m) => m.role === 'user')?.attachments?.[0].name, 'first.txt');
  assert.deepEqual(issues, []);
  console.log('Cross-window permission hold, draft review motion and replacement during delivery passed.');
} finally {
  release.resolve();
  await browser?.close();
  await app.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { chromium, type Locator } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import type { Command } from '../packages/contracts/src/index.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  cwd: tmpdir(),
  db: ':memory:',
  port: 0,
  limit: 1,
  available: ['demo'],
  sampleHost: () => syntheticSample(),
});
const browser = await chromium
  .launch({ args: ['--disable-gpu'], ignoreDefaultArgs: ['--hide-scrollbars'] })
  .catch(async (error) => {
    await app.close();
    throw error;
  });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await page.getByRole('button', { name: 'Unlock workspace' }).click();
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  const command = async (command: Command) => {
    const response = await page.request.post(app.origin + '/api/command', {
      headers: { origin: app.origin },
      data: { key: randomUUID(), command },
    });
    assert.equal(response.status(), 200);
    return (await response.json()) as string;
  };
  const create = (prompt: string) => command({ kind: 'create', provider: 'demo', prompt });
  const a = await create('/approval');
  const b = await create('Sidebar second');
  const c = await create('Sidebar third');
  const nav = page.getByRole('navigation', { name: 'Thread list' });
  const row = (id: string) => nav.locator(`[data-thread-id="${id}"] .thread-link`);
  const working = nav.locator('#working-threads');
  const settled = nav.locator('#settled-threads');
  const expectOrder = async (list: Locator, ids: string[]) => {
    await list.waitFor();
    await page.waitForFunction(
      ({ name, ids }) =>
        Array.from(document.querySelectorAll('#' + name + ' [data-thread-id]'), (el) =>
          el.getAttribute('data-thread-id'),
        ).join() === ids.join(),
      { name: await list.getAttribute('id'), ids },
    );
  };
  const drop = async (source: string, target: string, after = false) => {
    const box = (await row(target).boundingBox())!;
    await row(source).dragTo(row(target), { targetPosition: { x: 50, y: after ? box.height - 6 : 6 } });
  };
  await expectOrder(working, [c, b, a]);
  await row(b).click();
  await drop(a, c);
  await expectOrder(working, [a, c, b]);
  assert.equal(await row(b).getAttribute('aria-current'), 'page');
  await page.reload();
  await expectOrder(working, [a, c, b]);
  await row(c).press('Alt+ArrowDown');
  await expectOrder(working, [a, b, c]);
  const search = page.getByPlaceholder('Find a thread');
  await search.fill('Sidebar');
  await drop(b, c, true);
  await search.clear();
  await expectOrder(working, [a, c, b]);

  // The first settled thread needs a destination even without a Settled heading.
  const start = async (id: string) => {
    const box = (await row(id).boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 55, box.y + 24, { steps: 4 });
    await nav.locator('[data-dragging]').waitFor();
  };
  const over = async (target: Locator) => {
    const rect = (await target.boundingBox())!;
    await page.mouse.move(rect.x + 35, rect.y + 10, { steps: 8 });
    await page.mouse.move(rect.x + 36, rect.y + 11);
    await nav.locator('[data-drop]').waitFor();
  };
  const empty = nav.locator('.settled-drop');
  await start(a);
  await over(empty);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await empty.waitFor({ state: 'hidden' });
  await expectOrder(working, [a, c, b]);
  await start(a);
  await over(empty);
  await page.mouse.up();
  await expectOrder(settled, [a]);
  assert.equal(app.threads().find((t) => t.id === a)?.status, 'approval');
  await row(a).getByRole('img', { name: 'Needs approval' }).waitFor();
  const height = (await row(a).boundingBox())!.height;
  assert.ok(height >= 28 && height <= 32);
  assert.equal(await settled.evaluate((el) => el.clientHeight), height);
  await drop(c, a, true);
  await expectOrder(settled, [a, c]);
  const rowGap = (await row(c).boundingBox())!.y - (await row(a).boundingBox())!.y - height;
  assert.equal(rowGap, 4);
  await drop(c, a);
  await expectOrder(settled, [c, a]);
  await page.reload();
  await expectOrder(settled, [c, a]);
  // The entire gap above Settled accepts a return, including when Working is empty.
  const gap = nav.locator('.working-drop');
  const cue = gap.getByText('Move to Working');
  await drop(b, c);
  await expectOrder(settled, [b, c, a]);
  const before = await row(a).boundingBox();
  await start(a);
  assert.deepEqual(await row(a).boundingBox(), before);
  assert.equal(await cue.evaluate((el) => getComputedStyle(el).opacity), '1');
  const space = (await gap.boundingBox())!;
  assert.ok(space.height > 60);
  await page.mouse.move(space.x + 50, space.y + space.height - 15, { steps: 8 });
  await page.mouse.move(space.x + 51, space.y + space.height - 16);
  await nav.locator('.working-drop[data-drop]').waitFor();
  await page.mouse.up();
  await expectOrder(working, [a]);
  assert.equal(app.threads().find((t) => t.id === a)?.status, 'approval');
  assert.equal(await cue.evaluate((el) => getComputedStyle(el).opacity), '0');
  await start(b);
  await over(cue);
  await page.mouse.up();
  await expectOrder(working, [a, b]);
  await page.reload();
  await expectOrder(working, [a, b]);
  await drop(a, c, true);
  await expectOrder(settled, [c, a]);
  await nav.locator('.working-label button').click();
  await row(a).dragTo(nav.locator('.working-label button'));
  await expectOrder(working, [a, b]);
  await nav.locator('.settled-label button').click();
  await row(b).dragTo(nav.locator('.settled-label button'));
  await expectOrder(settled, [b, c]);
  await page.route('**/api/command', (route) => route.fulfill({ status: 409, json: 'Move declined' }), {
    times: 1,
  });
  await drop(a, c, true);
  await page.getByText('Move declined').waitFor();
  await expectOrder(settled, [b, c]);
  await expectOrder(working, [a]);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await drop(b, c, true);
  await expectOrder(settled, [c, b]);
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .some(
        (animation) =>
          animation instanceof CSSAnimation &&
          animation.animationName.includes('view-transition-group-anim-thread-') &&
          Number(animation.currentTime) > 0,
      ),
  );
  await page.evaluate(async () => {
    await (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition?.finished;
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The drop destination can be far below the top of a long group.
  for (let i = 0; i < 9; i++) {
    const id = await create('More threads ' + i);
    await command({ kind: 'settle', id, settled: true });
  }
  await nav.getByRole('button', { name: /^Settled 11$/i }).waitFor();
  assert.equal(await settled.evaluate((el) => el.clientHeight), 11 * height + 10 * rowGap);
  await row(b).scrollIntoViewIfNeeded();
  await drop(a, b, true);
  await settled.locator(`[data-thread-id="${a}"]`).waitFor();
  const more = nav.getByRole('button', { name: 'Load more' });
  assert.equal(await more.count(), 0);
  for (let i = 0; i < 3; i++) {
    const id = await create('Recent ' + i);
    await command({ kind: 'settle', id, settled: true });
  }
  await nav.getByRole('button', { name: /^Settled 15$/i }).waitFor();
  assert.equal(await settled.locator('.thread-row').count(), 12);
  assert.equal(await row(b).count(), 0);
  await search.fill('Sidebar second');
  await row(b).waitFor();
  await search.clear();
  // Search restores the saved collapse preference from before the drag.
  await nav.locator('.settled-label button[aria-expanded="false"]').click();
  await more.waitFor();
  await page.setViewportSize({ width: 1280, height: 540 });
  await settled.locator('.thread-row').first().hover();
  await page.mouse.wheel(0, 800);
  await page.waitForFunction(() => document.querySelector('nav')!.scrollTop > 0);
  assert.equal(await nav.evaluate((el) => getComputedStyle(el).scrollbarWidth), 'none');
  assert.equal(await settled.evaluate((el) => el.scrollHeight - el.clientHeight), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await more.click();
  await row(a).waitFor();
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .some(
        (animation) =>
          animation instanceof CSSAnimation &&
          animation.animationName === 'thread-reveal' &&
          Number(animation.currentTime) > 0 &&
          animation.playState === 'running',
      ),
  );
  assert.equal(
    await nav.evaluate((el) => {
      const clip = getComputedStyle(
        document.documentElement,
        '::view-transition-group-children(thread-scrollport)',
      );
      return getComputedStyle(el).viewTransitionName === 'thread-scrollport' && clip.overflow === 'clip';
    }),
    true,
  );
  await more.waitFor({ state: 'detached' });
  assert.equal(await settled.locator('.thread-row').count(), 15);
  await row(a).scrollIntoViewIfNeeded();
  assert.equal(await settled.evaluate((el) => el.scrollTop), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const divider = page.getByRole('separator', { name: 'Resize sidebar' });
  const workspace = page.locator('main.workspace');
  const left = () => workspace.evaluate((el) => el.getBoundingClientRect().left);
  await divider.hover();
  await page.mouse.down();
  await page.mouse.move(50, 400);
  assert.equal(await left(), 240);
  await page.mouse.move(360, 400);
  await page.mouse.up();
  assert.equal(await left(), 360);
  await divider.press('ArrowRight');
  assert.equal(await left(), 370);
  const toggle = page.locator('button[aria-controls="thread-sidebar"]');
  await toggle.click();
  assert.equal(await left(), 0);
  assert.ok(await nav.evaluate((el) => el.closest('aside')?.inert));
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Threads', exact: true }).click();
  await nav.waitFor();
  await page.getByRole('button', { name: 'Close navigation' }).click({ position: { x: 340, y: 300 } });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'Expand sidebar' }).waitFor();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const target of [370, 0]) {
    await toggle.click();
    await page.waitForFunction(() => {
      const x = document.querySelector('main.workspace')!.getBoundingClientRect().left;
      return x > 0 && x < 370;
    });
    await page.waitForFunction(
      (end) => document.querySelector('main.workspace')!.getBoundingClientRect().left === end,
      target,
    );
  }
  assert.deepEqual(errors, []);
  console.log('Thread drag checks passed');
} finally {
  await browser.close();
  await app.close();
}

import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { demo } from '../packages/core/src/demo.ts';
import { serve } from '../apps/server/src/server.ts';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { restoreThread } from '../apps/desktop/src/updateWindow.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { reviewShots } from './review-shot.ts';

const shot = reviewShots(process.env.HIVE_TIMELINE_SHOTS);
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-timeline-'));
  const progress = new EventEmitter();
  const simulate = demo();
  const start = () =>
    serve({
      cwd,
      db: join(cwd, 'project.db'),
      port: 0,
      limit: 1,
      available: ['demo'],
      simulation: async (input) => {
        if (!input.prompt.startsWith('Layout example')) return simulate(input);
        const { emit, signal } = input;
        emit({ type: 'status', text: 'Preparing isolated workspace.' });
        await once(progress, 'read', { signal });
        emit({ type: 'status', text: 'Tool: Read example.md' });
        await once(progress, 'command', { signal });
        emit({ type: 'status', text: 'Command: echo example' });
        await once(progress, 'hive', { signal });
        emit({ type: 'status', text: 'MCP tool: hive/read_thread' });
        await once(progress, 'finish', { signal });
        emit({ type: 'text', text: 'Finished reading.' });
      },
      sampleHost: () => syntheticSample({ cpuPercent: 10 }),
    });
  let app = await start();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(9000);
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    await page.addInitScript(`(() => {
      let phase = 'available';
      let dropReply = true;
      window.installAttempts = 0;
      window.hiveDesktop = { update: async (action, build, scrollTop) => {
        if (action === 'download' && dropReply) {
          dropReply = false;
          return new Promise(() => {});
        }
        if (action === 'download') phase = 'ready';
        // A slow poll overlaps the restart, then the desktop declines the first handoff.
        if (action === 'status' && phase === 'ready') {
          await new Promise(resolve => setTimeout(resolve, 1800));
          return {phase: 'ready', build: 1, next: 2};
        }
        if (action === 'install') {
          if (++window.installAttempts === 1) return {phase, build: 1, next: 2};
          window.readingPosition = scrollTop;
          phase = 'installing';
        }
        return { phase, build: 1, next: 2 };
      }};
    })()`);
    await page.goto(app.origin);
    await page.getByRole('button', { name: 'Try the local demo' }).click();
    const input = page.getByLabel('Message', { exact: true });
    const jump = page.getByRole('button', { name: 'Scroll to end' });
    const story = Array.from(
      { length: 30 },
      (_, i) => 'Layout example ' + (i + 1) + ': keep this conversation readable.',
    ).join('\n\n');
    const frames = await page.evaluateHandle(() => {
      const heights: number[] = [];
      document.addEventListener('transitionrun', (event) => {
        const el = event.target;
        if (!(el instanceof HTMLElement) || !el.matches('.chat-activity') || event.propertyName !== 'height')
          return;
        for (const animation of el.getAnimations()) animation.currentTime = 85;
        heights.push(el.getBoundingClientRect().height);
      });
      return heights;
    });
    await input.fill(story);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const activity = page.locator('.timeline .chat-activity');
    const thinking = activity.getByText('Thinking…');
    await thinking.waitFor();
    const icon = (name: string) => activity.locator('[data-icon="' + name + '"]:not([hidden])');
    await icon('thinking').waitFor();
    await activity.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const height = (await activity.boundingBox())!.height;
    assert.equal(await page.getByText('Preparing isolated workspace.').count(), 0);
    assert.ok(
      await thinking.evaluate((el) => {
        const sweep = el.getAnimations().find((a) => a instanceof CSSAnimation)!;
        sweep.currentTime = 0;
        const start = getComputedStyle(el).backgroundPosition;
        sweep.currentTime = Number(sweep.effect!.getTiming().duration) / 2;
        return (
          start !== getComputedStyle(el).backgroundPosition && getComputedStyle(el).backgroundClip === 'text'
        );
      }),
    );
    await activity.screenshot({ path: join(tmpdir(), 'hive-thinking.png') });
    progress.emit('read');
    await activity.getByText('Working…').waitFor();
    await thinking.waitFor({ state: 'hidden' });
    await page.getByText('1 file read').waitFor();
    await icon('model').waitFor();
    const crossfade = await activity.evaluateHandle((el) => {
      const frames: number[][] = [];
      el.addEventListener('transitionrun', (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement) || target.dataset.icon !== 'command') return;
        const icons = Array.from(el.querySelectorAll('[data-icon]'));
        for (const item of icons) for (const animation of item.getAnimations()) animation.currentTime = 80;
        frames.push(icons.map((item) => Number(getComputedStyle(item).opacity)));
      });
      return frames;
    });
    progress.emit('command');
    await icon('command').waitFor();
    await activity.locator('[data-icon="model"]').waitFor({ state: 'hidden' });
    assert.ok(
      (await crossfade.jsonValue()).some((frame) => frame.filter((v) => v > 0 && v < 1).length === 2),
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    progress.emit('hive');
    const mark = icon('hive').locator('.mark');
    await mark.waitFor();
    assert.equal(await mark.evaluate((el) => getComputedStyle(el).filter), 'none');
    assert.equal(await activity.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    progress.emit('finish');
    await page.locator('nav .chosen [aria-label="Done"]').waitFor();
    await activity.waitFor({ state: 'hidden' });
    const sizes = await frames.jsonValue();
    assert.equal(sizes.length, 2);
    assert.ok(sizes.every((size) => size > 0 && size < height));
    const log = page.locator('.log');
    await page.evaluate(() => document.fonts.ready);

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport);
      await input.fill('A longer draft. '.repeat(32));
      await page.waitForFunction(() => {
        const last = document.querySelector('.timeline article:last-of-type')!.getBoundingClientRect();
        const dock = document.querySelector('.bottom')!.getBoundingClientRect();
        return last.bottom <= dock.top && last.bottom > 0;
      });
      await input.fill('');
      await Promise.all([
        page.waitForFunction(() => {
          const arrow = document.querySelector('.scroll-to-end');
          if (!arrow) return false;
          const opacity = Number(getComputedStyle(arrow).opacity);
          return opacity > 0 && opacity < 1;
        }),
        log.evaluate((el) => {
          el.scrollTop = 0;
        }),
      ]);
      await jump.waitFor();
      assert.ok(
        await jump.evaluate((el) => {
          const dock = el.closest('.bottom')!;
          const bounds = el.getBoundingClientRect();
          return !el.closest('.composer') && bounds.bottom < dock.getBoundingClientRect().top;
        }),
      );
      assert.equal(await log.evaluate((el) => el.scrollTop), 0);
      // Reflow between the jump and its queued scroll event, as when a reply
      // finishes or a font loads. Chromium delivers scroll before ResizeObserver.
      await page.evaluate(() => {
        document.addEventListener(
          'click',
          () => {
            const block = document.querySelector('.timeline article:last-of-type')!;
            block.append(document.createElement('p'));
            block.lastElementChild!.textContent = 'More streamed text. '.repeat(100);
          },
          { once: true },
        );
      });
      await jump.click();
      await page.waitForFunction(
        () => {
          const log = document.querySelector('.log')!;
          return log.scrollHeight - log.scrollTop - log.clientHeight < 2;
        },
        undefined,
        { timeout: 2000 },
      );
      await jump.waitFor({ state: 'hidden' });
    }
    // Reopen the same SQLite thread with a pending decision and a follow-up.
    // Delay account checks independently of the saved transcript.
    await page.setViewportSize({ width: 1280, height: 800 });
    const send = page.getByRole('button', { name: 'Send', exact: true });
    await input.fill('/approval finish my task');
    await send.click();
    await page.locator('.bottom .approval').waitFor();
    await log.evaluate((el) => {
      el.scrollTop = 310;
    });
    await jump.waitFor();
    await input.fill('Follow up later');
    await send.click();
    await page.locator('.queued-text').waitFor();
    const available = page.getByRole('button', { name: 'Update available' });
    await available.hover();
    await page.getByText('Build 1 → 2 · Click to update').waitFor();
    await page.getByText(/check installed Codex and Claude Code/).waitFor();
    await available.click();
    const download = page.getByRole('button', { name: 'Downloading · 0%' });
    await download.waitFor();
    assert.ok(await download.isDisabled());
    await available.click();
    await page.locator('.updater.installing').waitFor();
    assert.equal(await page.evaluate('window.installAttempts'), 2);
    const top = await page.evaluate<number>('window.readingPosition');
    assert.equal(top, 310);
    const id = new URL(page.url()).hash.slice(1);
    const before = app.threads()[0].messages;
    await page.goto('about:blank');
    app.setDraining(true);
    await app.close('update');
    app = await start();
    app.setDraining(true);
    assert.deepEqual(app.threads()[0].messages.slice(0, before.length), before);
    let checkingAccounts = true;
    let writerWait = true;
    let updating = true;
    await page.route('**/api/state', async (route) => {
      const response = await route.fetch();
      const snapshot = await response.json();
      // Keep dispatch paused on the host while exercising each startup
      // state. The update hold takes precedence over the writer wait.
      if (!updating) delete snapshot.service.update;
      if (writerWait) snapshot.threads[0].reason = 'Waiting for the shared project writer';
      await route.fulfill({ json: { ...snapshot, checkingAccounts: !writerWait && checkingAccounts } });
    });
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    // The continuation has no new prompt. Its controls belong in the same
    // notice as the countdown, separate from a later queued follow-up.
    await page.goto(app.origin + '#' + id);
    const notice = page.locator('.queue-status');
    await notice.getByText('Hive will start queued work after the update.').waitFor();
    assert.equal(await notice.getByRole('button', { name: /Start/ }).count(), 0);
    updating = false;
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await notice
      .getByText('Another thread is editing the same folder. Hive will start when it finishes.')
      .waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.getByText('Resuming after update', { exact: true }).count(), 1);
    assert.equal(await log.locator('.queued-message').count(), 1);
    await notice.getByRole('button', { name: 'Remove queued message' }).waitFor();
    await notice.getByRole('button', { name: /Queued task hardware/ }).click();
    await page.getByRole('button', { name: 'Close task hardware' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    for (const width of [1920, 1600, 1536, 1280, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await log.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await page.waitForFunction(() => {
        const card = document.querySelector('.queue-status')!.getBoundingClientRect();
        const followUp = document.querySelector('.queued-message')!.getBoundingClientRect();
        const composer = document.querySelector('.composer')!.getBoundingClientRect();
        const chat = document.querySelector('.conversation')!.getBoundingClientRect();
        const messages = document.querySelector('.log .timeline')!.getBoundingClientRect();
        const log = document.querySelector('.log')!.getBoundingClientRect();
        return (
          Math.abs(card.left - chat.left - 16) < 1 &&
          Math.abs(card.top - chat.top - 16) < 1 &&
          Math.abs(composer.top - followUp.bottom - 8) < 1 &&
          (chat.width >= 1264
            ? card.right <= messages.left - 16 && log.top === chat.top
            : card.bottom <= log.top - 15)
        );
      });
      assert.ok(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await shot('hive-resume-' + width, page);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    writerWait = false;
    await page.goto('about:blank');
    await page.goto(app.origin + restoreThread(id, top));
    await notice.getByText('Checking saved accounts…').waitFor();
    assert.ok(await notice.evaluate((el) => !!el.closest('[inert]')));
    await page.evaluate(() => document.fonts.ready);
    assert.equal(new URL(page.url()).hash, '#' + id);
    assert.equal(await log.evaluate((el) => el.scrollTop), top);
    assert.equal(await log.getByText('Layout example 1:', { exact: false }).count(), 1);
    assert.equal(await log.getByText('/approval finish my task', { exact: true }).count(), 1);
    assert.deepEqual(await log.locator('.queued-text').allTextContents(), ['Follow up later']);
    assert.equal(await page.locator('.bottom').evaluate((el) => el.hasAttribute('inert')), true);
    await shot('hive-timeline-restoring', page);
    const midCollapse = await page.evaluateHandle(() => {
      const frames: number[] = [];
      document.addEventListener('transitionrun', (event) => {
        const el = event.target;
        if (
          !(el instanceof HTMLElement) ||
          !el.matches('.queue-collapse[hidden]') ||
          event.propertyName !== 'height'
        )
          return;
        for (const animation of el.getAnimations()) animation.currentTime = 85;
        frames.push(Number(getComputedStyle(el).opacity));
      });
      return frames;
    });
    checkingAccounts = false;
    app.setDraining(false);
    await page.locator('.bottom .approval').waitFor();
    await page.locator('.queue-collapse').waitFor({ state: 'detached' });
    assert.equal(await log.evaluate((el) => el.scrollTop), top);
    assert.ok((await midCollapse.jsonValue()).some((opacity) => opacity > 0 && opacity < 1));
    await jump.click();
    await jump.waitFor({ state: 'hidden' });
    await log.getByText('Continuing work after a Hive update.').waitFor();
    assert.deepEqual(await log.locator('.queued-text').allTextContents(), ['Follow up later']);
    // A later reload should follow the end again, without replaying the offset.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await page.locator('.bottom .approval').waitFor();
    await page.waitForFunction(() => {
      const log = document.querySelector('.log')!;
      return log.scrollHeight - log.scrollTop - log.clientHeight < 2;
    });
    await page.close();
    console.log('Timeline passed across reflow, scrollback and a desktop update with a queued follow-up');
  } finally {
    await app.close();
    rmSync(cwd, { recursive: true, force: true });
  }
} finally {
  await browser.close();
}

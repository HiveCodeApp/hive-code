import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import type { Command } from '../packages/contracts/src/index.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';
import { reviewShots } from './review-shot.ts';

const shot = reviewShots(process.env.HIVE_STEER_SHOTS);
await using project = await mkdtempDisposable(join(tmpdir(), 'hive-steering-'));
const delivered: string[] = [];
const turns: string[] = [];
const guide = 'Write the guide';
const app = await serve({
  cwd: project.path,
  db: ':memory:',
  port: 0,
  limit: 2,
  available: ['demo'],
  sampleHost: () => syntheticSample(),
  discover: async () => basicInventory(),
  simulation: async ({ prompt, emit, onSteer, signal }) => {
    turns.push(prompt);
    onSteer(async (message) => {
      delivered.push(message);
      emit({ type: 'text', newBlock: true, text: 'I’ll use the sample.\n\n' });
    });
    if (prompt === guide) {
      emit({ type: 'text', text: 'I need the draft before I can continue.' });
      return;
    }
    emit({ type: 'text', text: 'Working on the draft.\n\n' });
    await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
  },
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const page = await browser.newPage({ viewport: { width: 1240, height: 830 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await page.addInitScript(() => localStorage.setItem('hive.account', 'demo'));
  const command = async (command: Command) => {
    const reply = await page.request.post(app.origin + '/api/command', {
      headers: { origin: app.origin },
      data: { key: randomUUID(), command },
    });
    assert.equal(reply.status(), 200);
    return (await reply.json()) as string;
  };
  const peer = await command({ kind: 'create', provider: 'demo', prompt: 'Prepare a draft' });
  const id = await command({ kind: 'create', provider: 'demo', prompt: guide });
  await page.goto(app.origin + '/#' + id);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('Message', { exact: true });
  const log = page.locator('.log');
  const queue = page.locator('.queued-message');
  const steer = (text: string) => queue.filter({ hasText: text }).getByRole('button', { name: 'Steer' });
  const send = async (text: string) => {
    await input.fill(text);
    await input.press('Enter');
    await steer(text).waitFor();
  };
  await page.locator('nav .chosen [aria-label="Done"]').waitFor();
  // Demo prompts cannot create a board wait. Seed just that saved state on
  // the real engine, then use the normal command and snapshot paths.
  await command({ kind: 'sleep', id });
  const thread = app.threads().find((row) => row.id === id)!;
  const rejected: string[] = [];
  await page.route(app.origin + '/api/command', async (route) => {
    const data = route.request().postDataJSON();
    const command: Command = data.command;
    if (command.kind === 'steerWaiting' || command.kind === 'steerQueued') {
      // Another window could have changed permissions after the click.
      // A stale target must consume neither the queued message nor its receipt.
      assert.equal(typeof data.target, 'string');
      const stale = JSON.parse(data.target);
      stale[0] = stale[0] === 'ask' ? 'auto' : 'ask';
      const response = await route.fetch({ postData: { ...data, target: JSON.stringify(stale) } });
      assert.equal(response.status(), 409);
      assert.ok(thread.queue.some((item) => item.id === command.item));
      rejected.push(command.kind);
    }
    await route.continue();
  });
  thread.waitFor = peer;
  thread.reason = 'Waiting for “Prepare a draft” to finish';
  await command({ kind: 'send', mode: 'queue', id, prompt: 'Keep for later' });
  await button('Continue now').waitFor();
  await send('Use the outline now');
  await shot('hive-steer-wait', log);
  await steer('Use the outline').click();
  await button('Continue now').waitFor({ state: 'hidden' });
  await page.getByText('Steer: Use the outline now', { exact: true }).waitFor();
  await page.getByText('Working on the draft.', { exact: true }).waitFor();
  assert.equal(turns.length, 3);
  assert.ok(turns[2].endsWith('Use the outline now'));
  assert.equal(thread.waitFor, undefined);
  assert.equal(thread.status, 'running');
  assert.equal(await queue.count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.matches(':active-view-transition')), false);

  const turn = thread.active!.id;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await input.fill('Match this sample ');
  await page.locator('.composer input[type=file]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await button('Send').click();
  const live = steer('Match this sample');
  await live.waitFor();
  const settled = () =>
    page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  await settled();
  for (const width of [1240, 390, 320]) {
    await page.setViewportSize({ width, height: 830 });
    assert.ok(
      await live.evaluate((button) => {
        const card = button.closest('.queued-message')!;
        const text = card.querySelector('.queued-text')!;
        const arrow = button.querySelector('svg')!;
        return (
          button.getBoundingClientRect().bottom <= text.getBoundingClientRect().top &&
          arrow.getBoundingClientRect().width === 14 &&
          getComputedStyle(arrow).color === getComputedStyle(card.querySelector('.queued-actions')!).color &&
          card.scrollWidth <= card.clientWidth
        );
      }),
    );
    await shot('hive-steer-live-' + width, log);
  }
  await page.setViewportSize({ width: 1240, height: 830 });
  const selected = thread.queue[1];
  await input.fill('Unsent draft');
  const frames = await page.evaluateHandle(() => {
    const samples: number[] = [];
    document.addEventListener('animationstart', (event) => {
      if (
        event.animationName !== 'thread-reveal' ||
        !event.pseudoElement.startsWith('::view-transition-old(')
      )
        return;
      const fade = document
        .getAnimations()
        .find(
          (a) =>
            a instanceof CSSAnimation &&
            a.animationName === event.animationName &&
            a.effect instanceof KeyframeEffect &&
            a.effect.pseudoElement === event.pseudoElement,
        );
      if (!fade) return;
      fade.currentTime = Number(fade.effect!.getTiming().duration) / 2;
      samples.push(Number(getComputedStyle(document.documentElement, event.pseudoElement).opacity));
    });
    return samples;
  });
  await live.focus();
  await page.keyboard.press('Enter');
  await page.getByText('Steer accepted.', { exact: true }).waitFor();
  await page.getByText('I’ll use the sample.', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), 'Unsent draft');
  await settled();
  assert.ok(
    (await frames.jsonValue()).some((n) => n > 0 && n < 1),
    'queued card fades out',
  );
  assert.equal(thread.active?.id, turn);
  assert.equal(turns.length, 3);
  assert.deepEqual(rejected, ['steerWaiting', 'steerQueued']);
  assert.deepEqual(delivered, [selected.prompt]);
  assert.deepEqual(
    thread.queue.map((q) => q.prompt),
    ['Keep for later'],
  );
  assert.equal(await page.locator('.user .attachment-preview img').count(), 1);
  await send('Run the unit tests');
  const heavy = steer('Run the unit tests');
  await queue.last().locator('.queue-steer:not(:disabled)').waitFor();
  await settled();
  assert.equal(await heavy.getAttribute('aria-disabled'), 'true');
  await queue
    .last()
    .getByRole('button', { name: /Queued task hardware/ })
    .focus();
  await page.keyboard.press('Tab');
  assert.ok(await heavy.evaluate((button) => button.matches(':focus-visible')));
  await page.getByRole('tooltip').filter({ hasText: 'separate hardware check' }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('alert').filter({ hasText: 'separate hardware check' }).waitFor();
  assert.equal(thread.queue.length, 2);
  assert.deepEqual(errors, []);
  console.log(
    'Steer passed · waiting and live turns, image, queue order, keyboard, narrow screens and motion.',
  );
} finally {
  await browser.close();
  await app.close();
}

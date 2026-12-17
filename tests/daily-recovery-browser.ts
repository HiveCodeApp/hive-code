import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { reviewShots } from './review-shot.ts';

// Exercise recovery with a real owner session. No external provider, system
// settings or installation. A separate handle injects one failed transaction.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-daily-')));
const cwd = join(root, 'project');
const accountRoot = join(root, 'state');
const db = join(accountRoot, 'daily.sqlite');
const turns: string[] = [];
let browser: Browser | undefined;
let app: Awaited<ReturnType<typeof serve>> | undefined;
let disk: DatabaseSync | undefined;
try {
  mkdirSync(cwd);
  mkdirSync(accountRoot, { mode: 0o700 });
  execFileSync('git', ['init', '-q'], { cwd, timeout: 5000, windowsHide: true });
  const service = await serve({
    cwd,
    db,
    accountRoot,
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample({ cpuPercent: 22 }),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
    simulation: async ({ prompt, emit }) => {
      turns.push(prompt);
      if (turns.length === 1) throw Error('Fixture interrupted');
      emit({ type: 'text', text: 'Synthetic work completed.' });
    },
  });
  app = service;
  disk = new DatabaseSync(db);
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1240, height: 850 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.context().addCookies([{ name: 'hive', value: service.createSession(), url: service.origin }]);
  await page.addInitScript(() => {
    localStorage.setItem('hive.account', 'demo');
    const fixture = { copied: '', deny: false, installs: 0, phase: 'current' };
    Object.assign(window, {
      fixture,
      hiveDesktop: {
        async update(action: string) {
          if (action === 'install') fixture.installs++;
          return { phase: fixture.phase, build: 417, next: 418 };
        },
      },
    });
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value: string) {
          if (fixture.deny) throw Error('Clipboard unavailable');
          fixture.copied = value;
        },
      },
    });
  });
  const shot = reviewShots(process.env.HIVE_DAILY_SHOTS);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const draftIs = async (text: string) => {
    await page.waitForFunction(
      (text) => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.value === text,
      text,
    );
  };
  const send = button('Send');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const health = button('Workspace health');
  const draftList = settings.getByRole('group', { name: 'Unsent drafts' });
  const close = async () => {
    await button('Close settings').click();
    await settings.waitFor({ state: 'detached' });
  };
  const open = async () => {
    await button('Settings').click();
    await health.click();
    await button('Copy diagnostics').waitFor();
  };
  const copy = async () => {
    await button('Copy diagnostics').click();
    await settings.getByText('Diagnostics copied.', { exact: true }).last().waitFor();
    return page.evaluate(() => Reflect.get(window, 'fixture').copied as string);
  };
  const verifyFit = async () => {
    for (const node of [settings, settings.locator('.health-details'), draftList])
      assert.ok(
        await node.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        'The health view should fit',
      );
  };
  const request = 'Review the local cache retry';
  const privateA = 'Sample unsent work in a hidden chat';
  const privateB = 'Sample editor message for a new task';
  await page.goto(service.origin);
  await message.fill(request);
  await send.click();
  await button('Retry').waitFor();
  const id = service.threads()[0].id;
  // Seed a legacy sleeping thread through the service. Chat no longer offers Sleep.
  const sleeping = await page.request.post(service.origin + '/api/command', {
    headers: { origin: service.origin },
    data: { key: randomUUID(), command: { kind: 'sleep', id } },
  });
  assert.equal(sleeping.status(), 200);
  const followUp = 'Check the next change only after review';
  await button('Wake to review').waitFor();
  await message.fill(followUp);
  await send.click();
  await page.locator('.queued-text').filter({ hasText: followUp }).waitFor();
  await button('Wake to review').click();
  await button('Retry').waitFor();
  assert.equal(service.threads()[0].status, 'interrupted');
  assert.equal(turns.length, 1, 'Waking a failed turn must not silently replay it');
  const skip = button('Skip failed turn and run queue');
  await skip.waitFor();
  assert.ok(await skip.isEnabled());
  assert.equal(await button('Continue now').count(), 0);
  await button('Remove queued message').click();
  await skip.waitFor({ state: 'hidden' });
  assert.equal(service.threads()[0].queue.length, 0);
  await button('Retry').click();
  await button('Retry turn').click();
  await page.getByText('Synthetic work completed.', { exact: true }).waitFor();
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  assert.deepEqual(turns, [request, request]);
  await message.fill(privateA);
  await button('New thread').click();
  await draftIs('');
  await message.fill(privateB);

  // A verified patch cannot bypass hidden unsent messages. The clipboard
  // contains only the documented counters, even when the UI shows real titles.
  service.setDraining(true);
  await page.evaluate(() => {
    Reflect.get(window, 'fixture').phase = 'ready';
  });
  await button('Check for updates').click();
  await button('Update ready').waitFor();
  await open();
  await settings.getByText('Build 417', { exact: true }).waitFor();
  await settings
    .getByText(/Restart paused while there are unsent drafts/)
    .last()
    .waitFor();
  await verifyFit();
  await shot('health-open', settings.locator('.health-details'));
  const data = await copy();
  for (const s of [request, privateA, privateB, id, cwd, service.threads()[0].title])
    assert.ok(!data.includes(s));
  assert.equal(JSON.parse(data).editor.drafts, 2);
  assert.equal(JSON.parse(data).slots.running, 0);
  assert.equal(JSON.parse(data).update, 'ready');
  assert.equal(JSON.parse(data).build, 417);
  await page.evaluate(() => {
    Reflect.get(window, 'fixture').deny = true;
  });
  await button('Copy diagnostics').click();
  await settings
    .getByText(/Clipboard unavailable/)
    .last()
    .waitFor();
  await page.evaluate(() => {
    Reflect.get(window, 'fixture').deny = false;
  });

  // Capture real mid-transition geometry and opacity in both directions.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const samples = await page.evaluateHandle(() => {
    const frames: { closing: boolean; h: number; full: number; opacity: number }[] = [];
    document.addEventListener('transitionrun', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.matches('.health-panel') || e.propertyName !== 'height') return;
      for (const a of el.getAnimations())
        if (a instanceof CSSTransition) a.currentTime = Number(a.effect!.getTiming().duration) / 2;
      frames.push({
        closing: el.hidden,
        h: el.getBoundingClientRect().height,
        full: el.scrollHeight,
        opacity: Number(getComputedStyle(el).opacity),
      });
    });
    return frames;
  });
  await health.click();
  await settings.locator('.health-panel').waitFor({ state: 'hidden' });
  await health.click();
  await page.waitForFunction((frames) => frames.length >= 2, samples);
  const seen = await samples.jsonValue();
  assert.deepEqual(
    seen.slice(0, 2).map((s) => s.closing),
    [true, false],
  );
  assert.ok(
    seen.slice(0, 2).every((f) => f.h > 0 && f.h < f.full && f.opacity > 0 && f.opacity < 1),
    JSON.stringify(seen),
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await settings.locator('.health-panel').scrollIntoViewIfNeeded();
  await verifyFit();
  await shot('health-narrow', settings.locator('.health-details'));
  await page.setViewportSize({ width: 1240, height: 850 });
  await draftList.getByRole('button', { name: service.threads()[0].title, exact: true }).click();
  await settings.waitFor({ state: 'detached' });
  await draftIs(privateA);
  assert.equal(new URL(page.url()).hash, '#' + id);
  assert.ok(await message.evaluate((el) => el === document.activeElement));
  assert.equal(await page.evaluate(() => Reflect.get(window, 'fixture').installs), 0);

  // UI and service both explain the hold while the desktop stages a patch.
  await page.evaluate(() => {
    Reflect.get(window, 'fixture').phase = 'current';
  });
  await button('Check for updates').waitFor();
  await send.click();
  await page.getByText('Hive will start queued work after the update.').waitFor();
  assert.equal(turns.length, 2);
  await shot('held-queue', page.locator('.queue-status'));
  service.setDraining(false);
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  await page.getByText('Synthetic work completed.', { exact: true }).nth(1).waitFor();
  assert.equal(turns.length, 3);

  // This project has a working ledger. Prove that the disabled control
  // after the fault below isn't simply an unavailable storage feature.
  const automatic = settings.getByRole('switch', { name: 'Automatic cleanup' });
  await button('Settings').click();
  await button('Storage').click();
  await automatic.waitFor();
  assert.ok(await automatic.isEnabled());
  await close();

  // A lost event stream must not allow Settings to change a live permission.
  await page.route('**/api/state', (route) => route.abort('internetdisconnected'));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByText('Disconnected · commands paused').waitFor();
  await open();
  await button('Threads').click();
  assert.ok(await settings.getByRole('combobox', { name: 'Default mode' }).isDisabled());
  await button('General').click();
  await draftList.getByRole('button', { name: 'New thread', exact: true }).click();
  const text = settings.getByLabel('Copy unsent text');
  await text.waitFor();
  assert.equal(await text.inputValue(), privateB);
  assert.ok(await text.evaluate((el) => el.hasAttribute('readonly')));
  assert.equal(JSON.parse(await copy()).service, 'offline');
  await close();
  await page.unroute('**/api/state');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByText('Disconnected · commands paused').waitFor({ state: 'hidden' });
  await open();
  await draftList.getByRole('button', { name: 'New thread', exact: true }).click();
  await settings.waitFor({ state: 'detached' });
  await draftIs(privateB);

  disk.exec(
    "CREATE TRIGGER fail_receipt AFTER INSERT ON receipts BEGIN SELECT RAISE(ABORT,'fixture disk condition'); END",
  );
  // The failed command can reach this tab ahead of the service's status
  // event. Leave status one read behind until we check the local guard.
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    delete snapshot.service.writeFailed;
    await route.fulfill({ response, json: snapshot });
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const editorTop = await message.evaluate((el) => el.getBoundingClientRect().top);
  const entrance = await message.evaluateHandle((editor) => {
    const frames: { top: number; opacity: number }[] = [];
    document.addEventListener('transitionrun', (e) => {
      const el = e.target;
      if (
        !(el instanceof HTMLElement) ||
        !el.matches('.chat-notice-slot:has(.storage-failure)') ||
        e.propertyName !== 'opacity'
      )
        return;
      for (const a of el.getAnimations())
        if (a instanceof CSSTransition) a.currentTime = Number(a.effect!.getTiming().duration) / 2;
      frames.push({ top: editor.getBoundingClientRect().top, opacity: Number(getComputedStyle(el).opacity) });
    });
    return frames;
  });
  const [response] = await Promise.all([page.waitForResponse('**/api/command'), send.click()]);
  assert.equal(response.status(), 503);
  const stack = page.locator('.chat-alerts');
  const warning = stack.getByText('Hive couldn’t save changes. Work has stopped.');
  await warning.waitFor();
  await page.waitForFunction((frames) => frames.length > 0, entrance);
  const [frame] = await entrance.jsonValue();
  assert.ok(frame.opacity > 0 && frame.opacity < 1, 'The storage notice fades in');
  assert.equal(frame.top, editorTop, 'The composer must stay still during the warning');
  assert.equal(
    await stack.locator('.chat-notice').filter({ hasText: 'Work has stopped' }).getByRole('button').count(),
    0,
  );
  assert.equal(await stack.getByText('Disconnected · commands paused').count(), 0);
  assert.equal(await stack.getByRole('alert').count(), 1, 'Report one persistent storage problem');
  assert.equal(await message.evaluate((el) => el.getBoundingClientRect().top), editorTop);
  assert.equal(await message.inputValue(), privateB);
  assert.ok(await send.isDisabled());
  await page.unroute('**/api/state');
  assert.equal(service.threads().length, 1);
  assert.equal(turns.length, 3);
  assert.ok(!(await page.locator('body').innerText()).includes('fixture disk condition'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await shot('failed-write', stack.locator('.chat-notice:has(.storage-failure)'));
  await open();
  assert.equal(JSON.parse(await copy()).service, 'storage-failure');
  await button('Storage').click();
  const storage = settings.getByRole('region', { name: 'Project storage' });
  await storage.getByText('Hive drive', { exact: true }).waitFor();
  await page.waitForFunction(
    () => document.querySelector('.storage-summary')?.getAttribute('aria-busy') === 'false',
  );
  await storage
    .getByText(/ available of |Drive size unknown/)
    .last()
    .waitFor();
  await automatic.waitFor();
  assert.ok(await automatic.isDisabled());
  await close();
  await page.reload();
  await warning.waitFor();
  assert.equal(
    await stack
      .locator('.chat-notice-slot:has(.storage-failure)')
      .evaluate((el) => el.getAnimations().length),
    0,
    'Reduced motion skips the warning transition',
  );
  await draftIs(privateB);
  assert.ok(await send.isDisabled());
  assert.equal(turns.length, 3);
  assert.deepEqual(errors, []);
  console.log(
    'Sleep and recovery, update holds, diagnostics privacy and motion, offline controls and storage failure passed.',
  );
} finally {
  await browser?.close();
  disk?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}

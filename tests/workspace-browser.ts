import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Snapshot } from '../packages/contracts/src/index.ts';
import type { Board } from '../packages/contracts/src/coordination.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { serve } from '../apps/server/src/server.ts';
import { reviewShots } from './review-shot.ts';

const shot = reviewShots(process.env.HIVE_WORKSPACE_SHOTS);
const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-workspace-browser-')));
const cwd = join(root, 'repo'),
  accountRoot = join(root, 'state'),
  secret = randomUUID();
let app: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  mkdirSync(cwd);
  mkdirSync(accountRoot, { mode: 0o700 });
  const git = (...args: string[]) => execFileSync('git', args, { cwd, timeout: 8000 });
  git('init', '-q');
  writeFileSync(join(cwd, 'file.md'), 'initial\n');
  git('add', 'file.md');
  git('-c', 'user.name=Hive', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'base');
  writeFileSync(join(cwd, 'file.md'), 'dirty\n');
  app = await serve({
    cwd,
    accountRoot,
    db: join(accountRoot, 'project.sqlite'),
    secret,
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
  });
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage();
  page.setDefaultTimeout(13000);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = async () => {
    await button('Settings').click();
    await button('Isolated workspaces').click();
  };
  const storagePost = {
    method: 'POST',
    headers: { origin: app.origin, 'content-type': 'application/json' },
    body: '{"ids":[]}',
  };
  assert.equal((await fetch(app.origin + '/api/storage', storagePost)).status, 401);
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  const closeSettings = async () => {
    await button('Close settings').click();
    await page.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });
  };
  const own = button('Own worktree');
  const folder = button('Project folder');
  const isolation = page.getByRole('group', { name: 'Start new threads in their own worktree' });
  const awareness = page.getByRole('group', { name: 'Show threads what others are working on' });
  async function setDefault(group: typeof isolation, name: 'On' | 'Off') {
    await group.getByRole('button', { name }).click();
    await group.getByRole('button', { name, pressed: true }).waitFor();
  }
  await own.waitFor();
  await own.locator('svg').first().waitFor();
  assert.equal(await own.getAttribute('aria-pressed'), 'true');
  await settings();
  const search = page.getByRole('searchbox');
  await search.fill('changed filenames');
  assert.ok(await isolation.isHidden());
  await awareness.waitFor();
  await page.route('**/api/coordination', (route) => route.fulfill({ status: 409, json: 'Update pending' }), {
    times: 1,
  });
  await awareness.getByRole('button', { name: 'Off' }).click();
  await page.getByRole('alert').filter({ hasText: 'Couldn’t save this setting. Try again.' }).waitFor();
  await setDefault(awareness, 'Off');
  await search.fill('start new threads');
  assert.ok(await awareness.isHidden());
  await setDefault(isolation, 'Off');
  await closeSettings();
  await folder.waitFor();
  assert.equal(await folder.getAttribute('aria-pressed'), 'false');
  await folder.click();
  await own.click();
  // Keep the deliberate opt-out even after the machine default is enabled again.
  await settings();
  await awareness.getByRole('button', { name: 'Off', pressed: true }).waitFor();
  await setDefault(isolation, 'On');
  await setDefault(awareness, 'On');
  await shot('hive-thread-defaults', page);
  await closeSettings();
  await folder.waitFor();
  await page.getByLabel('Message', { exact: true }).fill('Edit project files');
  const send = async (chatMode: string, isolated: boolean) => {
    const [request] = await Promise.all([page.waitForRequest('**/api/command'), button('Send').click()]);
    const { command } = request.postDataJSON();
    assert.equal(command.chatMode, chatMode);
    assert.equal(command.isolated, isolated);
    await page.locator('nav .chosen [aria-label="Done"]').waitFor({ timeout: 30000 });
    return new URL(page.url()).hash.slice(1);
  };
  const shared = await send('normal', false);
  await button('New thread').click();
  await own.waitFor();
  await button('Chat mode · Normal').click();
  await button('Swarm').click();
  await page.getByLabel('Message', { exact: true }).fill('Review in isolation');
  const lead = await send('swarm', true);
  await page.getByText(/8 of 8 agents finished/).waitFor({ timeout: 30000 });
  await page.locator('nav .chosen [aria-label="Done"]').waitFor();
  await button('Project changes').click();
  const changes = page.getByRole('dialog', { name: 'Isolated changes' });
  const centered = async () => {
    await changes.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    assert.ok(
      await changes.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return (
          el.matches(':modal') &&
          Math.abs(box.x + box.width / 2 - innerWidth / 2) < 2 &&
          Math.abs(box.y + box.height / 2 - innerHeight / 2) < 2 &&
          box.height < innerHeight
        );
      }),
    );
  };
  await changes.getByText('No changes to preview.').waitFor();
  const board = page.getByRole('region', { name: 'Other threads' });
  await board.getByText('No other threads are working in this project.').waitFor();
  await centered();
  await page.keyboard.press('Escape');
  await changes.waitFor({ state: 'detached' });
  assert.ok(await button('Project changes').evaluate((el) => document.activeElement === el));
  await button('Project changes').click();
  await changes.waitFor();
  await page.mouse.click(4, 4);
  await changes.waitFor({ state: 'detached' });
  await settings();
  const path = await page.getByLabel('Workspace path').inputValue();
  assert.notEqual(path, cwd);
  writeFileSync(join(path, 'file.md'), 'independent change\n');
  await closeSettings();
  await button('Project changes').click();
  await button('Compare workspaces').click();
  const comparison = page.getByRole('region', { name: 'Workspace comparison' });
  await comparison.getByText('Shared checkout', { exact: true }).waitFor();
  await comparison.getByRole('button', { name: 'file.md' }).click();
  await page.getByText('+independent change', { exact: true }).waitFor();
  await button('Back to files').click();
  await button('Review integration').click();
  await button('Preview integration').click();
  await page.getByText(/pending changes in the shared checkout/).waitFor();
  assert.equal(await button('Create review branch').count(), 0);
  writeFileSync(join(cwd, 'file.md'), 'initial\n');
  const before = git('rev-parse', 'HEAD').toString();
  await button('Preview integration').click();
  const patch = page.getByLabel('Integration diff');
  await patch.waitFor();
  assert.match(await patch.innerText(), /\+independent change/);
  await button('Create review branch').waitFor();
  await centered();
  await shot('hive-integration', page);
  writeFileSync(join(path, 'file.md'), 'newer change\n');
  await button('Create review branch').click();
  await page.getByText(/Review unavailable/).waitFor();
  assert.equal(git('branch', '--list', 'hive/review-*').length, 0);
  await button('Preview integration').click();
  await button('Create review branch').waitFor();
  assert.match(await patch.innerText(), /\+newer change/);
  await page.setViewportSize({ width: 390, height: 844 });
  await centered();
  await shot('hive-integration-phone', page);
  assert.ok(await page.locator('.integration').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await button('Create review branch').click();
  const name = await page.getByLabel('Review branch', { exact: true }).inputValue();
  assert.match(name, /^hive\/review-/);
  assert.equal(git('show', name + ':file.md').toString(), 'newer change\n');
  assert.equal(git('rev-parse', 'HEAD').toString(), before);
  assert.equal(git('status', '--porcelain').length, 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('Close changes').click();
  writeFileSync(join(path, 'file.md'), 'initial\n');
  await settings();
  await button('Storage').click();
  const storage = page.getByRole('region', { name: 'Project storage' });
  await storage.getByText(/available of/).waitFor();
  assert.match(await storage.locator('dd').first().innerText(), /[KM]iB/);
  assert.match(await page.locator('.workspace-size').innerText(), /[0-9] B/);
  const period = page.getByRole('combobox', { name: 'Inactivity period' });
  const automatic = page.getByRole('switch', { name: 'Automatic cleanup' });
  await period.click();
  await page.getByRole('option', { name: 'After 30 days' }).click();
  await period.getByText('After 30 days').waitFor();
  assert.equal(await automatic.isChecked(), false);
  await automatic.click();
  await page.getByRole('switch', { checked: true, name: 'Automatic cleanup' }).waitFor();
  await closeSettings();
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await button('Settings').click();
  await button('Storage').click();
  await storage.getByText(/available of/).waitFor();
  await period.getByText('After 30 days').waitFor();
  assert.equal(await automatic.isChecked(), true);
  await automatic.click();
  await page.getByRole('switch', { checked: false, name: 'Automatic cleanup' }).waitFor();
  const inspectStorage = storage.locator('summary');
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('.storage-summary details')!, '::details-content').opacity ===
      '0',
  );
  for (const open of [true, false]) {
    // Sample both directions on the page clock. Slow remote automation can
    // complete a whole transition between click() and the next request.
    const { before, after, frames } = await inspectStorage.evaluate(async (summary) => {
      const details = summary.closest('details')!;
      const before = details.getBoundingClientRect().height;
      const frames: { opacity: number; height: number }[] = [];
      const start = performance.now();
      (summary as HTMLElement).click();
      do {
        await new Promise(requestAnimationFrame);
        frames.push({
          opacity: Number(getComputedStyle(details, '::details-content').opacity),
          height: details.getBoundingClientRect().height,
        });
      } while (performance.now() - start < 380);
      return { before, after: details.getBoundingClientRect().height, frames };
    });
    assert.ok(
      frames.some(
        ({ opacity, height }) =>
          opacity > 0 && opacity < 1 && height > Math.min(before, after) && height < Math.max(before, after),
      ),
      JSON.stringify({ before, after, frames }),
    );
    assert.equal(await storage.locator('details').evaluate((el) => el.hasAttribute('open')), open);
  }
  await shot('hive-storage', page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await inspectStorage.click();
  assert.equal(await storage.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  assert.ok(await page.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await shot('hive-storage-phone', page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('Pin workspace').click();
  await button('Unpin workspace').waitFor();
  await button('Preview cleanup').click();
  await page.getByText(/Workspace is pinned/).waitFor();
  await button('Unpin workspace').click();
  await button('Pin workspace').waitFor();
  await button('Preview cleanup').click();
  await button('Confirm cleanup').waitFor();
  await shot('hive-cleanup', page);
  await button('Confirm cleanup').click();
  await page.getByLabel('Workspace path').waitFor({ state: 'detached' });
  assert.ok(!existsSync(path));
  await closeSettings();
  // Large projects measure one page at a time. Keep the UI fixture free of real paths.
  const items = Array.from({ length: 9 }, (_, i) => ({
    id: randomUUID(),
    path: 'example-' + i,
    base: '1'.repeat(40),
    pin: false,
    created: 1,
    lastUsed: 1,
  }));
  await page.route('**/api/workspaces', (route) => route.fulfill({ json: { auto: false, days: 7, items } }));
  const pages: string[][] = [];
  await page.route('**/api/storage', (route) => {
    const ids: string[] = route.request().postDataJSON().ids;
    pages.push(ids);
    return route.fulfill({
      json: {
        databaseBytes: null,
        attachmentBytes: 0,
        reusableBytes: null,
        attachmentCount: 0,
        threads: 9,
        drive: null,
        workspaces: ids.map((id) => ({ id, bytes: 1024, partial: true })),
      },
    });
  });
  await button('Settings').click();
  await button('Storage').click();
  await storage.getByText('Drive size unknown').waitFor();
  await page
    .locator('.workspace-size')
    .first()
    .getByText(/1 KiB .partial./)
    .waitFor();
  for (const [name, count] of [
    ['Next', 1],
    ['Previous', 8],
  ] as const) {
    await button(name).click();
    await page.waitForFunction((n) => document.querySelectorAll('.workspace-entry').length === n, count);
    await page
      .locator('.workspace-size')
      .first()
      .getByText(/1 KiB .partial./)
      .waitFor();
  }
  assert.deepEqual(
    pages,
    [items.slice(0, 8), items.slice(8), items.slice(0, 8)].map((batch) => batch.map((item) => item.id)),
  );
  await closeSettings();
  await page.unroute('**/api/workspaces');
  await page.unroute('**/api/storage');
  await page.getByText(/Workspace retired/).waitFor();
  assert.equal(await button('Send').count(), 0);
  // The demo doesn't request waits or appear on the board. Supply those read models
  // over two actual threads and exercise the real sleep and resume commands.
  const title = 'Prepare project files and check the shared configuration';
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const state: Snapshot = await response.json();
    const peer = state.threads.find((t) => t.id === lead)!;
    peer.title = title;
    const waiter = state.threads.find((t) => t.id === shared)!;
    if (waiter.status === 'sleeping') {
      waiter.waitFor = lead;
      waiter.reason = 'Waiting for “' + title + '” to finish';
    }
    await route.fulfill({ response, json: state });
  });
  const mine = page.locator('nav .thread-link').filter({ hasText: 'Edit project files' });
  await mine.click();
  const toolbar = page.locator('.composer .tools');
  const toolbarHeight = () => toolbar.evaluate((el) => el.clientHeight);
  const beforeWait = await toolbarHeight();
  const frames = await page.evaluateHandle(() => {
    const samples: { closing: boolean; opacity: number; inert: boolean }[] = [];
    document.addEventListener('transitionrun', (event) => {
      const slot = event.target;
      if (
        event.propertyName !== 'opacity' ||
        !(slot instanceof HTMLElement) ||
        !slot.matches('.chat-notice-slot:has(.thread-wait)')
      )
        return;
      for (const animation of slot.getAnimations()) animation.currentTime = 80;
      samples.push({
        closing: slot.hidden,
        opacity: Number(getComputedStyle(slot).opacity),
        inert: slot.inert,
      });
    });
    return samples;
  });
  // Seed a legacy sleeping thread through the service. Chat no longer offers Sleep.
  const sleeping = await page.request.post(app.origin + '/api/command', {
    headers: { origin: app.origin },
    data: { key: randomUUID(), command: { kind: 'sleep', id: shared } },
  });
  assert.equal(sleeping.status(), 200);
  const notice = page.locator('.chat-alerts .chat-notice').filter({ has: button('Continue now') });
  const peerButton = notice.getByRole('button', { name: title });
  await peerButton.waitFor();
  assert.equal(await toolbarHeight(), beforeWait);
  assert.equal(await toolbar.getByText('Sleeping').count(), 0);
  assert.equal(await notice.locator('.notice-ring').count(), 0);
  await mine.getByText('Waiting', { exact: true }).waitFor();
  await peerButton.click();
  assert.equal(new URL(page.url()).hash, '#' + lead);
  await notice.waitFor({ state: 'detached' });
  const samples = await frames.jsonValue();
  for (const closing of [false, true]) {
    assert.ok(
      samples.some((s) => s.closing === closing && s.inert === closing && s.opacity > 0 && s.opacity < 1),
    );
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mine.click();
  await peerButton.waitFor();
  for (const width of [390, 1536, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await notice.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert.equal(await notice.evaluate((el) => el.parentElement!.getAnimations().length), 0);
    assert.ok((await notice.boundingBox())!.y < (await toolbar.boundingBox())!.y);
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await shot('hive-wait', page);
  const [resume] = await Promise.all([page.waitForRequest('**/api/command'), button('Continue now').click()]);
  assert.deepEqual(resume.postDataJSON().command, { kind: 'resume', id: shared });
  assert.equal(await button('Sleep').count(), 0);
  await notice.waitFor({ state: 'detached' });

  let reads = 0;
  const fixture: Board = {
    threads: [
      { id: shared, title: 'Edit project files', busy: false, status: 'idle', workspace: 'shared' },
      {
        id: lead,
        title,
        busy: true,
        status: 'running',
        workspace: 'isolated',
        changes: {
          paths: ['File.md', 'src/components/LongComponentNameWithNoBreaks.test.tsx'],
          truncated: true,
        },
      },
    ],
    shared: { paths: ['file.md'], truncated: false },
    overlaps: [{ a: lead, b: 'shared', paths: ['file.md'] }],
  };
  await page.route('**/api/board?thread=' + shared, (route) =>
    ++reads === 1 ? route.fulfill({ status: 500, json: 'Unavailable' }) : route.fulfill({ json: fixture }),
  );
  await button('Project changes').click();
  await board.getByText(/Couldn’t load other threads/).waitFor();
  await button('Refresh changes').click();
  await board.getByText('Overlap', { exact: true }).waitFor();
  await board.getByText('File.md', { exact: true }).waitFor();
  assert.equal(reads, 2);
  const summary = board.locator('summary');
  await summary.focus();
  for (const expand of [false, true]) {
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => {
      const details = document.querySelector('.board-entry details')!;
      const opacity = Number(getComputedStyle(details, '::details-content').opacity);
      return opacity > 0 && opacity < 1;
    });
    await board
      .locator('details')
      .evaluate((el) => Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    assert.equal(await board.locator('details').evaluate((el) => el.hasAttribute('open')), expand);
  }
  await shot('hive-board', page);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await board.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot('hive-board-phone', page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await summary.click();
  assert.equal(await board.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await board.getByRole('button', { name: title }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(new URL(page.url()).hash, '#' + lead);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel('New thread', { exact: true }).click();
  for (const mode of ['Review', 'Zerg', 'Persistent']) {
    await own.click();
    await button('Chat mode · Normal').click();
    await button(mode).click();
    await folder.waitFor();
    await page.getByLabel('Message', { exact: true }).fill('Check the project folder in ' + mode);
    await send(mode.toLowerCase(), false);
    await button('New thread').click();
    await own.waitFor();
    await button('Chat mode · Normal').waitFor();
  }
  console.log(
    'Workspace browser checks passed · defaults, opt-out, all chat modes, diff, storage, retention, cleanup, waiting and file overlap',
  );
} finally {
  await browser?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

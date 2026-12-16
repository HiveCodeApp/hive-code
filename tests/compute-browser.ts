import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../apps/server/src/server.ts';

const gib = 2 ** 30;
const app = await serve({
  cwd: process.cwd(),
  db: ':memory:',
  port: 0,
  limit: 2,
  available: ['demo'],
  discover: async () => ({
    os: 'Windows',
    arch: 'x64',
    cpu: 'CPU only',
    physicalCores: 4,
    logicalCores: 8,
    memoryBytes: 16 * gib,
    gpus: [],
    graphicsStatus: 'none',
    battery: null,
    warnings: [],
  }),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (e) => {
  await app.close();
  throw e;
});
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 820 }, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.setDefaultTimeout(10000);
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  // A synthetic trusted peer is used for browser display only. The server
  // still sees just its CPU-only inventory and must hold a GPU-only request.
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.machines = [
      {
        id: 'worker',
        name: 'Studio PC',
        lastReportAt: data.render.now,
        capabilities: {
          os: 'Windows',
          arch: 'x64',
          memoryBytes: 32 * gib,
          logicalCores: 16,
          gpus: [{ name: 'NVIDIA GeForce RTX 4090', vramBytes: 24 * gib }],
          encoders: [],
        },
        activity: {
          agents: 0,
          cpuPercent: 8,
          memoryAvailable: 22 * gib,
          diskTotal: 512 * gib,
          diskAvailable: 300 * gib,
        },
      },
    ];
    await route.fulfill({ response, json: data });
  });
  await page.goto(app.origin);
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  const draft = page.getByLabel('Message', { exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await draft.fill('Explain how CUDA works.');
  await button('Task hardware · CPU').waitFor();
  await draft.fill('Run the training job on CUDA. GPU required.');
  await button('Task hardware · GPU required').click();
  await page.getByText('Studio PC', { exact: true }).waitFor();
  await page.getByText('Best fit', { exact: true }).waitFor();
  const dialog = page.getByRole('dialog', { name: 'Task hardware' });
  await dialog.screenshot({ path: join(tmpdir(), 'hive-task-hardware.png') });
  await button('Close task hardware').click();
  await button('Send').click();
  await button('Queued task hardware · GPU required').hover();
  await page.getByRole('tooltip').filter({ hasText: 'GPU required' }).waitFor();
  const current = async () => (await (await page.request.get(app.origin + '/api/state')).json()).threads[0];
  const queue = page.locator('.queue-status');
  const waiting = queue.getByRole('status').filter({ hasText: /GPU required/ });
  await waiting.waitFor();
  const queued = await current();
  assert.equal(queued.status, 'queued');
  // Start now must still respect the same item's hardware requirement.
  const started = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/command') &&
      response.request().postDataJSON().command.kind === 'startNow',
  );
  await queue.getByRole('button', { name: 'Start now' }).click();
  assert.equal((await started).status(), 200);
  await waiting.waitFor();
  assert.equal(await queue.getByText(/priority/i).count(), 0);
  const rechecked = await current();
  assert.equal(rechecked.status, 'queued');
  assert.equal(rechecked.queue[0].id, queued.queue[0].id);
  assert.equal(rechecked.queue[0].priority, undefined);
  await page.setViewportSize({ width: 390, height: 820 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button('Queued task hardware · GPU required').click();
  await dialog.waitFor();
  // Changing a queued task can remove its entire row (and the portalled
  // dialog) in a single snapshot. No background layer should paint on top.
  const layers = await page.evaluateHandle(() => {
    const captured = new Set<string>();
    const observer = new MutationObserver(() => {
      for (const el of document.querySelectorAll(
        '.composer, .queued-message, .thread-controls, .thread-row, .queue-status',
      )) {
        if (getComputedStyle(el).viewTransitionName !== 'none') captured.add(el.className);
      }
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['style'] });
    return { observer, captured };
  });
  const changed = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/command') &&
      response.request().postDataJSON().command.kind === 'setCompute',
  );
  await button('CPU only').click();
  assert.equal((await changed).status(), 200);
  await page.locator('nav .chosen [aria-label="Done"]').waitFor({ state: 'attached' });
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(
    await layers.evaluate(({ observer, captured }) => {
      observer.disconnect();
      return [...captured];
    }),
    [],
  );
  const result = await current();
  assert.equal(result.status, 'idle');
  assert.equal(result.lastCompute?.use, 'cpu');
  await draft.fill('Review the README and check the examples for missing command line arguments. '.repeat(2));
  await button('Task hardware · CPU').click();
  const position = () =>
    page
      .locator('.composer, .log, .message-field')
      .evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().toJSON()));
  const before = await position();
  await button('Require GPU').click();
  await button('Require GPU').and(page.locator('[aria-pressed=true]')).waitFor();
  assert.deepEqual(await position(), before);
  await button('CPU only').click();
  await button('CPU only').and(page.locator('[aria-pressed=true]')).waitFor();
  assert.deepEqual(await position(), before);
  await button('Require GPU').click();
  await button('Require GPU').and(page.locator('[aria-pressed=true]')).waitFor();
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await dialog.screenshot({ path: join(tmpdir(), 'hive-task-hardware-phone.png') });
  await button('Close task hardware').click();
  await page.locator('.composer').screenshot({ path: join(tmpdir(), 'hive-compute-composer.png') });
  assert.ok(await page.locator('.composer').evaluate((el) => el.scrollWidth <= el.clientWidth));
  const field = await draft.boundingBox();
  const indicator = await button('Task hardware · GPU required').boundingBox();
  assert.ok(field && indicator && field.x + field.width <= indicator.x);
  assert.ok(await page.locator('.tools').evaluate((el) => el.getBoundingClientRect().height < 45));
  assert.deepEqual(errors, []);
  await page.unrouteAll({ behavior: 'wait' });
  console.log('Task hardware passed · CPU, GPU queue, peer recommendation, explicit correction, mobile');
} finally {
  await browser.close();
  await app.close();
}

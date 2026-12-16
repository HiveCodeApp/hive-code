import { chooseOption } from './dropdown.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { serve } from '../apps/server/src/server.ts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const live = process.env.HIVE_RENDER_LIVE === '1';
const app = await serve({ cwd: process.cwd(), db: ':memory:', port: 0, limit: 1, available: ['demo'] });
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (e) => {
  await app.close();
  throw e;
});
try {
  const page = await browser.newPage({ viewport: { width: 1150, height: 840 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const session = app.createSession();
  const post = (body: unknown, authenticated = true) =>
    fetch(app.origin + '/api/render', {
      method: 'POST',
      headers: {
        origin: app.origin,
        'content-type': 'application/json',
        ...(authenticated ? { cookie: 'hive=' + session } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal((await post('start', false)).status, 401);
  assert.equal((await post({ kind: 'start', args: ['-i', 'input.mp4'] })).status, 400);
  app.setDraining(true);
  assert.equal((await post('start')).status, 409);
  app.setDraining(false);
  await page.context().addCookies([{ name: 'hive', value: session, url: app.origin }]);
  if (!live)
    await page.route('**/api/state', async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      const now = Date.now();
      const evidence = (codec: string, ms: number) => ({
        v: 1,
        measuredAt: now,
        samples: [{ codec, ms: [ms, ms, ms], bytes: 500_000 }],
      });
      const activity = {
        agents: 0,
        cpuPercent: 10,
        memoryAvailable: 8e9,
        diskTotal: 1e12,
        diskAvailable: 500e9,
      };
      json.host = { ...json.host, ...activity, sampledAt: now, memoryTotal: 16e9 };
      json.threads = [];
      json.render = { status: 'ok', latest: evidence('libx264', 2200), now, blocked: null };
      const peer = {
        name: 'Studio PC',
        id: 'studio',
        activity,
        lastReportAt: now,
        capabilities: {
          os: 'Windows',
          arch: 'x64',
          gpus: [],
          logicalCores: 12,
          encoders: ['h264_nvenc'],
          memoryBytes: 16e9,
          render: evidence('h264_nvenc', 300),
        },
      };
      json.machines = [peer, { ...peer, id: 'laptop', name: 'Laptop', activity: null }];
      await route.fulfill({ response, json });
    });
  await page.goto(app.origin);
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  await page.locator('.machine').click();
  await page.getByRole('button', { name: 'Render planner' }).click();
  const planner = page.locator('.render-planner');
  if (live) {
    await page.getByText('Run benchmark').click();
    await planner.getByText('Stop', { exact: true }).waitFor();
    assert.ok(app.hasWork());
    app.setDraining(true);
    assert.equal(app.readyToRestart(), false);
    app.setDraining(false);
    assert.equal((await post('start')).status, 409);
    assert.equal((await post('clear')).status, 409);
    await planner.getByText('Stop', { exact: true }).click();
    await planner.getByText('Benchmark cancelled.').waitFor();
    await page.getByText('Run benchmark').click();
    await planner.getByText('Median of 3 runs', { exact: false }).waitFor({ timeout: 95000 });
    console.log('Real encoder timings', await planner.locator('.encode-times').innerText());
    app.setDraining(true);
    assert.ok(app.readyToRestart());
    app.setDraining(false);
    await planner.getByText('Clear benchmark history').click();
    await planner.getByText('Run benchmark').waitFor();
    assert.equal(await planner.locator('.encode-times').count(), 0);
  } else {
    const picked = planner.locator('.encode-result strong:has([aria-label="Recommended"])');
    assert.equal(await picked.innerText(), 'This computer');
    await planner.getByText(/Waiting for a live report/).waitFor();
    await page.getByLabel('Upload (Mbps)').fill('100');
    await page.getByLabel('Download (Mbps)').fill('100');
    assert.equal(await picked.innerText(), 'Studio PC');
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1150, 390]) {
      await page.setViewportSize({ width, height: 840 });
      if (width === 390) await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
      await page
        .locator('dialog')
        .screenshot({ path: join(tmpdir(), 'hive-render-' + width + '.png'), animations: 'disabled' });
      assert.ok(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    }
    await page.getByLabel('Upload (Mbps)').fill('1');
    assert.equal(await picked.innerText(), 'This computer');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const gpu = page.getByLabel('Require GPU');
    const composer = page.locator('.composer');
    const bounds = await composer.boundingBox();
    assert.ok(bounds);
    for (const required of [true, false, true]) {
      await gpu.setChecked(required);
      assert.equal(await picked.innerText(), required ? 'Studio PC' : 'This computer');
      assert.deepEqual(await composer.boundingBox(), bounds);
      assert.equal(await composer.evaluate((el) => getComputedStyle(el).viewTransitionName), 'none');
    }
    await chooseOption(page.getByLabel('Placement'), 'local-only');
    await planner.getByText(/No verified GPU timing/).waitFor();
    assert.equal(await picked.count(), 0);
    await chooseOption(page.getByLabel('Placement'), 'studio');
    assert.equal(await picked.innerText(), 'Studio PC');
    await chooseOption(page.getByLabel('Placement'), 'laptop');
    assert.equal(await picked.count(), 0);
    await planner.getByText(/Waiting for a live report/).waitFor();
  }
  assert.deepEqual(errors, []);
  console.log('Render planner passed', live ? 'local FFmpeg' : 'interactive preview');
} finally {
  await browser.close();
  await app.close();
}

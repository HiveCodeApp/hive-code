import { checkCollapse } from './check-collapse.ts';
// Real owner UI and settings persistence over loopback. No installed
// interpreter, provider or physical accelerator is used.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-controls-'));
const shots = process.env.HIVE_M5_SHOTS;
const GiB = 1024 ** 3;
const gpu = { name: 'NVIDIA GeForce RTX 4090', driver: null, vramBytes: 24 * GiB };
let server: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
try {
  const accountRoot = join(root, 'data'),
    cwd = join(root, 'project');
  for (const folder of [accountRoot, cwd, join(cwd, '.venv')]) mkdirSync(folder, { mode: 0o700 });
  let probes = 0;
  const stamp = 'a'.repeat(64);
  const app = await serve({
    db: ':memory:',
    cwd,
    accountRoot,
    port: 0,
    limit: 2,
    available: ['demo'],
    webRoot: process.env.HIVE_TEST_WEB_ROOT,
    sampleHost: () => syntheticSample(),
    discover: async () => ({
      os: 'Windows',
      arch: 'x64',
      cpu: 'Fixture',
      physicalCores: 4,
      logicalCores: 8,
      memoryBytes: 32 * GiB,
      gpus: [gpu],
      graphicsStatus: 'detected',
      battery: null,
      warnings: [],
    }),
    sampleGpu: async () => [
      { name: gpu.name, totalBytes: gpu.vramBytes, freeBytes: 20 * GiB, utilization: 0.15 },
    ],
    desktopUse: () => ({ onBattery: false }),
    sampleUse: async () => ({ sampledAt: Date.now(), onBattery: false, batteryPercent: 82 }),
    projectStampRuntime: () => stamp,
    checkProjectRuntime: async (_cwd, _cards, signal) => {
      probes++;
      if (probes === 2)
        await new Promise<void>((end) => signal.addEventListener('abort', () => end(), { once: true }));
      return { stamp, evidence: { checkedAt: Date.now(), cards: [{ backend: 'cuda', torch: true }] } };
    },
  });
  server = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1300, height: 896 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(14000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.context().addCookies([{ name: 'hive', url: app.origin, value: app.createSession() }]);
  const state = async (): Promise<Snapshot> => (await page.request.get(app.origin + '/api/state')).json();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const screen = async (name: string) => {
    if (shots) await page.screenshot({ path: join(shots, name + '.png') });
  };
  const openSettings = async () => {
    await button('Settings').click();
    await button('Machines').click();
  };
  await page.goto(app.origin);
  await button('Try the local demo').click();
  await openSettings();
  const limits = page.getByRole('form', { name: 'Machine limits' });
  const load = limits.getByRole('spinbutton', { name: 'GPU load limit' });
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('limits battery');
  await load.waitFor();
  assert.equal(await load.inputValue(), '90');
  await load.fill('72');
  await limits.getByRole('spinbutton', { name: 'Minimum free GPU memory' }).fill('2048');
  await limits.getByRole('spinbutton', { name: 'Battery floor' }).fill('30');
  assert.equal(await limits.getByRole('spinbutton', { name: 'Worker idle time' }).count(), 0);
  assert.equal(await limits.getByRole('group', { name: 'Prefer faster workers' }).count(), 0);
  await button('Save limits').click();
  await limits.getByText('Limits saved', { exact: true }).last().waitFor();
  assert.deepEqual((await state()).hardware?.control?.limits, {
    maxGpuPercent: 72,
    minGpuFreeMiB: 2048,
    batteryFloor: 30,
  });
  await screen('limits');
  await button('Use defaults').click();
  await button('Save limits').click();
  await limits.getByText('Limits saved', { exact: true }).last().waitFor();
  assert.deepEqual((await state()).hardware?.control?.limits, {
    maxGpuPercent: 90,
    minGpuFreeMiB: 256,
    batteryFloor: 0,
  });
  await search.fill('project venv');
  await button('Check project PyTorch').click();
  assert.equal(probes, 0);
  const trust = button('Trust and run check');
  const panel = page.locator('.native-check .team-collapse').filter({ has: trust });
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  await screen('project-open');
  await button('Cancel').click();
  assert.equal(probes, 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const project = page.locator('.native-check').filter({ hasText: 'Project PyTorch' });
  const details = project.locator('.team-collapse');
  await checkCollapse(button('Check project PyTorch'), details, true, () => screen('project-mid'));
  await checkCollapse(project.getByRole('button', { name: 'Cancel', exact: true }), details, false);
  await project.locator('.setting-line button').evaluate(async (el) => {
    for (let i = 0; i < 5; i++) {
      (el as HTMLButtonElement).click();
      await new Promise(requestAnimationFrame);
    }
  });
  await trust.click();
  await project.getByText('Project PyTorch passed', { exact: true }).last().waitFor();
  assert.equal(probes, 1);
  await button('Check project PyTorch').click();
  await trust.click();
  await button('Cancel project check').click();
  await project
    .getByText(/GPU check stopped/)
    .last()
    .waitFor();
  assert.equal(probes, 2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [term, name] of [
    ['limits battery', 'limits-small'],
    ['project venv', 'project-small'],
  ]) {
    await search.fill(term);
    if (name === 'project-small') await button('Check project PyTorch').click();
    await screen(name);
    assert.ok(
      await page.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      name,
    );
  }
  await page.setViewportSize({ width: 1300, height: 896 });
  // Machine pairing through a sync folder is gone. Settings → Machines keeps local controls only.
  await search.fill('');
  for (const title of ['Paired task recovery', 'Automatic routing', 'Machine pairing']) {
    assert.equal(await page.getByRole('heading', { name: title }).count(), 0, title);
    assert.equal(await page.getByText(title, { exact: true }).count(), 0, title);
  }
  await page.getByRole('dialog', { name: 'Settings' }).getByText('This computer', { exact: true }).click();
  await page
    .getByText(/logical processors/)
    .first()
    .waitFor();
  assert.equal(await page.getByText('Paired tasks', { exact: true }).count(), 0);
  assert.equal(await button('Video trial').count(), 0);
  await button('Close machine panel').click();
  if (await button('Close settings').isVisible()) await button('Close settings').click();
  const draft = page.getByLabel('Message', { exact: true });
  await draft.fill('Build the app');
  assert.equal(await button('Keep here').count(), 0);
  await button('Task hardware · CPU').click();
  const dialog = page.getByRole('dialog', { name: 'Task hardware' });
  await dialog.getByText('This computer', { exact: true }).waitFor();
  assert.equal(await dialog.getByText(/Send to/).count(), 0);
  await button('Close task hardware').click();
  assert.equal(await draft.inputValue(), 'Build the app');
  assert.deepEqual(errors, []);
  console.log('Machine settings passed · consent, motion, limits, local machine activity and task hardware');
} finally {
  await browser?.close();
  await server?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

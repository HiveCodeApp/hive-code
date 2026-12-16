import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Locator, type Page } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { demo } from '../packages/core/src/demo.ts';
import type { Library } from '../packages/extensions/src/api.ts';
import { parseManifest } from '../packages/extensions/src/manifest.ts';
import { signManifest } from '../packages/extensions/src/verification.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';

const key = generateKeyPairSync('ed25519').privateKey;
const secret = randomUUID();
await using project = await mkdtempDisposable(join(tmpdir(), 'hive-extension-revision-'));
const app = await serve({
  secret,
  port: 0,
  cwd: project.path,
  db: ':memory:',
  limit: 2,
  available: ['demo'],
  simulation: demo(1),
  sampleHost: () => syntheticSample(),
  sampleGpu: async () => [],
  discover: async () => basicInventory(),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const sign = (version: string, activity: boolean) =>
  signManifest(
    parseManifest({
      api: 1,
      id: 'lab.seasons',
      name: 'Season Pairs',
      author: 'Test Lab',
      version,
      summary: 'Match the four seasons.',
      kind: 'game',
      permissions: activity ? ['activity'] : [],
      game: { template: 'pairs', pairs: 4, palette: 'mint', seed: 5 },
    }),
    key,
  );

async function library(page: Page) {
  await button(page, 'Settings').click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await button(settings, 'Extensions').click();
  const item = settings.getByRole('group', { name: 'Season Pairs', exact: true });
  const upload = async (manifest: unknown) => {
    await settings.getByRole('button', { name: 'Install file', disabled: false }).waitFor();
    await settings.locator('input[type=file][aria-label="Choose extension file"]').setInputFiles({
      name: 'seasons.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(manifest)),
    });
  };
  return { settings, item, upload };
}

try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  context.setDefaultTimeout(10000);
  const changes: string[] = [];
  const errors: string[] = [];
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  context.on('request', (req) => {
    if (req.method() === 'POST' && req.url() === app.origin + '/api/extensions')
      changes.push(req.postDataJSON().kind);
  });
  const page = await context.newPage();
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button(page, 'Unlock workspace').click();
  await button(page, 'Try the local demo').click();
  const { settings, item, upload } = await library(page);

  // A second choice invalidates the first review even when signature verification fails.
  const original = sign('1.0.0', false);
  await upload(original);
  await button(settings, 'Install').waitFor();
  await upload({ ...original, name: 'Tampered' });
  await settings.getByText(/Choose a compatible Hive API/).waitFor();
  await settings.getByRole('group', { name: 'Review package' }).waitFor({ state: 'detached' });
  assert.equal(await button(settings, 'Install').count(), 0);
  assert.deepEqual(changes, []);

  await upload(original);
  await button(settings, 'Install').click();
  await item.getByRole('switch').click();
  await item.getByRole('switch', { checked: true }).waitFor();
  await upload(sign('1.1.0', true));
  await settings.getByText(/New access requested/).waitFor();
  await button(settings, 'Install update').click();
  await item.getByText('Test Lab · Signed · v1.1.0').waitFor();
  await item.getByRole('switch', { checked: false, disabled: false }).waitFor();

  const otherPage = await context.newPage();
  await otherPage.goto(app.origin);
  const peer = await library(otherPage);
  await peer.item.waitFor();
  async function checkDecision(action: string, confirm: string, change: () => Promise<void>) {
    await button(item, action).click();
    // Keep the actual control. A locator could resolve to a new confirmation after refresh.
    const control = await button(item, confirm).elementHandle();
    assert.ok(await control.evaluate((el) => !el.closest('[inert]')));
    await change();
    // A refresh can fold the whole row. Even a queued click on the old node must do nothing.
    await control.evaluate((el) => (el as HTMLButtonElement).click());
    await control.dispose();
    const summary = button(item, 'Season Pairs');
    if ((await summary.getAttribute('aria-expanded')) === 'false') await summary.click();
    await button(item, 'Roll back to 1.1.0').waitFor();
    const active = await item
      .getByRole('button', { name: /^Confirm / })
      .evaluateAll((buttons) => buttons.some((el) => !el.closest('[inert]')));
    assert.equal(active, false, confirm + ' survived a library change');
  }

  await checkDecision('Roll back to 1.0.0', 'Confirm rollback', async () => {
    await peer.upload(sign('1.2.0', true));
    await button(peer.settings, 'Install update').click();
    await item.getByText('Test Lab · Signed · v1.2.0').waitFor();
    await item.getByRole('switch', { disabled: false }).waitFor();
  });
  await checkDecision('Uninstall', 'Confirm uninstall', async () => {
    await button(peer.item, 'Allow and enable').click();
    await item.getByRole('switch', { checked: true, disabled: false }).waitFor();
  });
  const saved: Library = await page.evaluate(async () => (await fetch('/api/extensions')).json());
  const installed = saved.entries.find((entry) => entry.manifest.id === original.id);
  assert.ok(installed);
  assert.equal(installed.manifest.version, '1.2.0');
  assert.equal(installed.previous?.version, '1.1.0');
  assert.deepEqual(installed.grants, ['activity']);
  assert.deepEqual(changes, ['install', 'enable', 'update', 'update', 'enable']);

  await settings.getByRole('searchbox', { name: 'Search settings' }).fill('parallel planner');
  await settings.getByRole('button', { name: 'Workloads', pressed: true }).waitFor();
  await settings.getByRole('switch', { name: 'Parallel planner' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Package replacement, two-tab confirmation expiry and planner search passed.');
} finally {
  await browser.close();
  await app.close();
}

// Keep the owner tab alive while replacing the actual service on its origin.
// Never reload the page until the owner explicitly discards the old drafts.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

async function restart(browser: Browser, change: 'same' | 'project' | 'owner') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(20000);
  const root = mkdtempSync(join(tmpdir(), 'hive-draft-restart-'));
  const original = join(root, 'original');
  const other = join(root, 'other');
  const originalSecret = randomUUID();
  let secret = originalSecret;
  const start = (cwd: string, port = 0) =>
    serve({
      secret,
      cwd,
      db: join(cwd, 'project.sqlite'),
      port,
      limit: 1,
      available: ['demo'],
      simulation: demo(8),
      sampleGpu: async () => [],
      sampleHost: () => syntheticSample(),
      discover: async () => {
        throw Error('Offline fixture');
      },
    });
  let service: Awaited<ReturnType<typeof start>> | undefined;
  try {
    mkdirSync(original);
    mkdirSync(other);
    service = await start(original);
    const { origin } = service;
    const port = Number(new URL(origin).port);
    const title = 'Original private chat';
    const follow = 'Unconfirmed notes for this chat';
    const fresh = 'Unsent draft for a new task';
    const filename = 'private-attachment.txt';
    const contents = 'Synthetic private attachment contents';
    const markers = [title, follow, fresh, filename, contents, Buffer.from(contents).toString('base64')];
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const message = page.getByLabel('Message', { exact: true });
    const done = page.locator('nav .chosen [aria-label="Done"]');
    const access = page.getByLabel('Access key');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.name));
    async function unlock() {
      await access.waitFor();
      // Keep the generated key out of locator action logs on timeouts.
      await access.evaluate((input: HTMLInputElement, value) => {
        input.value = value;
      }, secret);
      await button('Unlock workspace').click();
    }
    async function hiddenDrafts() {
      const text = await page.locator('body').innerText();
      assert.ok(!markers.some((s) => text.includes(s)), 'Exposed private content before owner continuity');
      assert.equal(await page.locator('textarea, [contenteditable=true]').count(), 0);
      assert.ok(await message.isHidden());
    }

    let commands = 0;
    let pendingKey = '';
    let repeatedKey = true;
    let restarted = false;
    let lookups = 0;
    let unsafeLookup = false;
    page.on('request', (request) => {
      if (request.method() !== 'POST') return;
      if (request.url() === origin + '/api/command') commands++;
      if (!restarted || request.url() !== origin + '/api/recovery') return;
      lookups++;
      const body = request.postData() ?? '';
      const { keys } = request.postDataJSON();
      if (!Array.isArray(keys) || keys.length || [pendingKey, ...markers].some((s) => body.includes(s)))
        unsafeLookup = true;
    });
    await page.goto(origin);
    await unlock();
    await button('Try the local demo').click();
    await message.fill(title);
    await button('Send').click();
    await done.waitFor();
    assert.equal(service.threads().length, 1);

    // Lose both attempts before commit. There must be a real outstanding key
    // in this tab for the cross-service receipt isolation check to matter.
    await page.route(
      origin + '/api/command',
      async (route) => {
        const { key } = route.request().postDataJSON();
        if (!pendingKey) pendingKey = key;
        if (key !== pendingKey) repeatedKey = false;
        await route.abort('failed');
      },
      { times: 2 },
    );
    await message.fill(follow);
    await button('Send').click();
    await page
      .getByText(/Delivery unconfirmed/i)
      .first()
      .waitFor();
    assert.ok(pendingKey && repeatedKey);
    assert.equal(commands, 3);
    await page.waitForFunction(() => {
      const saved = sessionStorage.getItem('hive.composer.v1');
      return saved && JSON.parse(saved).keys.length === 1;
    });
    await button('New thread').click();
    await page.getByText('See a streamed reply', { exact: true }).waitFor();
    await message.fill(fresh);
    await message.press('End');
    await page.locator('.composer input[type=file]').setInputFiles({
      name: filename,
      mimeType: 'text/plain',
      buffer: Buffer.from(contents),
    });
    await button('Remove ' + filename).waitFor();

    restarted = true;
    await service.close();
    service = undefined;
    if (change === 'owner') secret = randomUUID();
    service = await start(change === 'project' ? other : original, port);
    assert.equal(service.origin, origin);
    await access.waitFor();
    await hiddenDrafts();
    await unlock();
    if (change !== 'same') {
      await page.getByRole('heading', { name: 'Workspace changed', exact: true }).waitFor();
      await hiddenDrafts();
      assert.equal(service.threads().length, change === 'project' ? 0 : 1);
      assert.equal(commands, 3);
      assert.ok(lookups > 0 && !unsafeLookup);
      // Returning to the original project must still require authentication.
      await service.close();
      service = undefined;
      secret = originalSecret;
      service = await start(original, port);
      assert.equal(service.origin, origin);
      lookups = 0;
      await button('Check again').click();
      await access.waitFor();
      await hiddenDrafts();
      await unlock();
    }
    await page.getByRole('heading', { name: 'Hive restarted', exact: true }).waitFor();
    assert.ok(lookups > 0 && !unsafeLookup);
    assert.equal(commands, 3);
    assert.equal(service.threads().length, 1);
    const fields = page.getByLabel(/Unsent message [12]/);
    await fields.nth(1).waitFor();
    const texts = await fields.evaluateAll((nodes) =>
      nodes.map((node) => (node instanceof HTMLTextAreaElement && node.readOnly ? node.value : '')),
    );
    assert.equal(texts.length, 2);
    assert.ok(texts.includes(follow) && texts.some((text) => text.includes(fresh)));
    const visible = [await page.locator('body').innerText(), ...texts].join('\n');
    assert.ok(
      ![title, filename, contents, Buffer.from(contents).toString('base64')].some((s) => visible.includes(s)),
    );
    assert.ok(await message.isHidden());
    assert.ok(await button('Send').isHidden());

    async function reopen(discard: boolean) {
      const dialogType = page.waitForEvent('dialog').then(async (dialog) => {
        if (discard) await dialog.accept();
        else await dialog.dismiss();
        return dialog.type();
      });
      await button('Reopen workspace').click();
      assert.equal(await dialogType, 'confirm');
    }
    await reopen(false);
    assert.equal(await fields.count(), 2);
    await reopen(true);
    await message.waitFor();
    assert.equal(await message.inputValue(), '');
    assert.equal(await page.locator('.attachment-chip').count(), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hive.composer.v1') === null), true);
    await page.locator('nav .thread-link').filter({ hasText: title }).click();
    await done.waitFor();
    assert.equal(await message.inputValue(), '');
    assert.equal(commands, 3, 'Replacing the service must never submit or retry a draft');
    assert.equal(unsafeLookup, false, 'An old receipt or draft reached the replacement service');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    await service?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  }
}

const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  await restart(browser, 'same');
  await restart(browser, 'project');
  await restart(browser, 'owner');
  console.log('Draft privacy and owner recovery after a service restart passed');
} finally {
  await browser.close();
}

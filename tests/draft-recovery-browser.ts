// Exercise the owner tab against a real loopback service. Delay snapshots
// and drop command replies. Recovery reads always reach the actual service.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { chooseOption } from './dropdown.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-reload-'));
const secret = randomUUID();
const app = await serve({
  secret,
  cwd,
  db: join(cwd, 'project.sqlite'),
  port: 0,
  limit: 1,
  available: ['demo'],
  simulation: demo(8),
  sampleGpu: async () => [],
  sampleHost: () => syntheticSample(),
  discover: async () => {
    throw Error('Offline fixture');
  },
});
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const send = button('Send');
  const done = page.locator('nav .chosen [aria-label="Done"]');
  const draftIs = (expected: string) =>
    page.waitForFunction(
      (value) =>
        document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.value === value,
      expected,
    );
  async function unlock() {
    await page.getByLabel('Access key').fill(secret);
    await button('Unlock workspace').click();
  }
  // Web Crypto finishes asynchronously. Wait for the encrypted write itself
  // instead of racing a reload against a guessed delay.
  async function checkpoint(update: () => Promise<void>) {
    const previous = await page.evaluate(() => sessionStorage.getItem('hive.composer.v1'));
    await update();
    await page.waitForFunction((before) => {
      const current = sessionStorage.getItem('hive.composer.v1');
      return current !== null && current !== before;
    }, previous);
  }
  async function privateStorage(...samples: string[]) {
    const exposed = await page.evaluate((markers) => {
      const storage = JSON.stringify([localStorage, sessionStorage]);
      return markers.some((s) => storage.includes(s));
    }, samples);
    assert.equal(exposed, false, 'Neither browser storage area should contain plaintext drafts or files');
  }
  let delivery: 'normal' | 'before' | 'after' | 'invalid' = 'normal';
  const keys: string[] = [];
  const committed: string[] = [];
  await page.route(app.origin + '/api/command', async (route) => {
    const { key } = route.request().postDataJSON();
    keys.push(key);
    if (delivery === 'normal') return route.continue();
    if (delivery === 'invalid')
      return route.fulfill({ status: 400, json: 'Fixture refused the changed request.' });
    if (delivery === 'after') {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      committed.push(await response.json());
    }
    await route.abort('failed');
  });

  await page.goto(app.origin);
  await unlock();
  await button('Try the local demo').click();
  await message.fill('Seed chat');
  await send.click();
  await done.waitFor();
  const [seed] = app.threads();

  // Keep separate controls on two drafts. Clear the session before reload so
  // neither text can appear before the user unlocks the workspace again.
  const follow = 'Only this chat should receive these notes';
  const fresh = 'Save this for tomorrow';
  await button('Chat mode · Normal').click();
  await button('Review').click();
  await checkpoint(() => message.fill(follow));
  await button('New thread').click();
  await checkpoint(() => message.fill(fresh));
  await button('Schedule').click();
  await button('Tomorrow').click();
  const repeat = page.getByRole('combobox', { name: 'Repeat' });
  await chooseOption(repeat, 'daily');
  await checkpoint(() => button('Set schedule').click());
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.locator('nav .thread-link').filter({ hasText: 'Seed chat' }).click();
  await draftIs(follow);
  await privateStorage(follow, fresh);
  await page.context().clearCookies();
  await page.reload();
  await page.getByLabel('Access key').waitFor();
  assert.ok(await message.isHidden());
  const locked = await page.locator('body').innerText();
  assert.ok(!locked.includes(fresh) && !locked.includes(follow));
  await unlock();
  await draftIs(follow);
  await button('Chat mode · Review').waitFor();
  assert.equal(new URL(page.url()).hash, '#' + seed.id);
  await button('Turn off Review').click();
  await message.fill('');
  await page.locator('nav .thread-draft').click();
  await draftIs(fresh);
  await button('Schedule').click();
  await button('Remove schedule').waitFor();
  assert.equal(await repeat.getAttribute('value'), 'daily');
  await button('Remove schedule').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(keys.length, 1, 'Reload or unlock submitted an unsent draft');

  // Both POSTs committed under the same key. Once the page reloads, only
  // a read may be used to discover and open that already-created chat.
  const lost = 'Commit exactly once despite two dropped replies';
  await checkpoint(() => message.fill(lost));
  delivery = 'after';
  await checkpoint(() => send.click());
  const unconfirmed = page.getByText(/Delivery unconfirmed/i).first();
  await unconfirmed.waitFor();
  assert.equal(keys.length, 3);
  assert.ok(keys[1] && keys[1] === keys[2]);
  assert.equal(committed.length, 2);
  assert.ok(committed[0] && committed[0] === committed[1]);
  await privateStorage(lost);
  delivery = 'normal';
  await page.reload();
  await page.waitForURL(app.origin + '/#' + committed[0]);
  await done.waitFor();
  assert.equal(app.threads().length, 2);
  assert.equal(
    app
      .threads()
      .flatMap((t) => t.messages)
      .filter((m) => m.text === lost).length,
    1,
  );
  await button('New thread').click();
  await draftIs('');
  assert.equal(keys.length, 3, 'Receipt reconciliation replayed the command');

  // Neither POST reached the service. Absence of a receipt cannot prove a
  // request is no longer in flight. Retry only at the user's initiative.
  const retry = 'Try this task again with its original key';
  await checkpoint(() => message.fill(retry));
  delivery = 'before';
  await checkpoint(() => send.click());
  await unconfirmed.waitFor();
  assert.equal(keys.length, 5);
  assert.ok(keys[3] && keys[3] === keys[4] && keys[3] !== keys[2]);
  delivery = 'normal';
  await page.reload();
  await draftIs(retry);
  assert.equal(keys.length, 5);
  assert.equal(app.threads().length, 2);
  await send.click();
  await done.waitFor();
  assert.equal(keys.length, 6);
  assert.equal(keys[5], keys[3]);
  assert.equal(app.threads().length, 3);

  // No browser File survives reload. An old marker must not silently turn
  // into a text-only submission, including through the Enter shortcut.
  const withFile = 'Read the attached test notes';
  const contents = 'Synthetic private attachment bytes';
  const picker = page.locator('.composer input[type=file]');
  await checkpoint(() => message.fill(withFile));
  await message.press('End');
  await checkpoint(() =>
    picker.setInputFiles({
      name: 'fixture.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(contents),
    }),
  );
  await button('Remove fixture.txt').waitFor();
  await privateStorage(withFile, contents, Buffer.from(contents).toString('base64'));
  await page.reload();
  const reviewed = button('Review complete');
  await reviewed.waitFor();
  assert.match(await page.locator('.chat-alerts').innerText(), /attachments were removed/i);
  assert.ok((await message.inputValue()).includes(withFile));
  assert.doesNotMatch(await message.inputValue(), /\[File 1\]/);
  assert.equal(await page.locator('.attachment-chip').count(), 0);
  assert.equal(await picker.evaluate((input: HTMLInputElement) => input.files?.length), 0);
  assert.ok(await send.isDisabled());
  await message.press('Enter');
  await reviewed.click();
  await reviewed.waitFor({ state: 'hidden' });
  assert.ok(await send.isEnabled());
  assert.equal(keys.length, 6);
  await message.fill('');

  // The earlier create committed but neither response arrived. The same
  // text in another mode must not silently become a second delivery.
  await button('New thread').click();
  const changed = 'Confirm the earlier version before sending again';
  await message.fill(changed);
  delivery = 'after';
  await send.click();
  await unconfirmed.waitFor();
  assert.equal(keys.length, 8);
  await button('Chat mode · Normal').click();
  await button('Review').click();
  // A changed request can be rejected before it reaches receipt lookup.
  // The next attempt still needs the key of the original committed send.
  delivery = 'invalid';
  await send.click();
  await page.getByText('Fixture refused the changed request.').first().waitFor();
  assert.equal(keys[6], keys[8]);
  delivery = 'normal';
  await send.click();
  await page
    .getByText(/earlier message was delivered/i)
    .first()
    .waitFor();
  assert.equal(await message.inputValue(), changed);
  assert.ok(await send.isDisabled());
  await message.press('Enter');
  assert.equal(keys.length, 10);
  assert.equal(keys[6], keys[9]);
  assert.equal(app.threads().length, 4);
  await reviewed.click();
  await message.fill('');
  await page.waitForFunction(() => sessionStorage.getItem('hive.composer.v1') === null);

  // A property inherited from Object.prototype must never become a draft.
  await page.evaluate(() => history.replaceState(null, '', '#constructor'));
  await page.reload();
  await page.getByText('This thread is unavailable. Choose another thread or start a new one.').waitFor();
  await draftIs('');
  await message.fill('Never create a chat for a broken link');
  await message.press('Enter');
  assert.ok(await send.isDisabled());
  assert.equal(keys.length, 10);
  await message.fill('');

  // The create receipt can open the editor before its first thread snapshot.
  // No extra keystroke or navigation should be necessary to save this draft.
  await button('New thread').click();
  await button('Chat mode · Normal').waitFor();
  await checkpoint(() => message.fill('Open this chat before its snapshot arrives'));
  const early = 'A follow-up written while the chat is loading';
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stateURL = app.origin + '/api/state';
  await page.route(stateURL, async (route) => {
    await held;
    await route.continue();
  });
  let id: string;
  try {
    const [response] = await Promise.all([page.waitForResponse(app.origin + '/api/command'), send.click()]);
    assert.equal(response.status(), 200);
    id = await response.json();
    await page.waitForURL(app.origin + '/#' + id);
    await draftIs('');
    await page.waitForFunction(() => sessionStorage.getItem('hive.composer.v1') === null);
    await message.fill(early);
    assert.equal(await page.locator('[data-thread-id="' + id + '"]').count(), 0);
    assert.ok(await send.isDisabled());
  } finally {
    release();
    await page.unroute(stateURL);
  }
  await done.waitFor();
  await page.waitForFunction(() => sessionStorage.getItem('hive.composer.v1') !== null);
  await privateStorage(early);
  const beforeRetry = keys.length;
  await page.reload();
  await done.waitFor();
  await draftIs(early);
  assert.equal(new URL(page.url()).hash, '#' + id);
  assert.equal(keys.length, beforeRetry, 'Reload submitted the early follow-up');

  // The command commits and auto-settles before a manual retry. Replaying
  // the receipt produces no new activity or move back to Working.
  const preference = await page.request.post(app.origin + '/api/auto-settle', {
    headers: { origin: app.origin },
    data: { enabled: true, minutes: 0 },
  });
  assert.equal(preference.status(), 200);
  const row = page.locator('nav .thread-row[data-thread-id="' + id + '"]');
  delivery = 'after';
  await send.click();
  await unconfirmed.waitFor();
  await row.locator('.chosen').waitFor();
  await page.locator('nav [data-status="settled"] .chosen').waitFor();
  assert.equal(keys.length, beforeRetry + 2);
  delivery = 'normal';
  await send.click();
  await draftIs('');
  assert.equal(keys.length, beforeRetry + 3);
  assert.ok(keys.slice(beforeRetry).every((key) => key === keys[beforeRetry]));
  const thread = app.threads().find((t) => t.id === id)!;
  assert.equal(thread.messages.filter((m) => m.role === 'user' && m.text === early).length, 1);
  assert.equal(thread.settled, true);
  await row.hover();
  await row.getByRole('button', { name: 'Move to Working' }).click();
  await page.locator('nav #working-threads [data-thread-id="' + id + '"]').waitFor();
  assert.deepEqual(issues, []);
  console.log(
    'Owner reload passed for locked drafts, receipts, early follow-ups, settled retries and attachments.',
  );
} finally {
  await browser?.close();
  await app.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDialog, ownerBrowser, shot } from './owner-browser.ts';
import { secretAction, type SecretRequest } from '../packages/contracts/src/secrets.ts';

await ownerBrowser(async (page, origin, unlock) => {
  const value = randomUUID();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const key = page.getByLabel('WEATHER_KEY', { exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const request: SecretRequest = {
    id: randomUUID(),
    action: { kind: 'command', command: 'node scripts/forecast.js --city Oslo' },
    keys: [
      {
        name: 'WEATHER_KEY',
        label: 'Weather service',
        reason: 'Check the forecast for the trip planner.',
        saved: false,
      },
    ],
  };
  const child = randomUUID();
  let swarm = false;
  let declined = false;
  let withdrawn = false;
  let saved = false;
  let leaked = false;
  let answers = 0;
  let protection = 'file';
  page.on('request', (r) => {
    if (
      (r.url() + JSON.stringify(r.headers())).includes(value) ||
      (r.postData()?.includes(value) && !(r.url() === origin + '/api/secrets' && r.method() === 'POST'))
    )
      leaked = true;
  });
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const state = await response.json();
    state.machine = 'Studio';
    state.project = '/projects/Atlas';
    for (const t of state.threads) {
      delete t.approval;
      if (!withdrawn) t.secretRequest = request;
    }
    if (swarm && state.threads.length) {
      const lead = state.threads[0];
      delete lead.secretRequest;
      state.threads.push({
        ...lead,
        id: child,
        parent: lead.id,
        children: [],
        swarmWorker: true,
        messages: [],
        reuseMessages: undefined,
        secretRequest: request,
      });
      lead.children = [child];
    }
    await route.fulfill({ response, json: state });
  });
  await page.route('**/api/secrets', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: { protection, saved: saved ? [{ name: 'WEATHER_KEY', savedAt: Date.now() }] : [] },
      });
    const action = secretAction.parse(route.request().postDataJSON());
    if (action.kind === 'answer') {
      assert.ok(action.values.WEATHER_KEY === value);
      assert.deepEqual(action.save, ['WEATHER_KEY']);
      answers++;
      saved = true;
    } else if (action.kind === 'forget') saved = false;
    else {
      assert.equal(action.thread, child);
      declined = true;
    }
    return route.fulfill({ json: true });
  });
  await page.goto(origin);
  await unlock();
  await message.fill('/approval');
  await button('Send').click();
  await button('Review keys').waitFor();
  await message.fill('sk-proj-' + 'x1'.repeat(18));
  await button('Clear draft').click();
  assert.equal(await message.inputValue(), '');
  await shot(page, 'request');
  await openDialog(page, button('Review keys'), 'keys-midway');
  const save = page.getByLabel('Save for this project');
  await save.waitFor();
  assert.equal(await save.isChecked(), false);
  await shot(page, 'keys');
  assert.ok(await key.evaluate((el) => el.clientWidth > 100));
  await key.fill(value);
  assert.equal(await key.getAttribute('type'), 'password');
  await button('Show').click();
  assert.equal(await key.getAttribute('type'), 'text');
  await page.keyboard.press('Escape');
  await key.waitFor({ state: 'detached' });
  await button('Review keys').click();
  assert.equal(await key.inputValue(), '');
  await key.fill(value);
  await save.check();
  await button('Run with key').click();
  await key.waitFor({ state: 'detached' });
  assert.equal(answers, 1);
  await button('Settings').click();
  await button('Project context').click();
  await button('Forget WEATHER_KEY').waitFor();
  await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  await shot(page, 'saved-keys');
  await button('Forget WEATHER_KEY').click();
  await button('Forget WEATHER_KEY').waitFor({ state: 'detached' });
  assert.equal(saved, false);
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  protection = 'none';
  request.action = { kind: 'file', file: '.env' };
  request.keys[0].saved = true;
  request.keys[0].reason = '[Read this](https://example.com) <strong>Test</strong>';
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.getByText(request.keys[0].reason, { exact: true }).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await button('Review keys').click();
  await button('Save to .env').waitFor();
  await button('Replace').click();
  assert.ok(await key.evaluate((el) => document.activeElement === el));
  assert.ok(await save.isHidden());
  assert.equal(await page.locator('dialog a').count(), 0);
  await shot(page, 'keys-mobile');
  await key.fill(value);
  withdrawn = true;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await key.waitFor({ state: 'detached' });
  await page.getByText('The agent no longer needs these keys.').waitFor();
  swarm = true;
  await message.fill('Working draft');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.getByText(/Team member requesting/).waitFor();
  assert.ok(await message.evaluate((el) => document.activeElement === el));
  await button('Review keys').click();
  await button('Decline').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.ok(declined);
  const clean = await page.evaluate(async (marker) => {
    if (JSON.stringify([localStorage, sessionStorage, location.href, history.state]).includes(marker))
      return false;
    for (const info of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(info.name!);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject();
      });
      for (const store of db.objectStoreNames) {
        const table = db.transaction(store).objectStore(store);
        const rows = await Promise.all(
          [table.getAll(), table.getAllKeys()].map(
            (req) =>
              new Promise((resolve, reject) => {
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject();
              }),
          ),
        );
        if (JSON.stringify(rows).includes(marker)) return false;
      }
      db.close();
    }
    return true;
  }, value);
  assert.ok(clean && !leaked);
});

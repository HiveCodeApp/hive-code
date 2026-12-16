import { chooseOption } from './dropdown.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../apps/server/src/server.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-specialist-'));
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const app = await serve({
    db: join(root, 'project.sqlite'),
    cwd: root,
    port: 0,
    limit: 1,
    available: ['demo'],
    discover: async () => {
      throw Error('offline');
    },
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1160, height: 840 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(13000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.name));
    const endpoint = app.origin + '/api/specialist';
    assert.equal((await fetch(endpoint)).status, 401);
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const search = page.getByRole('searchbox', { name: 'Search settings' });
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const fields = page.getByRole('group', { name: 'Project specialist' });
    const name = fields.getByLabel('Specialist name');
    const instructions = fields.getByLabel('Instructions', { exact: true });
    const memory = fields.getByLabel('Saved decision', { exact: true });
    const toggle = fields.getByRole('switch');
    const decision = 'Use the fixture runner for local tests.';
    await page.goto(app.origin);
    await button('Try the local demo').click();
    await button('Settings').click();
    await button('Project context').click();
    await fields.scrollIntoViewIfNeeded();
    await name.fill('Test reviewer');
    await instructions.fill('Point out untested behavior and suggest a focused check.');
    await memory.fill('password=fixture');
    await toggle.click();
    await button('Save specialist').click();
    await fields.getByText(/remove any credentials/).waitFor();
    await memory.fill(decision);
    await search.fill('threads');
    assert.equal(await fields.isVisible(), false);
    await search.fill('specialist decision');
    assert.equal(await memory.inputValue(), decision);
    await button('Save specialist').click();
    await fields.getByText('Specialist saved').waitFor();
    assert.equal(await fields.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    await settings.screenshot({ path: join(tmpdir(), 'hive-specialist.png') });
    await name.fill('Unsaved draft');
    await button('Reload specialist').click();
    assert.equal(await name.inputValue(), 'Unsaved draft');
    await button('Discard changes and reload').click();
    await fields.getByText('Version 1').waitFor();
    assert.equal(await name.inputValue(), 'Test reviewer');
    const saved = await (await page.request.get(endpoint)).json();
    assert.equal(saved.decision, decision);
    assert.equal(saved.version, 1);
    const stale = await page.request.post(endpoint, {
      headers: { origin: app.origin },
      data: {
        version: 0,
        name: 'Old',
        instructions: 'Stale',
        decision: '',
        enabled: false,
      },
    });
    assert.equal(stale.status(), 409);
    assert.equal(
      (await (await page.request.get(app.origin + '/api/state')).text()).includes(decision),
      false,
    );
    await button('Close settings').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Threads').click();
    await button('Settings').click();
    await chooseOption(page.getByLabel('Settings category'), 'Project context');
    await search.fill('specialist');
    await button('Forget').waitFor();
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLInputElement>('.specialist input[type="text"]')?.value === 'Test reviewer',
    );
    assert.equal(await memory.inputValue(), decision);
    assert.ok(await toggle.isChecked());
    assert.ok(await fields.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await settings.screenshot({ path: join(tmpdir(), 'hive-specialist-phone.png') });
    await toggle.click();
    await button('Save specialist').click();
    await fields.getByText('Specialist saved').waitFor();
    assert.equal((await (await page.request.get(endpoint)).json()).enabled, false);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addStyleTag({ content: '.specialist .runtime-copy > span { animation-duration: 800ms; }' });
    await button('Forget').click();
    await page.waitForFunction(() => {
      const nodes = Array.from(document.querySelectorAll('.specialist button .runtime-copy > span'));
      return (
        nodes.length === 2 &&
        nodes.every((n) => +getComputedStyle(n).opacity > 0 && +getComputedStyle(n).opacity < 1)
      );
    });
    await button('Confirm forget').click();
    await fields.getByText('Specialist forgotten').waitFor();
    assert.equal(await memory.inputValue(), '');
    assert.equal(await name.inputValue(), '');
    const gone = await (await page.request.get(endpoint)).json();
    assert.equal(gone.version, 3);
    assert.equal(gone.decision, '');
    assert.equal(gone.enabled, false);
    assert.deepEqual(errors, []);
    console.log(
      'Project specialist passed · settings, privacy, stale edits, mobile, motion, disable and forget',
    );
  } finally {
    await app.close();
  }
} finally {
  await browser.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

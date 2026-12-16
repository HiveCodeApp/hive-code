import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { chooseOption } from './dropdown.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-library-'));
let app: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  app = await serve({ cwd: root, db: join(root, 'project.sqlite'), port: 0, limit: 2, available: ['demo'] });
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1240, height: 840 } });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { origin } = app;
  const endpoint = origin + '/api/agent-library';
  assert.equal((await fetch(endpoint)).status, 401);
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: origin }]);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const combo = (name: string) => page.getByRole('combobox', { name, exact: true });
  const input = (name: string) => page.getByRole('textbox', { name, exact: true });
  const library = page.getByRole('group', { name: 'Agent library' });
  const role = 'Failure paths',
    focus = 'Check error handling, recovery and retries.';
  const assignment = input('Assignment');
  const editRole = async (name: string, body: string) => {
    await input('Role name').fill(name);
    await assignment.fill(body);
    await button('Save role').click();
  };
  const close = async () => {
    await button('Close settings').click();
    await library.waitFor({ state: 'detached' });
  };
  const read = async () => (await page.request.get(endpoint)).json();
  const roles = [{ name: role, focus }];
  assert.deepEqual(await read(), { version: 0, roles: [] });
  assert.equal((await page.request.post(endpoint, { data: { version: 0, roles } })).status(), 403);
  // Real settings API, fake catalog and outgoing turns. No account is accessed.
  const account = { id: randomUUID(), provider: 'codex', label: 'Test', connected: true, verified: true };
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    if (!res.ok()) return route.fulfill({ response: res });
    await route.fulfill({
      json: {
        ...(await res.json()),
        installed: ['demo', 'codex'],
        checkingAccounts: false,
        accounts: [account],
      },
    });
  });
  await page.route('**/api/accounts', (route) =>
    route.fulfill({ json: [{ id: 'test-model', name: 'Test model' }] }),
  );
  await page.route('**/api/command', (route) => route.fulfill({ json: randomUUID() }));
  await page.goto(origin);
  const context = combo('Project context for this chat');
  await context.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await input('Message').fill('Build this project');
  await page.locator('.tools .task-hardware').waitFor();
  await context.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(tmpdir(), 'hive-context-phone.png'), animations: 'disabled' });
  const layout = await context.evaluate((control) => {
    const book = control.getBoundingClientRect();
    const gpu = document.querySelector('.tools .task-hardware')!.getBoundingClientRect();
    return {
      overlap:
        gpu.right > book.left ||
        document.querySelector('.message-field')!.getBoundingClientRect().right > gpu.left,
      height: document.querySelector('.tools')!.getBoundingClientRect().height,
    };
  });
  assert.equal(layout.overlap, false);
  assert.ok(layout.height < 45);
  await page.setViewportSize({ width: 1240, height: 840 });
  await context.click();
  await page.getByRole('option', { name: /Skip specialist/ }).waitFor();
  await page.screenshot({ path: join(tmpdir(), 'hive-task-context.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await chooseOption(context, 'none');
  await button('Chat mode · Normal').click();
  await button('Swarm').click();
  await button('Use project settings').waitFor();
  await input('Message').fill('Review this change');
  assert.ok(await button('Send').isDisabled());
  await button('Use project settings').click();
  await button('Edit agents').click();
  const picker = combo('Agent 2 saved role');
  await chooseOption(picker, 'manage');
  await editRole(role, 'password=fixture');
  await library.getByText(/Remove secrets/).waitFor();
  await editRole(role, focus);
  await library.getByText('Role saved', { exact: true }).waitFor();
  assert.deepEqual(await read(), { version: 1, roles });
  await button('New role').click();
  await input('Role name').fill(role.toUpperCase());
  await assignment.fill('Check layouts');
  assert.ok(await button('Save role').isDisabled());
  await editRole('Layouts', 'Check widths on a phone.');
  await library.getByText('2 / 24', { exact: true }).waitFor();
  await page.screenshot({ path: join(tmpdir(), 'hive-agent-library.png'), animations: 'disabled' });
  const al = combo('Saved roles');
  await al.click();
  const option = page.getByRole('option', { name: role, exact: true });
  const fade = await option.evaluate(async (el) => {
    (el as HTMLElement).click();
    await new Promise(requestAnimationFrame);
    const old = document.querySelector('.agent-library .role-input > span')!;
    const current = old.nextElementSibling!;
    const animations = [...old.getAnimations(), ...current.getAnimations()];
    for (const a of animations) {
      a.pause();
      a.currentTime = 90;
    }
    const samples = [old, current].map((e) => Number(getComputedStyle(e).opacity));
    for (const a of animations) a.play();
    await Promise.allSettled(animations.map((a) => a.finished));
    return samples;
  });
  assert.ok(
    fade.every((x) => x > 0 && x < 1),
    String(fade),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await chooseOption(al, 'Layouts');
  assert.equal(await library.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  assert.ok(await library.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.screenshot({ path: join(tmpdir(), 'hive-agent-library-phone.png'), animations: 'disabled' });
  // A stale editor cannot restore a role another tab deleted.
  const posted = await page.request.post(endpoint, { headers: { origin }, data: { version: 2, roles } });
  assert.equal(posted.status(), 200);
  await assignment.fill('A stale edit');
  await button('Save role').click();
  await library.getByText(/Agent library changed/).waitFor();
  assert.equal(await assignment.inputValue(), 'A stale edit');
  await button('Reload agent library').click();
  await button('Discard changes and reload').click();
  await library.getByText('1 / 24', { exact: true }).waitFor();
  await close();
  await button('Agent 2 start order').click();
  await page.getByRole('checkbox', { name: 'Agent 1', exact: true }).check();
  await page.keyboard.press('Escape');
  await chooseOption(combo('Agent 2 model'), 'test-model');
  await picker.click();
  await page.getByRole('option', { name: /Failure paths/ }).waitFor();
  assert.equal(await page.getByRole('option', { name: /Layouts/ }).count(), 0);
  await page.screenshot({ path: join(tmpdir(), 'hive-role-picker.png'), animations: 'disabled' });
  await page.getByRole('option', { name: /Failure paths/ }).click();
  assert.equal(await input('Agent 2 focus').inputValue(), focus);
  assert.ok(await page.locator('.swarm-editor').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize({ width: 1240, height: 840 });
  await chooseOption(picker, 'manage');
  await button('Delete role').click();
  await button('Confirm delete').click();
  await library.getByText('Role deleted', { exact: true }).waitFor();
  await close();
  assert.deepEqual(await read(), { version: 4, roles: [] });
  assert.equal(await input('Agent 2 focus').inputValue(), focus);
  const send = async () => {
    const [req] = await Promise.all([page.waitForRequest('**/api/command'), button('Send').click()]);
    await page.waitForURL(/#/);
    return req.postDataJSON().command;
  };
  const team = await send();
  assert.equal(team.contextChoice, undefined);
  assert.deepEqual(team.reviewers[1], {
    provider: 'codex',
    accountId: account.id,
    model: 'test-model',
    after: 1,
    focus,
  });
  assert.ok(!(await (await page.request.get(origin + '/api/state')).text()).includes(focus));
  for (const value of ['notes', 'none', 'default']) {
    await page.goto(origin);
    await context.waitFor();
    assert.equal(await context.getAttribute('value'), 'default');
    if (value !== 'default') await chooseOption(context, value);
    await input('Message').fill('Fresh chat');
    assert.equal((await send()).contextChoice, value === 'default' ? undefined : value);
  }
  assert.deepEqual(errors, []);
  console.log('Agent roles, draft context, project isolation, mobile layout and motion passed.');
} finally {
  await browser?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

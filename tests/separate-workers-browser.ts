import { chooseOption } from './dropdown.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  port: 0,
  cwd: process.cwd(),
  db: ':memory:',
  limit: 2,
  available: ['demo'],
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
try {
  const desktop = { width: 1200, height: 800 };
  const page = await browser.newPage({ viewport: desktop, reducedMotion: 'no-preference' });
  page.setDefaultTimeout(12000);
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const separate = page.getByRole('checkbox', { name: 'Separate Git worktrees' });
  const account = {
    id: randomUUID(),
    provider: 'codex',
    label: 'Work',
    email: 'work@example.invalid',
    connected: true,
    verified: true,
  };
  const now = Date.now();
  const leadId = randomUUID();
  const common = {
    provider: account.provider,
    accountId: account.id,
    status: 'idle',
    updated: now,
    isolated: true,
    separateWorkers: true,
    queue: [],
    children: [],
  };
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const firstId = ids[0];
  const workers = ['Storage', 'Layout', 'Routes', 'Tests'].map((title, index) => ({
    ...common,
    id: ids[index],
    workspaceInputs: ids.slice(0, index),
    title,
    parent: leadId,
    swarmWorker: true,
    messages: [{ id: randomUUID(), role: 'assistant', at: now, text: title + ' complete.' }],
  }));
  const lead = {
    ...common,
    id: leadId,
    title: 'Team fixture',
    chatMode: 'zerg',
    peer: true,
    workingSwarm: true,
    children: workers.map((worker) => worker.id),
    lastReviewBatch: workers.map((worker) => worker.id),
    messages: [{ id: randomUUID(), role: 'assistant', at: now, text: 'All tasks completed.' }],
  };
  // Preserve the demo service's unlock flow. No provider or Git operation leaves the browser.
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const state = await response.json();
    await route.fulfill({
      json: {
        ...state,
        installed: ['demo', 'codex'],
        checkingAccounts: false,
        accounts: [account],
        coordination: { ...state.coordination, isolation: true, isolate: true },
        threads: [lead, ...workers],
      },
    });
  });
  await page.route('**/api/accounts', (route) => {
    if (route.request().postDataJSON().kind === 'effort') return route.fulfill({ json: null });
    return route.fulfill({ json: [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', recommended: true }] });
  });
  await page.route('**/api/command', (route) => route.fulfill({ json: leadId }));
  await page.route('**/api/board*', (route) => route.fulfill({ json: { threads: [], overlaps: [] } }));
  await page.route('**/api/changes*', (route) => route.fulfill({ json: { paths: ['storage.ts'] } }));
  await page.route('**/api/integration', (route) =>
    route.fulfill({ json: { sources: [], conflicts: [], diff: '' } }),
  );
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Own worktree').waitFor();
  assert.ok(await separate.isHidden());
  await button('Chat mode · Normal').click();
  await button('Review').click();
  await button('Edit reviewer').click();
  await page.getByLabel('Reviewer 1 account').waitFor();
  assert.ok(await separate.isHidden());
  await button('Chat mode · Review').click();
  await button('Swarm').click();
  await button('Edit agents').click();
  await separate.waitFor();
  assert.ok(!(await separate.isChecked()));
  const checkmark = page.locator('.swarm-worktrees svg');
  const samples = await checkmark.evaluateHandle((icon) => {
    const values: number[] = [];
    icon.addEventListener('transitionrun', (event) => {
      if (!(event instanceof TransitionEvent) || event.propertyName !== 'opacity') return;
      const fade = icon
        .getAnimations()
        .find(
          (animation) => animation instanceof CSSTransition && animation.transitionProperty === 'opacity',
        );
      if (!fade) return;
      fade.currentTime = Number(fade.effect!.getTiming().duration) / 2;
      values.push(Number(getComputedStyle(icon).opacity));
    });
    return values;
  });
  for (const checked of [true, false]) {
    await separate.setChecked(checked);
    await checkmark.evaluate((icon) => Promise.all(icon.getAnimations().map((a) => a.finished)));
  }
  const frames = await samples.jsonValue();
  assert.equal(frames.length, 2);
  assert.ok(frames.every((opacity) => opacity > 0 && opacity < 1));

  async function checkLayout(size: string) {
    assert.ok(
      await page.locator('.swarm-worktrees').evaluate((row) => {
        const bounds = row.getBoundingClientRect();
        const editor = row.closest('.swarm-editor')!;
        const clip = editor.getBoundingClientRect();
        return (
          bounds.left >= 0 &&
          bounds.right <= innerWidth &&
          bounds.top >= clip.top &&
          bounds.bottom <= clip.bottom &&
          row.scrollWidth <= row.clientWidth
        );
      }),
    );
    await page.screenshot({ path: join(tmpdir(), 'hive-separate-' + size + '.png'), animations: 'disabled' });
  }
  await separate.check();
  await checkLayout('desktop');
  await button('Own worktree').click();
  await separate.waitFor({ state: 'hidden' });
  await button('Project folder').click();
  await separate.waitFor();
  assert.ok(!(await separate.isChecked()));

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await button('Chat mode · Swarm').click();
  await button('Zerg').click();
  await separate.check();
  assert.deepEqual(
    await checkmark.evaluate((icon) => [getComputedStyle(icon).opacity, icon.getAnimations().length]),
    ['1', 0],
  );
  await checkLayout('phone');
  await button('Done').click();
  await page.getByLabel('Message', { exact: true }).fill('Check separate workspaces');
  const [creation] = await Promise.all([page.waitForRequest('**/api/command'), button('Send').click()]);
  const { command } = creation.postDataJSON();
  assert.equal(command.kind, 'create');
  assert.equal(command.accountId, account.id);
  assert.equal(command.chatMode, 'zerg');
  assert.equal(command.isolated, true);
  assert.equal(command.separateWorkers, true);

  await page.setViewportSize(desktop);
  await page.getByText(/Each agent has its own worktree/).waitFor();
  await button('Edit agents').click();
  assert.ok(await separate.isDisabled());
  await button('Done').click();
  await page.getByRole('button', { name: /^Open agent 4/ }).click();
  await page.waitForURL('**/#' + workers[3].id);
  const [changes] = await Promise.all([
    page.waitForRequest('**/api/changes*'),
    button('Project changes').click(),
  ]);
  assert.equal(new URL(changes.url()).searchParams.get('workspace'), workers[3].id);
  await button('Review integration').click();
  const omitted = page.getByText(/selection excludes 3 prerequisite/);
  await omitted.waitFor();
  await button('Add prerequisites').click();
  await button('Remove Storage').click();
  const missingFirst = page.getByText(/selection excludes 1 prerequisite/);
  await missingFirst.waitFor();
  await chooseOption(page.getByLabel('Add workspace'), firstId);
  await missingFirst.waitFor({ state: 'hidden' });
  await page.getByLabel('Add workspace').waitFor();
  await omitted.waitFor({ state: 'hidden' });
  const [preview] = await Promise.all([
    page.waitForRequest('**/api/integration'),
    button('Preview integration').click(),
  ]);
  assert.deepEqual(preview.postDataJSON(), { kind: 'preview', ids: workers.map((worker) => worker.id) });
  await page.getByText('No changes to integrate.').waitFor();

  await page.evaluate(() => localStorage.setItem('hive.account', 'demo'));
  await page.reload();
  await button('New thread').click();
  await button('Own worktree').waitFor();
  await button('Chat mode · Normal').click();
  await button('Swarm').click();
  await button('Edit agents').click();
  await button('All agents').waitFor();
  assert.ok(await separate.isHidden());
  assert.deepEqual(issues, []);
  console.log('Separate worktrees passed · draft, motion, phone, worker changes and integration');
} finally {
  for (const context of browser.contexts())
    for (const page of context.pages()) await page.unrouteAll({ behavior: 'wait' });
  await browser.close();
  await app.close();
}

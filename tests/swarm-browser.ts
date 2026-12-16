import { chooseOption } from './dropdown.ts';
import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve } from '../apps/server/src/server.ts';
import type { Computers } from '../packages/contracts/src/computers.ts';
import type { Command, Snapshot } from '../packages/contracts/src/index.ts';

const secret = randomUUID();
const app = await serve({
  secret,
  port: 0,
  cwd: process.cwd(),
  db: ':memory:',
  limit: 1,
  available: ['demo'],
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (e) => {
  await app.close();
  throw e;
});
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 770 } });
  const issues: string[] = [];
  page.on('pageerror', (e) => issues.push(e.message));
  page.setDefaultTimeout(12500);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const state = () => page.evaluate(async () => (await (await fetch('/api/state')).json()) as Snapshot);
  const retries = new Map<string, string[]>();
  // Commit the requests, lose the first responses and require the client to replay
  // their receipts. There must be only one team and one message per recipient.
  await page.route('**/api/command', async (route) => {
    const data = route.request().postDataJSON();
    const kind = data.command.kind;
    if (kind !== 'create' && kind !== 'broadcast') return route.continue();
    const keys = retries.get(kind) ?? [];
    keys.push(data.key);
    retries.set(kind, keys);
    if (keys.length === 1) {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      return route.abort('failed');
    }
    return route.continue();
  });
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').click();
  // Hold the only turn slot with a separate demo approval. Otherwise a fast
  // worker can finish while the browser selects recipients or captures the
  // phone layout. API requests bypass the lost-response simulation above.
  const command = async (command: Command) => {
    const response = await page.request.post(app.origin + '/api/command', {
      headers: { origin: app.origin },
      data: { key: randomUUID(), command },
    });
    assert.equal(response.status(), 200);
    return (await response.json()) as string;
  };
  const blocker = await command({ kind: 'create', provider: 'demo', prompt: '/approval' });
  await page.waitForFunction(
    async (id) => {
      const snapshot: Snapshot = await (await fetch('/api/state')).json();
      return snapshot.threads.find((t) => t.id === id)?.status === 'approval';
    },
    blocker,
    { polling: 100 },
  );
  await button('Chat mode · Normal').click();
  await button('Swarm').click();
  await button('Edit agents').click();
  await button('Edit agents').getByText('8 agents · Can edit').waitFor();
  const runsOn = (slot: number) => page.getByRole('combobox', { name: 'Agent ' + slot + ' runs on' });
  assert.equal(await runsOn(1).count(), 0);
  await button('Remove agent 8').click();
  await page.locator('.swarm-editor').evaluate((el) => (el.scrollTop = 0));
  await button('Add agent').click();
  await page.waitForFunction(() => {
    const list = document.querySelector('.swarm-editor')!;
    return list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
  });
  assert.equal(await page.locator('.swarm-slot').count(), 8);
  const order = (slot: number) => button('Agent ' + slot + ' start order');
  const input = (slot: number) => page.getByRole('checkbox', { name: 'Agent ' + slot, exact: true });
  const panel = page.locator('.order-picker:popover-open');
  const pickerFrames = await order(4).evaluateHandle((trigger) => {
    const popup = trigger.nextElementSibling!;
    const samples: number[] = [];
    popup.addEventListener('transitionrun', (event) => {
      if (!(event instanceof TransitionEvent) || event.target !== popup || event.propertyName !== 'opacity')
        return;
      const animation = popup
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
      if (!animation) return;
      animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
      samples.push(Number(getComputedStyle(popup).opacity));
    });
    return samples;
  });
  await order(4).click();
  await input(3).check();
  await input(2).check();
  await page.screenshot({ path: join(tmpdir(), 'hive-order.png') });
  await page.keyboard.press('Escape');
  await page.waitForFunction((values) => values.length >= 2, pickerFrames);
  assert.ok((await pickerFrames.jsonValue()).every((value) => value > 0 && value < 1));
  assert.equal(await order(4).evaluate((el) => el === document.activeElement), true);
  assert.equal(await order(4).getAttribute('aria-description'), 'After 2, 3');
  assert.ok(await button('Remove agent 2').isDisabled());
  assert.ok(await button('Remove agent 3').isDisabled());
  await button('Remove agent 1').click();
  assert.equal(await order(3).getAttribute('aria-description'), 'After 1, 2');
  await button('Add agent').click();
  await page.locator('.swarm-editor').evaluate((el) => (el.scrollTop = 0));
  await page.getByLabel('Agent 3 focus').fill('Recovery');
  const choice = order(3);
  await choice.click();
  const middle = await choice.evaluateHandle((el) => {
    const caption = el.querySelector('span[aria-hidden="false"]')!;
    const samples: number[] = [];
    caption.addEventListener(
      'transitionrun',
      () => {
        const animation = caption
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
        if (!animation) return;
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        samples.push(Number(getComputedStyle(caption).opacity));
      },
      { once: true },
    );
    return samples;
  });
  await button('Parallel').click();
  await page.waitForFunction((values) => values.length > 0, middle);
  const [opacity] = await middle.jsonValue();
  assert.ok(opacity > 0 && opacity < 1);
  assert.equal(await choice.getAttribute('aria-description'), 'Parallel');
  await choice.click();
  await input(1).check();
  await input(2).check();
  await message.click();
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await choice.getAttribute('aria-description'), 'After 1, 2');
  await message.fill('Review the scheduling logic');
  await page.screenshot({ path: join(tmpdir(), 'hive-swarm-setup.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(tmpdir(), 'hive-swarm-setup-phone.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await choice.click();
  await panel.waitFor();
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  assert.ok(
    await panel.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
    }),
  );
  assert.ok((await input(1).isChecked()) && (await input(2).isChecked()));
  await page.screenshot({ path: join(tmpdir(), 'hive-order-phone.png') });
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await button('Send').click();
  const board = page.getByRole('region', { name: 'Swarm agents' });
  await board.waitFor();
  const stopSwarm = page.locator('.end .submit[aria-label="Stop swarm"]');
  await stopSwarm.waitFor();
  await message.fill('Follow up with the lead');
  assert.ok(await button('Send').isEnabled());
  await message.clear();
  assert.ok(await stopSwarm.isVisible());
  await page.getByLabel('Select agent 2').check();
  await page.getByLabel('Select agent 3').check();
  await page.getByLabel('Message agents').fill('Check canceled jobs too');
  await page.screenshot({ path: join(tmpdir(), 'hive-swarm-board-phone.png') });
  await button('Send to agents').click();
  await page.getByLabel('Message agents').evaluate((el) => el.blur());
  await page.waitForFunction(
    () => document.querySelector<HTMLInputElement>('[aria-label="Message agents"]')?.value === '',
  );
  await page.setViewportSize({ width: 1180, height: 770 });
  await page.screenshot({ path: join(tmpdir(), 'hive-swarm-board.png') });
  const queued = (await state()).threads.filter((t) => t.parent);
  assert.equal(queued.length, 8);
  const dependent = queued.find((child) => child.focus === 'Recovery')!;
  assert.deepEqual(
    dependent.prerequisite,
    ['User interface', 'Data and storage'].map((focus) => queued.find((child) => child.focus === focus)!.id),
  );
  assert.match(dependent.reason!, /Waiting for agents 1, 2/);
  assert.ok(queued.every((t) => t.swarmWorker && t.status === 'queued'));
  await command({ kind: 'stop', id: blocker });
  await page.getByText(/8 of 8 agents finished/).waitFor({ timeout: 30000 });
  await stopSwarm.waitFor({ state: 'hidden' });
  assert.equal(await board.locator('.agent-author time').count(), 8);
  assert.equal(await board.locator('.agent-answer').count(), 8);
  await board.getByText('8 replied').waitFor();
  assert.ok(await board.evaluate((el) => !!el.parentElement?.querySelector('.swarm-board ~ .assistant')));
  const switcher = page.getByRole('button', { name: 'View subagents' });
  assert.equal(await switcher.innerText(), '8');
  const menu = page.locator('.agent-list');
  const frames = await menu.evaluateHandle((el) => {
    const samples: number[] = [];
    // End the probe after the measured open and close. Later rapid reversals
    // can cancel a transition before its queued transitionrun event arrives.
    const controller = new AbortController();
    el.addEventListener(
      'transitionrun',
      (e) => {
        if (!(e instanceof TransitionEvent) || e.target !== el || e.propertyName !== 'opacity') return;
        const fade = el
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity')!;
        fade.currentTime = Number(fade.effect!.getTiming().duration) / 2;
        samples.push(Number(getComputedStyle(el).opacity));
        if (samples.length === 2) controller.abort();
      },
      { signal: controller.signal },
    );
    return samples;
  });
  await switcher.click();
  const roster = page.getByRole('group', { name: 'Subagent chats' });
  await roster.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  assert.equal(await roster.locator('.agent-parent[aria-current] + hr + .agent-all').count(), 1);
  assert.equal(await roster.locator('.agent-children .agent-row').count(), 8);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  const samples = await frames.jsonValue();
  assert.equal(samples.length, 2);
  assert.ok(samples.every((v) => v > 0 && v < 1));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const disclosure = board.locator('.agent-disclosure');
  await disclosure.click();
  assert.equal(await board.locator('.agent-feed').evaluate((el) => el.getAnimations().length), 0);
  assert.equal(await board.locator('.agent-feed').isVisible(), false);
  await disclosure.click();
  await switcher.click();
  assert.equal(await roster.evaluate((el) => el.getAnimations().length), 0);
  await roster.getByRole('button', { name: /Recovery/ }).click();
  await button('← Parent thread').waitFor();
  await switcher.click();
  assert.equal(await roster.locator('[aria-current] strong').innerText(), 'Recovery');
  await roster.locator('.agent-all').click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await board.waitFor();
  assert.equal(await board.locator('.agent-disclosure').getAttribute('aria-expanded'), 'true');
  const completed = await state();
  assert.equal(completed.threads.find((t) => t.id === blocker)?.status, 'stopped');
  const team = completed.threads.filter((t) => t.id !== blocker);
  assert.equal(team.length, 9);
  const lead = team.find((t) => !t.parent)!;
  assert.equal(lead.status, 'idle');
  assert.ok(lead.workingSwarm);
  assert.equal(lead.children.length, 8);
  const titles = page.locator('header .thread-title');
  assert.deepEqual(await titles.allTextContents(), [lead.title]);
  const card = page.locator('nav .chosen');
  assert.equal(await card.locator('.thread-project').textContent(), completed.project.split(/[\\/]/).at(-1));
  assert.equal(await card.locator('.thread-summary').textContent(), lead.title);
  assert.equal(await card.locator('.thread-machine').textContent(), completed.machine);
  assert.equal(await card.locator('.thread-agent').textContent(), '8');
  await page.getByPlaceholder('Find a thread').fill(lead.title);
  assert.equal(await card.locator('.thread-agent').textContent(), '8');
  await page.getByPlaceholder('Find a thread').clear();
  for (const [index, id] of lead.children.entries()) {
    const child = completed.threads.find((t) => t.id === id)!;
    const matches = child.messages.filter(
      (m) => m.role === 'user' && m.text.includes('Check canceled jobs too'),
    );
    assert.equal(matches.length, index === 1 || index === 2 ? 1 : 0);
  }
  for (const kind of ['create', 'broadcast']) {
    const keys = retries.get(kind)!;
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
  }
  await button('Open agent 3 · Recovery').click();
  await page
    .getByText(/Check canceled jobs too/)
    .first()
    .waitFor();
  const reviewer = completed.threads.find((t) => t.id === lead.children[2])!;
  assert.deepEqual(await titles.allTextContents(), [reviewer.title]);
  await button('← Parent thread').click();
  await board.waitFor();
  assert.deepEqual(await titles.allTextContents(), [lead.title]);
  // A failed assignment in an already-collected batch cannot be replayed
  // as a new turn with the lead's entire request.
  const failed = structuredClone(completed);
  const member = failed.threads.find((thread) => thread.id === reviewer.id)!;
  const host = randomUUID();
  await page.addInitScript((host) => {
    const pc = {
      id: 'local',
      name: 'PC',
      current: true,
      host: crypto.randomUUID(),
      phase: 'connected' as const,
      working: 0,
      waiting: 0,
    };
    const studio = { ...pc, id: '1234567890abcdef', host, name: 'Studio', current: false };
    const list: Computers = { preferred: pc.id, computers: [pc, studio] };
    window.hiveDesktop = {
      computer: pc.id,
      computers: {
        async list() {
          return list;
        },
        async act() {
          return { ok: true };
        },
        onChange(listener) {
          const controller = new AbortController();
          window.addEventListener(
            'studio',
            (event) => listener((event as CustomEvent<boolean>).detail ? list : { ...list, computers: [pc] }),
            { signal: controller.signal },
          );
          return () => controller.abort();
        },
      },
      async projects() {
        return { saved: [], recent: [], scratch: false };
      },
      async searchFolders() {
        return [];
      },
      async suggestProject() {
        return undefined;
      },
      cancelSuggestion() {},
      async openProject() {
        return undefined;
      },
      onOpenProject() {
        return () => {};
      },
    };
  }, host);
  const connect = (detail: boolean) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent('studio', { detail })), detail);
  member.elsewhere = { host, done: true };
  member.status = 'failed';
  member.lastFailed = { id: randomUUID(), at: Date.now(), kind: 'chat', prompt: 'Original assignment' };
  await page.route('**/api/state', (route) => route.fulfill({ json: failed }));
  await page.reload();
  await board.waitFor();
  assert.deepEqual(issues, []);
  await board.getByText('on Studio', { exact: true }).waitFor();
  await switcher.click();
  await roster.getByText('on Studio', { exact: true }).waitFor();
  await page.screenshot({ path: join(tmpdir(), 'hive-swarm-location.png'), animations: 'disabled' });
  await connect(false);
  await roster.getByText('on another computer', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await button('Open agent 3 · Recovery').click();
  await button('Close failed turn').waitFor();
  assert.equal(await button('Retry').count(), 0);
  const [stop] = await Promise.all([
    page.waitForRequest('**/api/command'),
    button('Close failed turn').click(),
  ]);
  assert.deepEqual(stop.postDataJSON().command, { kind: 'stop', id: member.id });

  const accounts = ['Personal', 'Work', 'Plan', 'Console'].map((label, i) => ({
    id: randomUUID(),
    provider: i < 2 ? 'codex' : 'claude',
    label,
    connected: true,
    verified: true,
    email: label + '@example.invalid',
    ...(i === 3 && { billing: 'api' }),
  }));
  const [personal, work, plan, api] = accounts;
  await page.route('**/api/state', (route) =>
    route.fulfill({
      json: { ...completed, threads: [], accounts, installed: ['codex', 'claude'], checkingAccounts: false },
    }),
  );
  await page.route('**/api/accounts', (route) => {
    const { kind, id } = route.request().postDataJSON();
    const name = id === plan.id ? 'Opus 5.5' : 'Fixture';
    return route.fulfill({ json: kind === 'models' ? [{ name, id: name, recommended: true }] : null });
  });
  await page.evaluate((id) => {
    localStorage.setItem('hive.account', id);
    history.replaceState(null, '', '/');
  }, api.id);
  await page.reload();
  await page.locator('.model-trigger').filter({ hasText: 'API billing' }).waitFor();
  await button('Chat mode · Normal').click();
  await button('Review').click();
  await page
    .getByText(/Opus 5.5 unavailable/)
    .first()
    .waitFor();
  await button('Edit reviewer').click();
  const reviewerAccount = page.getByRole('combobox', { name: 'Reviewer 1 account' });
  await reviewerAccount.click();
  assert.equal(await page.getByRole('option', { name: /Plan/ }).count(), 0);
  await page.getByRole('option', { name: /API billing/ }).click();
  await button('Turn off Review').click();
  await page.locator('.model-trigger').click();
  await button('Choose account for Fixture').click();
  await page.locator('.model-accounts').getByText('API billing').waitFor();
  await page.screenshot({ path: join(tmpdir(), 'billing-picker.png') });
  await page.keyboard.press('Escape');
  await page.evaluate((id) => localStorage.setItem('hive.account', id), personal.id);
  await page.reload();
  await button('Chat mode · Normal').click();
  await button('Swarm').click();
  await button('Edit agents').click();
  const account = (i: number) => page.getByRole('combobox', { name: 'Agent ' + i + ' account' });
  await account(1).click();
  assert.equal(await page.getByRole('option', { name: /Work/ }).count(), 0);
  await page.getByRole('option', { name: /Plan/ }).click();
  await page.getByRole('listbox').waitFor({ state: 'detached' });
  await chooseOption(account(2), plan.id);
  await page.getByRole('listbox').waitFor({ state: 'detached' });
  await chooseOption(account(2), api.id);
  assert.equal(await account(1).getAttribute('value'), api.id);
  assert.equal(await account(3).getAttribute('value'), personal.id);
  await account(1)
    .locator('.dropdown-current')
    .getByText(/API billing/)
    .waitFor();
  await page.getByRole('listbox').waitFor({ state: 'detached' });
  await runsOn(1).waitFor();
  const placement = page.locator('.slot-placement').first();
  const placementFrames = await placement.evaluateHandle((el) => {
    const frames: { height: number; opacity: number; distance: number }[] = [];
    el.addEventListener('transitionrun', (e) => {
      if (!(e instanceof TransitionEvent) || e.target !== el || e.propertyName !== 'height') return;
      for (const row of document.querySelectorAll('.slot-placement')) {
        for (const animation of row.getAnimations()) {
          animation.pause();
          animation.currentTime = 70;
        }
      }
      const [first, second] = document.querySelectorAll('.swarm-slot');
      frames.push({
        height: el.getBoundingClientRect().height,
        opacity: Number(getComputedStyle(el).opacity),
        distance: second.getBoundingClientRect().top - first.getBoundingClientRect().top,
      });
    });
    return frames;
  });
  const height = await placement.evaluate((el) => el.getBoundingClientRect().height);
  for (const connected of [false, true]) {
    await connect(connected);
    await page.waitForFunction((frames) => frames.length > 0, placementFrames);
    await page.screenshot({
      path: join(tmpdir(), 'hive-runs-on-' + (connected ? 'enter' : 'exit') + '.png'),
    });
    const frame = await placementFrames.evaluate((frames) => frames.pop()!);
    assert.ok(frame.height > 0 && frame.height < height && frame.opacity > 0 && frame.opacity < 1);
    await page.locator('.slot-placement').evaluateAll((rows) => {
      for (const row of rows) for (const animation of row.getAnimations()) animation.finish();
    });
    const distance = await page.evaluate(() => {
      const [first, second] = document.querySelectorAll('.swarm-slot');
      return second.getBoundingClientRect().top - first.getBoundingClientRect().top;
    });
    assert.ok(connected ? frame.distance < distance : frame.distance > distance);
    assert.equal(await runsOn(1).isVisible(), connected);
  }
  await order(2).click();
  await input(1).check();
  await page.keyboard.press('Escape');
  assert.ok(await runsOn(1).isDisabled());
  assert.ok(await runsOn(2).isDisabled());
  await order(2).click();
  await button('Parallel').click();
  await chooseOption(runsOn(2), host);
  assert.ok(await order(2).isDisabled());
  await order(3).click();
  assert.ok(await input(2).isDisabled());
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await connect(false);
  await runsOn(2).getByText('Studio (offline)').waitFor();
  await runsOn(1).waitFor({ state: 'hidden' });
  await chooseOption(runsOn(2), '');
  await runsOn(2).waitFor({ state: 'hidden' });
  assert.ok(await order(2).isEnabled());
  await connect(true);
  await runsOn(2).waitFor();
  assert.equal(await placement.evaluate((el) => el.getAnimations().length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await chooseOption(runsOn(2), host);
  await page.getByRole('listbox').waitFor({ state: 'detached' });
  await page.screenshot({ path: join(tmpdir(), 'billing-team.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(tmpdir(), 'billing-team-phone.png') });
  await page.setViewportSize({ width: 1180, height: 770 });
  await page.locator('.model-trigger').click();
  await button('Choose account for Fixture').click();
  await page.locator('.model-accounts button').filter({ hasText: 'Work' }).click();
  await page.locator('[aria-label="Agent 3 account"][value="' + work.id + '"]').waitFor();
  assert.equal(await account(1).getAttribute('value'), api.id);
  await message.fill('Check the team selection');
  await page.route('**/api/command', (route) => route.fulfill({ json: randomUUID() }));
  const [create] = await Promise.all([page.waitForRequest('**/api/command'), button('Send').click()]);
  const request = create.postDataJSON().command;
  assert.equal(request.accountId, work.id);
  assert.equal(request.reviewers[1].computer, host);
  assert.ok(request.reviewers.every((r: { computer?: string }, i: number) => i === 1 || !('computer' in r)));
  assert.deepEqual(
    request.reviewers.map((r: { accountId: string }) => r.accountId),
    [api.id, api.id, ...Array(6).fill(work.id)],
  );
  assert.deepEqual(issues, []);
  console.log(
    'Swarm passed · eight agents, two recipients, lost response replay, child navigation and phone layout',
  );
} finally {
  await browser.close();
  await app.close();
}

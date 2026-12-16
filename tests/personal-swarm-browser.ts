import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Locator } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { specialistBookSchema, type ProfileInput } from '../packages/contracts/src/personal.ts';
import type { Reviewer } from '../packages/contracts/src/index.ts';
import { chooseOption } from './dropdown.ts';

// Sample the actual transitions on the label. Measure the next row relative to
// the first so scrolling the editor cannot masquerade as a layout animation.
async function transition(option: Locator, opening: boolean) {
  const samples = await option.evaluate(async (item) => {
    const [slot, next] = document.querySelectorAll('.swarm-editor .swarm-slot');
    const label = slot.querySelector('.swarm-specialist')!;
    const frames = [];
    for (const step of ['start', 'middle', 'end']) {
      if (step === 'middle') {
        (item as HTMLElement).click();
        await new Promise(requestAnimationFrame);
        for (const animation of label.getAnimations({ subtree: true })) {
          animation.pause();
          animation.currentTime = 75;
        }
      }
      if (step === 'end') {
        for (const animation of label.getAnimations({ subtree: true })) animation.finish();
      }
      frames.push({
        height: label.getBoundingClientRect().height,
        opacity: Number(getComputedStyle(label).opacity),
        distance: next.getBoundingClientRect().top - slot.getBoundingClientRect().top,
      });
    }
    return frames;
  });
  const [closed, middle, open] = opening ? samples : samples.reverse();
  assert.equal(closed.height, 0);
  assert.ok(open.height > 4);
  for (const value of ['height', 'opacity', 'distance'] as const) {
    assert.ok(closed[value] < middle[value] && middle[value] < open[value], JSON.stringify(samples));
  }
}

const root = mkdtempSync(join(tmpdir(), 'hive-personal-swarm-'));
const shots = process.env.HIVE_PERSONAL_SHOTS;
let app: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  if (shots) mkdirSync(shots, { recursive: true });
  app = await serve({ cwd: root, db: join(root, 'project.sqlite'), port: 0, limit: 2, available: ['demo'] });
  const { origin } = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1240, height: 880 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: origin }]);
  const shot = async (name: string) => {
    if (shots)
      await page.screenshot({
        path: join(shots, 'hive-personal-swarm-' + name + '.png'),
        animations: 'disabled',
      });
  };
  const accounts = ['Studio', 'Lab'].map((label) => ({
    id: randomUUID(),
    label,
    connected: true,
    verified: true,
    provider: label === 'Lab' ? ('claude' as const) : ('codex' as const),
  }));
  const model = 'gpt-6.2-sol';
  const manual = 'gpt-6-luna';
  const save = async (version: number, value: ProfileInput, id?: string) => {
    const response = await page.request.post(origin + '/api/personal/specialists', {
      headers: { origin },
      data: { kind: 'write', version, value, id },
    });
    assert.equal(response.status(), 200);
    return specialistBookSchema.parse(await response.json()).items.find((p) => p.name === value.name)!;
  };
  const base: ProfileInput = {
    name: 'Small team lead',
    instructions: 'Check one report at a time.',
    skills: '',
    enabled: true,
    memory: false,
    access: 'ask',
    maxAgents: 1,
  };
  const lead = await save(0, base);
  const workerInput: ProfileInput = {
    ...base,
    name: 'Storage verification and recovery planning',
    instructions: 'Check persistence and recovery after interruptions.',
    maxAgents: 0,
    preference: { accountId: accounts[0].id, provider: 'codex', model },
  };
  let worker = await save(1, workerInput);

  // Keep the real profile store and snapshot. No provider sees this draft.
  await page.route(origin + '/api/state', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      json: {
        ...(await response.json()),
        accounts,
        installed: ['codex', 'claude', 'demo'],
        checkingAccounts: false,
      },
    });
  });
  await page.route(origin + '/api/accounts', (route) => {
    const { kind } = route.request().postDataJSON();
    return route.fulfill({
      json:
        kind === 'models'
          ? [
              { id: model, name: 'Sol 6.2', recommended: true },
              { id: manual, name: 'Luna 6', recommended: false },
            ]
          : kind === 'effort'
            ? null
            : [],
    });
  });
  await page.route(origin + '/api/command', (route) => route.fulfill({ json: randomUUID() }));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const combo = (name: string) => page.getByRole('combobox', { name, exact: true });
  const role = (number: number) => combo('Agent ' + number + ' saved role');
  const account = (number: number) => combo('Agent ' + number + ' account');
  const agentModel = (number: number) => combo('Agent ' + number + ' model');
  const slots = page.locator('.swarm-editor .swarm-slot');
  const first = slots.first();
  const badge = first.locator('.swarm-specialist');
  const focus = page.getByLabel('Agent 1 focus', { exact: true });
  const option = page.getByRole('option', { name: /Storage verification/ });
  await page.goto(origin);
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Check persistence across restarts.');
  await button('Chat mode · Normal').click();
  await button('Swarm').click();
  await chooseOption(combo('Project context for this chat'), lead.id);
  await page.getByText(/Reduce the team to this specialist’s delegation limit/).waitFor();
  assert.ok(await button('Send').isDisabled());
  await button('Use project settings').click();
  await page.getByRole('button', { name: 'Send', exact: true, disabled: false }).waitFor();
  await button('Edit agents').click();
  await page.getByRole('combobox', { name: 'Agent 1 model', exact: true, disabled: false }).waitFor();
  const assignment = await focus.inputValue();
  const original = await slots.count();
  assert.ok(original > 1);
  assert.equal(await account(1).getAttribute('value'), accounts[0].id);
  assert.equal(await agentModel(1).getAttribute('value'), '');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await role(1).click();
  await option.waitFor();
  await shot('menu');
  await transition(option, true);
  assert.equal(await role(1).getAttribute('value'), worker.id);
  assert.equal(await role(1).getAttribute('data-tip'), worker.name);
  assert.equal(await badge.locator('.runtime-copy > span:last-child').textContent(), worker.name);
  assert.ok(await first.locator('.role-picker.lit > svg').first().isVisible());
  assert.equal(await focus.inputValue(), assignment);
  assert.ok(await account(1).isDisabled());
  assert.ok(await agentModel(1).isDisabled());
  assert.equal(await agentModel(1).getAttribute('value'), model);
  assert.ok(await account(2).isEnabled());
  assert.equal(await slots.locator('.role-picker.lit').count(), 1);
  await shot('bound');

  await role(1).click();
  await transition(page.getByRole('option', { name: 'Remove specialist', exact: true }), false);
  assert.equal(await role(1).getAttribute('value'), '');
  assert.equal(await focus.inputValue(), assignment);
  assert.ok(await account(1).isEnabled());
  assert.ok(await agentModel(1).isEnabled());
  assert.equal(await agentModel(1).getAttribute('value'), '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await chooseOption(account(1), accounts[1].id);
  await role(1).click();
  assert.equal(await option.getAttribute('aria-disabled'), 'true');
  assert.match(await option.innerText(), /Switch to its account first/);
  await page.keyboard.press('Escape');
  await chooseOption(agentModel(1), manual);
  await chooseOption(role(1), lead.id);
  await chooseOption(role(1), 'clear');
  assert.equal(await account(1).getAttribute('value'), accounts[1].id);
  assert.equal(await agentModel(1).getAttribute('value'), manual);
  await chooseOption(account(1), accounts[0].id);
  assert.equal(await agentModel(1).getAttribute('value'), '');

  // A specialist with no model constraint restores the previous manual choice.
  await chooseOption(agentModel(1), manual);
  await chooseOption(role(1), worker.id);
  await button('Chat mode · Swarm').click();
  await button('Zerg').click();
  await chooseOption(role(1), lead.id);
  assert.equal(await agentModel(1).getAttribute('value'), manual);
  assert.ok(await agentModel(1).isEnabled());
  await button('Chat mode · Zerg').click();
  await button('Swarm').click();

  // A revised specialist can be chosen again directly, even though its ID is unchanged.
  await chooseOption(role(1), worker.id);
  worker = await save(2, { ...workerInput, skills: 'Check restart behavior.' }, worker.id);
  await first.locator('.role-picker[data-tip="Reselect the specialist"]').waitFor();
  assert.ok(await button('Send').isDisabled());
  await chooseOption(role(1), worker.id);
  await chooseOption(role(1), 'clear');
  assert.equal(await agentModel(1).getAttribute('value'), manual);
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseOption(role(1), worker.id);
  await first.scrollIntoViewIfNeeded();
  assert.equal(await badge.evaluate((node) => node.getAnimations({ subtree: true }).length), 0);
  assert.ok(
    await first.evaluate((row) => {
      const editor = row.closest('.swarm-editor')!;
      const label = row.querySelector('.swarm-specialist')!.getBoundingClientRect();
      const input = row.querySelector('input')!.getBoundingClientRect();
      const icon = row.querySelector('.role-picker')!.getBoundingClientRect();
      return (
        editor.scrollWidth <= editor.clientWidth + 1 &&
        label.height > 4 &&
        label.bottom <= input.top + 1 &&
        input.right <= icon.left + 1 &&
        icon.right <= row.getBoundingClientRect().right + 1
      );
    }),
  );
  await shot('phone');

  // New agents inherit the manual selection under the specialist's model.
  await button('Add agent').click();
  const added = original + 1;
  await role(added).waitFor();
  assert.equal(await role(added).getAttribute('value'), '');
  assert.ok(await account(added).isEnabled());
  assert.equal(await agentModel(added).getAttribute('value'), manual);
  assert.equal(await slots.locator('.role-picker.lit').count(), 1);
  const addedFocus = await page.getByLabel('Agent ' + added + ' focus', { exact: true }).inputValue();
  // Two agents with the same specialist keep independent choices when slots move.
  await chooseOption(agentModel(added), '');
  await chooseOption(role(added), worker.id);
  await button('Remove agent 2').click();
  assert.equal(await slots.count(), original);
  assert.equal(await role(1).getAttribute('value'), worker.id);
  assert.equal(await role(original).getAttribute('value'), worker.id);
  await chooseOption(role(original), 'clear');
  assert.equal(await role(original).getAttribute('value'), '');
  assert.equal(await agentModel(original).getAttribute('value'), '');
  assert.equal(await agentModel(1).getAttribute('value'), model);
  await button('Done').click();
  const [request] = await Promise.all([page.waitForRequest(origin + '/api/command'), button('Send').click()]);
  const command = request.postDataJSON().command;
  assert.equal(command.kind, 'create');
  assert.equal(command.chatMode, 'swarm');
  assert.equal(command.profile, undefined);
  const reviewers: Reviewer[] = command.reviewers;
  assert.equal(reviewers.length, original);
  assert.deepEqual(reviewers[0], {
    provider: 'codex',
    accountId: accounts[0].id,
    model,
    focus: assignment,
    profile: { id: worker.id, revision: worker.revision },
  });
  assert.ok(reviewers.slice(1).every((r) => !r.profile));
  assert.equal(reviewers.at(-1)?.focus, addedFocus);
  assert.equal(reviewers.at(-1)?.model, undefined);
  assert.deepEqual(errors, []);
  console.log(
    'Swarm specialists passed · lead limits, worker isolation, account lock, motion and mobile layout',
  );
} finally {
  await browser?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

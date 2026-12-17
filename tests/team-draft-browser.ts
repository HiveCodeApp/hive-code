import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const account = (label: string) => ({
  id: randomUUID(),
  provider: 'codex' as const,
  label,
  email: label.toLowerCase() + '@example.invalid',
  connected: true,
  verified: true,
});
const personal = account('Personal');
const work = account('Work');
const studio = account('Studio');
const coordinator = { ...account('Coordinator'), provider: 'claude' as const };
const model = 'shared-model';
const prompt = 'Keep the parser compatible with older files.';

// Record the views a delayed browser could see as another window switches the
// queued agent twice. The actual command endpoint always sees the latest one.
async function seed(cwd: string, db: string) {
  const engine = new Engine({
    db,
    cwd,
    available: ['claude', 'codex'],
    blocked: () => 'Held for the fixture',
    autoTitles: () => false,
    run: async () => assert.fail('No provider should run'),
  });
  try {
    // One account per provider in an active round. Only the waiting worker
    // uses Codex, so switching that worker does not create a mixed team.
    const target = { provider: coordinator.provider, accountId: coordinator.id, model };
    const lead = engine.command(randomUUID(), {
      kind: 'create',
      ...target,
      prompt: 'Update the import pipeline',
      chatMode: 'swarm',
      reviewers: [
        { ...target, focus: 'Schema' },
        { provider: personal.provider, accountId: personal.id, model, focus: 'Parser', after: 1 },
      ],
    });
    engine.tick();
    const initial = structuredClone(engine.snapshotThreads());
    const parent = initial.find((t) => t.id === lead)!;
    const id = parent.children[1];
    assert.equal(parent.status, 'waiting');
    assert.equal(initial.find((t) => t.id === id)?.status, 'queued');
    const change = (accountId: string) =>
      engine.command(randomUUID(), { kind: 'configure', id, accountId, model });
    change(work.id);
    const intermediate = structuredClone(engine.snapshotThreads());
    change(studio.id);
    const latest = engine.snapshotThreads();
    assert.deepEqual(
      latest.find((t) => t.id === lead),
      parent,
    );
    return { initial, intermediate, lead, id };
  } finally {
    await engine.close();
  }
}

const cwd = mkdtempSync(join(tmpdir(), 'hive-team-draft-'));
let service: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
try {
  const db = join(cwd, 'project.sqlite');
  const { initial, intermediate, lead, id } = await seed(cwd, db);
  const app = await serve({
    cwd,
    db,
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleGpu: async () => [],
    sampleHost: () => syntheticSample(),
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  service = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1180, height: 850 }, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.setDefaultTimeout(12000);
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  let delayed: typeof initial | undefined = initial;
  await page.route('**/api/state', async (route) => {
    const base = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...base,
        installed: ['claude', 'codex', 'demo'],
        available: ['claude', 'codex', 'demo'],
        accounts: [coordinator, personal, work, studio],
        checkingAccounts: false,
        ...(delayed && { threads: delayed, history: undefined }),
      },
    });
  });
  await page.route('**/api/accounts', async (route) => {
    const { kind } = route.request().postDataJSON();
    await route.fulfill({ json: kind === 'models' ? [{ id: model, name: model, recommended: true }] : null });
  });
  const attempts: string[][] = [];
  page.on('request', (request) => {
    if (request.url() !== app.origin + '/api/command') return;
    const { command } = request.postDataJSON();
    if (command.kind === 'broadcast') attempts.push(command.targets);
  });
  await page.goto(app.origin + '/#' + lead);
  const board = page.getByRole('region', { name: 'Swarm agents' });
  const recipient = board.getByLabel('Select agent 2', { exact: true });
  const row = board.getByRole('button', { name: 'Open agent 2 · Parser', exact: true });
  const input = board.getByLabel('Message agents', { exact: true });
  const send = board.getByRole('button', { name: 'Send to agents', exact: true });
  const notice = page.getByRole('status').filter({ hasText: 'Team settings changed' });
  const review = async (label: string) => {
    await row.filter({ hasText: label }).waitFor();
    await notice.waitFor();
    assert.equal(await input.inputValue(), prompt);
    assert.equal(await recipient.isChecked(), false);
    assert.ok(await send.isDisabled());
    await recipient.check();
    assert.ok(await send.isDisabled(), 'Selecting a recipient cannot bypass review');
    await recipient.uncheck();
    await notice.getByRole('button', { name: 'Review complete' }).click();
    await notice.waitFor({ state: 'hidden' });
    assert.ok(await send.isDisabled(), 'Reviewing cannot reselect the recipient');
    await recipient.check();
  };
  const submit = async () => {
    const [response] = await Promise.all([page.waitForResponse('**/api/command'), send.click()]);
    return response;
  };
  await row.filter({ hasText: personal.label }).waitFor();
  await recipient.check();
  await input.fill(prompt);
  await board.locator('[aria-label="Send to agents"]:enabled').waitFor();
  delayed = intermediate;
  await row.filter({ hasText: work.label }).waitFor();
  assert.equal(await recipient.isChecked(), false);
  // A delayed view of the first account must not revive its old selection.
  delayed = initial;
  await row.filter({ hasText: personal.label }).waitFor();
  assert.equal(await recipient.isChecked(), false);
  delayed = intermediate;
  await review(work.label);
  assert.deepEqual(attempts, []);

  // The second account switch has committed but the new snapshot is still
  // in transit. The old selection must be rejected before any queue changes.
  const rejected = await submit();
  assert.equal(rejected.status(), 409);
  assert.match(await rejected.text(), /review the draft/i);
  assert.deepEqual(attempts, [[id]]);
  assert.ok(app.threads().every((t) => t.queue.every((item) => !item.prompt.includes(prompt))));
  assert.ok(app.threads().every((t) => t.messages.every((m) => !m.text.includes(prompt))));
  delayed = undefined;
  await review(studio.label);
  assert.equal((await submit()).status(), 200);
  await page.waitForFunction(
    () => document.querySelector<HTMLInputElement>('[aria-label="Message agents"]')?.value === '',
  );
  assert.deepEqual(attempts, [[id], [id]]);
  const agent = app.threads().find((t) => t.id === id)!;
  assert.equal(agent.accountId, studio.id);
  assert.equal(agent.model, model);
  assert.equal(agent.status, 'queued');
  const queued = app.threads().filter((t) => t.queue.some((item) => item.prompt.includes(prompt)));
  assert.deepEqual(
    queued.map((t) => t.id),
    [id],
  );
  assert.equal(
    agent.queue
      .map((item) => item.prompt)
      .join('\n')
      .split(prompt).length - 1,
    1,
  );
  const receipts = app.threads().find((t) => t.id === lead)!.messages;
  assert.equal(receipts.filter((m) => m.role === 'user' && m.text.includes(prompt)).length, 1);
  assert.deepEqual(errors, []);
  console.log('Swarm drafts require a fresh selection and review when a queued agent changes accounts.');
} finally {
  await browser?.close();
  await service?.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}

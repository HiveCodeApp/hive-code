import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import type { Snapshot, Thread } from '../packages/contracts/src/index.ts';
import type { TaskAction, TaskState } from '../packages/contracts/src/task-handoff.ts';
import { chooseOption } from './dropdown.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-recovery-')));
let app: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const cwd = join(root, 'project');
  const accountRoot = join(root, 'home');
  mkdirSync(cwd);
  mkdirSync(accountRoot, { mode: 0o700 });
  app = await serve({
    cwd,
    accountRoot,
    db: join(accountRoot, 'demo.db'),
    port: 0,
    limit: 1,
    available: ['demo'],
  });
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({
    viewport: { width: 360, height: 740 },
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  });
  page.setDefaultTimeout(12000);
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(error.message));
  const { origin } = app;
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: origin }]);
  const state: Snapshot = await (await page.request.get(origin + '/api/state')).json();
  const here = randomBytes(32).toString('base64url');
  const peer = randomBytes(32).toString('base64url');
  const now = Date.now();
  function interrupted(role: 'sender' | 'worker', title: string): Thread {
    const transfer = randomBytes(16).toString('hex');
    const worker = role === 'worker';
    return {
      id: randomUUID(),
      title,
      created: now,
      updated: now,
      status: 'interrupted',
      provider: 'demo',
      children: [],
      messages: [],
      queue: [],
      transferId: transfer,
      paired: {
        role,
        proof: {
          transfer,
          coordinator: worker ? peer : here,
          worker: worker ? here : peer,
          coordinatorHub: randomUUID(),
          workerHub: randomUUID(),
          provider: 'demo',
          fence: 1,
          generation: 1,
          leaseId: '1'.repeat(64),
          requestHash: '2'.repeat(64),
          revision: '3'.repeat(40),
        },
        ...(worker && { digest: '4'.repeat(64), use: 'gpu' as const }),
      },
    };
  }
  const sender = interrupted('sender', 'Waiting for Studio');
  const worker = interrupted('worker', 'Saved here');
  const transfer = sender.transferId!;
  state.checkingAccounts = false;
  state.threads = [sender, worker];
  state.machines = [{ id: peer, name: 'Studio', lastReportAt: null, capabilities: null, activity: null }];
  const handoff: NonNullable<Snapshot['handoff']> = {
    deviceId: here,
    state: null,
    uncertain: [{ transfer, worker: peer, createdAt: now, thread: sender.id }],
  };
  state.handoff = handoff;

  // Keep the actual app, session and settings. Only the recovery snapshots and
  // commands are synthetic. Nothing is delivered to a provider or a real peer.
  const actions: TaskAction[] = [];
  await page.route('**/api/state', (route) => route.fulfill({ json: state }));
  await page.route('**/api/task-handoff', (route) => {
    if (route.request().method() !== 'POST') issues.push('Unexpected handoff method');
    actions.push(route.request().postDataJSON());
    return route.fulfill({ json: '' });
  });
  await page.route('**/api/command', (route) => {
    issues.push('Recovery attempted to dispatch work');
    return route.abort();
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(origin);
  await button('Try the local demo').click();
  await button('Threads').click();
  await button('Settings').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await chooseOption(dialog.getByLabel('Settings category'), 'Machines');
  const recovery = dialog.locator('.pair-recovery');
  const action = (name: string) => recovery.getByRole('button', { name, exact: true });
  const check = recovery.getByText('Check worker', { exact: true });
  await check.waitFor();
  const fits = async () => {
    for (const area of [dialog, recovery, recovery.locator('.setting').first()])
      assert.ok(await area.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  };
  await fits();
  const publish = async (current: TaskState | null) => {
    handoff.state = current;
    state.revision++;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  };
  const press = async (name: string, expected: TaskAction) => {
    const [reply] = await Promise.all([
      page.waitForResponse(origin + '/api/task-handoff'),
      action(name).click(),
    ]);
    assert.equal(reply.status(), 200);
    assert.deepEqual(actions.splice(0), [expected]);
  };

  // An interrupted worker can offer its staged reply. A second operation and
  // releasing an unrelated hold are both unavailable during that exchange.
  await press('Share saved reply', { kind: 'offerReply', transfer: worker.transferId! });
  const run = randomUUID();
  await publish({
    run,
    peer,
    role: 'worker',
    thread: worker.id,
    phase: 'waiting',
    expiresAt: now + 180000,
    message: 'Waiting for the sender.',
    recovery: { transfer: worker.transferId!, code: '0123abcd4567' },
  });
  await recovery.getByText('0123 abcd 4567', { exact: true }).waitFor();
  assert.ok(await action('Release hold').isDisabled());
  await fits();
  await press('Stop', { kind: 'stop', run });
  await publish(null);
  const input = recovery.getByRole('textbox', { name: 'Reply code' });
  await input.fill('0123 abcd 456z');
  assert.ok(await action('Retrieve reply').isDisabled());
  await input.fill('0123 abcd 4567');
  await press('Retrieve reply', { kind: 'getReply', transfer, code: '0123abcd4567' });

  const text = '<button>Approve</button>\n[open](https://example.invalid)\n' + 'x'.repeat(500);
  sender.paired!.recovered = { text, digest: '5'.repeat(64), use: 'cpu' };
  await publish(null);
  const read = action('View recovered reply');
  await read.waitFor();
  assert.equal(await input.inputValue(), '');
  assert.ok(await action('Resend receipt').isDisabled());
  await input.fill('0123 abcd 4567');
  await press('Resend receipt', { kind: 'getReply', transfer, code: '0123abcd4567' });
  await check.waitFor();
  const content = recovery.locator('.recovery-text');
  assert.ok(await content.isHidden());
  await read.click();
  await content.waitFor();
  assert.equal(await content.textContent(), text);
  assert.equal(await content.locator('*').count(), 0);
  assert.equal(await content.evaluate((el) => el.parentElement!.getAnimations({ subtree: true }).length), 0);
  await fits();
  if (process.env.HIVE_PHONE_SHOTS)
    await page.screenshot({ path: join(process.env.HIVE_PHONE_SHOTS, 'recovery.png') });
  await read.click();
  await content.waitFor({ state: 'hidden' });

  // Sample the actual disclosure animation on both open and close. Assigning
  // the midpoint on transitionrun avoids a timing race on a loaded test host.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const samples = await content.evaluateHandle((el) => {
    const panel = el.parentElement!;
    const values: number[] = [];
    panel.addEventListener('transitionrun', (event) => {
      if (event.target !== panel || event.propertyName !== 'opacity') return;
      const fade = panel
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
      if (!fade) return;
      fade.currentTime = Number(fade.effect!.getTiming().duration) / 2;
      values.push(Number(getComputedStyle(panel).opacity));
    });
    return values;
  });
  await read.click();
  await content.waitFor();
  await content.evaluate((el) =>
    Promise.allSettled(el.parentElement!.getAnimations().map((a) => a.finished)),
  );
  await read.click();
  await content.waitFor({ state: 'hidden' });
  const opacities = await samples.jsonValue();
  assert.equal(opacities.length, 2);
  assert.ok(opacities.every((opacity) => opacity > 0 && opacity < 1));
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // The original hold persists even after a successful reply retrieval.
  // First activation and cancellation must never authorize more work.
  await action('Release hold').click();
  await action('Confirm release').waitFor();
  await action('Cancel').click();
  assert.ok(await action('Confirm release').isHidden());
  assert.deepEqual(actions, []);
  await action('Release hold').click();
  await press('Confirm release', { kind: 'abandon', transfer, inspected: true });
  handoff.uncertain = [];
  await publish(null);
  await check.waitFor({ state: 'hidden' });
  assert.ok(await read.isVisible());
  assert.ok(await input.isHidden());
  handoff.receiptOnly = [transfer];
  await publish(null);
  await action('Resend receipt').waitFor();
  assert.ok(await action('Release hold').isHidden());
  handoff.receiptOnly = [];
  const done = interrupted('sender', 'Already saved receipt');
  done.status = 'idle';
  done.paired!.delivered = true;
  done.paired!.digest = '6'.repeat(64);
  done.paired!.use = 'cpu';
  state.threads.push(done);
  await publish(null);
  await action('Confirm a past delivery').click();
  await chooseOption(recovery.getByRole('combobox', { name: 'Delivered task' }), done.transferId!);
  await input.fill('0123 abcd 4567');
  await fits();
  await press('Resend receipt', { kind: 'getReply', transfer: done.transferId!, code: '0123abcd4567' });
  await action('Cancel').click();
  await input.waitFor({ state: 'hidden' });
  assert.deepEqual(actions, []);
  assert.deepEqual(issues, []);
  assert.equal(app.threads().length, 0);
  console.log(
    'Paired task recovery passed · share, stop, retrieve, plain text, inspected release, motion and narrow settings',
  );
} finally {
  await browser?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type Browser, type Page } from 'playwright';
import { phoneScreenshotLabels, phoneTransition } from './phone-transition.ts';
import type { PhoneDevice, PhoneRole } from '../apps/server/src/phone-trust.ts';
import { serve } from '../apps/server/src/server.ts';
import type { Command } from '../packages/contracts/src/index.ts';
import { phoneAction } from '../packages/contracts/src/phone.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const directory = mkdtempSync(join(tmpdir(), 'hive-phone-controls-'));
const root = join(directory, 'project');
const db = join(directory, 'project.sqlite');
const shots = process.env.HIVE_PHONE_SHOTS;
const portrait = { width: 320, height: 640 };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const message = (page: Page) => page.getByLabel('Message', { exact: true });
const row = (page: Page, name: RegExp, phase: string) =>
  page.getByRole('button', { name }).filter({ hasText: phase });

async function screen(page: Page, name: string) {
  const layout = await page.evaluate(async () => {
    await document.fonts.ready;
    const { scrollWidth: width, scrollHeight: height } = document.documentElement;
    const overflow = [...document.querySelectorAll('header, .scroll, .dock, .controls, .card, .banners')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className || el.tagName);
    return { width, height, overflow };
  });
  assert.deepEqual(layout, { ...page.viewportSize(), overflow: [] }, name);
  if (shots) await page.screenshot({ path: join(shots, 'hive-phone-controls-' + name + '.png') });
}

let server: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
try {
  mkdirSync(root);
  execFileSync('git', ['init', '-q'], { cwd: root, timeout: 5000, windowsHide: true });
  writeFileSync(join(root, 'review.md'), 'Review this change while the demo runs.\n');

  // Keep the first approved turn live through navigation, Steer and Queue.
  // A slow browser must never race the demo's last word.
  const stream = new EventEmitter();
  let paused = true;
  const app = await serve({
    cwd: root,
    db,
    port: 0,
    limit: 1,
    available: ['demo'],
    simulation: demo(200, undefined, async (_, signal) => {
      signal.throwIfAborted();
      if (paused) await once(stream, 'resume', { signal });
    }),
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  server = app;
  const chromiumBrowser = await chromium.launch({ args: ['--disable-gpu'] });
  browser = chromiumBrowser;
  const issues: string[] = [];

  // Only this Node client has the owner session. Each phone generates its own
  // signing key in a fresh browser context and uses the actual pairing screen.
  const cookie = 'hive=' + app.createSession();
  async function owner<T>(path: 'phones' | 'command', action?: unknown): Promise<T> {
    const response = await fetch(app.origin + '/api/' + path, {
      method: action === undefined ? 'GET' : 'POST',
      headers: { cookie, origin: app.origin, 'content-type': 'application/json' },
      body: JSON.stringify(action),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.status, 200, path);
    return response.json();
  }
  const command = (command: Command) => owner<string>('command', { key: randomUUID(), command });
  async function pair(role: PhoneRole) {
    const phone = await chromiumBrowser.newPage({
      viewport: portrait,
      colorScheme: 'dark',
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
    });
    phone.setDefaultTimeout(15000);
    await phoneScreenshotLabels(phone);
    phone.on('pageerror', (error) => issues.push(error.message));
    const { invite } = await owner<{ invite: { code: string } }>('phones', { kind: 'invite', role });
    await phone.goto(app.origin + '/phone');
    await phone.getByLabel('Device name').fill('Pocket ' + role);
    await phone.getByLabel('Pairing code').fill(invite.code);
    await button(phone, 'Request access').tap();
    const fingerprint = await phone.getByLabel('Phone fingerprint').innerText();
    const { pending } = await owner<{ pending: PhoneDevice }>('phones');
    assert.equal(pending.role, role);
    assert.equal(pending.fingerprint, fingerprint.replaceAll(' ', ''));
    await owner('phones', { kind: 'approve', id: pending.id, role, createdAt: pending.createdAt });
    await phone.getByRole('heading', { name: 'Threads', exact: true }).waitFor();
    assert.equal((await phone.request.get(app.origin + '/api/state')).status(), 401);
    return { phone, id: pending.id };
  }

  // Revoke between the challenge and the signed request. A later poll must
  // not be needed to remove the project, even if the phone then goes offline.
  async function revokeDuring(
    { phone, id }: Awaited<ReturnType<typeof pair>>,
    kind: 'command' | 'changes',
    action: string,
  ) {
    let refused = false;
    await phone.route('**/api/phone/**', async (route) => {
      if (refused) return route.abort();
      const req = route.request();
      if (!req.url().endsWith('/request') || JSON.parse(req.postDataJSON().body).kind !== kind)
        return route.continue();
      await owner('phones', { kind: 'revoke', id });
      const response = await route.fetch();
      assert.equal(response.status(), 403);
      refused = true;
      await route.fulfill({ response });
    });
    await button(phone, action).tap();
    await phone.getByText('Access revoked', { exact: true }).waitFor();
    assert.ok(refused);
    assert.ok(await message(phone).isHidden());
    assert.deepEqual(
      await phone.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('hive.phone.'))),
      [],
    );
    await phone.evaluate(() => window.dispatchEvent(new Event('offline')));
    await phone.getByText('Access revoked', { exact: true }).waitFor();
  }

  // The first worker needs approval. The second cannot start until it finishes.
  const lead = await command({
    kind: 'create',
    provider: 'demo',
    prompt: '/approval',
    chatMode: 'swarm',
    reviewers: [
      { provider: 'demo', focus: 'Inspect navigation' },
      { provider: 'demo', focus: 'Check the layout after the navigation review', after: 1 },
    ],
  });
  const team = () => app.threads().filter((t) => t.id === lead || t.parent === lead);
  const viewer = await pair('watch');
  const watch = viewer.phone;
  const first = row(watch, /Inspect navigation/, 'Needs you');
  await first.waitFor();
  assert.ok(await button(watch, 'New thread').isHidden());
  await first.tap();
  await watch.getByText('Allow a simulated edit in the demo workspace?').waitFor();
  await watch.getByText(/This phone has Watch access/).waitFor();
  for (const action of ['Allow once', 'Deny', 'Stop work']) assert.ok(await button(watch, action).isHidden());
  await screen(watch, 'watch-approval');
  await button(watch, 'Threads').tap();
  await row(watch, /\/approval/, 'Waiting').tap();
  await watch.getByText('Watch access · Read only').waitFor();
  assert.ok(await message(watch).isHidden());
  assert.ok(await button(watch, 'Stop work').isHidden());
  await button(watch, 'Changes').tap();
  await button(watch, 'review.md').tap();
  await watch.getByText(/\+Review this change while the demo runs\./).waitFor();
  await screen(watch, 'watch-diff');
  await revokeDuring(viewer, 'changes', 'Refresh changes');
  assert.ok(await watch.getByText(/Review this change while the demo runs/).isHidden());
  await watch.close();

  const { phone, id: deviceId } = await pair('control');
  await row(phone, /Inspect navigation/, 'Needs you').waitFor();
  await row(phone, /Check the layout/, 'Queued').waitFor();
  await screen(phone, 'swarm');
  await row(phone, /\/approval/, 'Waiting').tap();
  await phone.getByText('Started 2 swarm agents.').waitFor();
  const stop = button(phone, 'Stop work');
  const confirm = button(phone, 'Confirm stop');
  await stop.tap();
  await confirm.waitFor();
  await screen(phone, 'confirm-stop');
  await button(phone, 'Cancel').tap();
  await confirm.waitFor({ state: 'hidden' });
  assert.deepEqual(
    team()
      .map((t) => t.status)
      .sort(),
    ['approval', 'queued', 'waiting'],
  );
  await stop.tap();
  await confirm.tap();
  await phone.getByText('Stopped. Check for partial changes.').waitFor();
  assert.equal(team().length, 3);
  for (const t of team()) {
    assert.equal(t.status, 'stopped');
    assert.equal(t.queue.length, 0);
    assert.ok(!t.active && !t.approval);
  }
  await button(phone, 'Threads').tap();
  await row(phone, /Inspect navigation/, 'Stopped').waitFor();
  await row(phone, /Check the layout/, 'Stopped').waitFor();

  const prompt = '/approval review a change';
  const input = message(phone);
  await button(phone, 'New thread').tap();
  await input.fill(prompt);
  await button(phone, 'Start thread').tap();
  const progress = phone.locator('.log .chat-activity');
  await button(phone, 'Allow once').waitFor();
  assert.ok(await progress.isHidden());
  await button(phone, 'Allow once').tap();
  await progress.getByText('Working…').waitFor();
  assert.equal(await progress.evaluate((row) => row.getAnimations({ subtree: true }).length), 0);
  const steer = button(phone, 'Steer');
  await steer.waitFor();
  const draft = 'Check the narrow screen';
  await input.fill(draft);
  await button(phone, 'Changes').tap();
  await button(phone, 'review.md').waitFor();
  await button(phone, 'Back to thread').tap();
  assert.equal(await input.inputValue(), draft);
  assert.ok(await input.isEditable());
  const instruction = draft + ' first.';
  await input.fill(instruction);
  await screen(phone, 'steer');
  await phone.setViewportSize({ width: 640, height: 320 });
  await screen(phone, 'landscape');
  await phone.setViewportSize(portrait);
  await steer.tap();
  await phone.getByText('Steer accepted.', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), '');

  const followUp = 'Summarize the findings.';
  await input.fill(followUp);
  const queue = button(phone, 'Send message');
  assert.equal((await queue.innerText()).trim(), 'Queue');
  await queue.tap();
  await phone.getByText('1 queued', { exact: true }).waitFor();
  const current = () => app.threads().find((t) => !t.parent && t.id !== lead)!;
  assert.equal(current().status, 'running');
  assert.deepEqual(
    current().queue.map((item) => item.prompt),
    [followUp],
  );
  await screen(phone, 'queued');

  paused = false;
  stream.emit('resume');
  await phone.getByText('Steering received: ' + instruction, { exact: true }).waitFor();
  await phone.getByText(followUp, { exact: true }).waitFor();
  await phone.getByText('Done', { exact: true }).waitFor();
  await progress.waitFor({ state: 'hidden' });
  const { status, messages, queue: remaining } = current();
  assert.equal(status, 'idle');
  assert.equal(remaining.length, 0);
  const prompts = messages.filter((m) => m.role === 'user').map((m) => m.text);
  assert.deepEqual(prompts, [prompt, 'Steer: ' + instruction, followUp]);
  // A live steer can split one assistant turn across multiple messages.
  const next = messages.findIndex((m) => m.role === 'user' && m.text === followUp);
  const answer = (turn: typeof messages) =>
    turn
      .filter((m) => m.role === 'assistant')
      .map((m) => m.text)
      .join('')
      .trimEnd();
  assert.deepEqual(answer(messages.slice(0, next)).split('Steering received: ').slice(1), [instruction]);
  assert.match(answer(messages.slice(next)), /for real work\.$/);
  await screen(phone, 'done');

  // A background turn can grow the activity row after React's layout pass.
  // Follow it at the end of a long log, but leave an earlier reader alone.
  const log = phone.locator('.log');
  await phone.emulateMedia({ reducedMotion: 'no-preference' });
  const frames = await phone.evaluateHandle(() => {
    const samples: number[] = [];
    document.addEventListener('transitionrun', (event) => {
      const el = event.target;
      if (
        !(el instanceof HTMLElement) ||
        !el.matches('.log .chat-activity') ||
        event.propertyName !== 'height'
      )
        return;
      for (const animation of el.getAnimations()) {
        animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
      }
      samples.push(el.getBoundingClientRect().height);
    });
    return samples;
  });
  paused = true;
  await command({
    kind: 'send',
    id: current().id,
    mode: 'queue',
    prompt: 'More context for the reader. '.repeat(30),
  });
  await progress.getByText('Thinking…').waitFor();
  await progress.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const height = (await progress.boundingBox())!.height;
  const distance = await log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  assert.ok(distance <= 1, 'The activity indicator must stay in view at the bottom. Gap ' + distance);
  await screen(phone, 'activity');
  await log.evaluate((el) => {
    el.scrollTop = 60;
  });
  await phone.waitForFunction(
    () =>
      document.querySelector('.log')?.scrollTop === 60 &&
      !document.documentElement.matches(':active-view-transition'),
  );
  paused = false;
  stream.emit('resume');
  await progress.waitFor({ state: 'hidden' });
  await phone.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  assert.equal(await log.evaluate((el) => el.scrollTop), 60);
  const sizes = await frames.jsonValue();
  assert.equal(sizes.length, 2);
  assert.ok(sizes.every((size) => size > 0 && size < height));
  await log.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await phone.emulateMedia({ reducedMotion: 'reduce' });

  // Explicitly leaving clears local text, including when selecting the
  // same project again. Revoke this second phone on its first command.
  const lost = await pair('control');
  await button(lost.phone, 'New thread').tap();
  await message(lost.phone).fill('Discarded draft');
  await button(lost.phone, 'Computers').tap();
  await button(lost.phone, 'Discard and leave').waitFor();
  await screen(lost.phone, 'leave');
  await button(lost.phone, 'Discard and leave').tap();
  await lost.phone.locator('button.device').tap();
  await button(lost.phone, 'New thread').tap();
  assert.equal(await message(lost.phone).inputValue(), '');
  await message(lost.phone).fill('Do not deliver after revocation');
  await revokeDuring(lost, 'command', 'Start thread');
  await lost.phone.close();

  // Park separate drafts in the follow-up and new thread composers. The
  // server strips action stamps during an update and after storage fails.
  const followDraft = 'Follow-up still on the phone';
  const newDraft = 'Separate unsent new request';
  await input.fill(followDraft);
  await button(phone, 'Computers').tap();
  await button(phone, 'Discard and leave').waitFor();
  await button(phone, 'Stay').tap();
  await input.waitFor();
  assert.equal(await input.inputValue(), followDraft);
  await button(phone, 'Threads').tap();
  await button(phone, 'Unsent drafts').tap();
  assert.equal(await phone.getByRole('textbox').inputValue(), followDraft);
  await button(phone, 'Back from drafts').tap();
  await button(phone, 'New thread').tap();
  await input.fill(newDraft);
  await button(phone, 'Threads').tap();
  await row(phone, /review a change/, 'Done').tap();
  assert.equal(await input.inputValue(), followDraft);
  app.setDraining(true);
  await phone.getByText('Hive is preparing an update.').waitFor();
  await button(phone, 'Drafts').waitFor();
  assert.ok(await queue.isHidden());
  await button(phone, 'Drafts').tap();
  await phone.getByRole('heading', { name: 'Unsent drafts' }).waitFor();
  assert.equal(await phone.getByRole('textbox').count(), 2);
  await button(phone, 'Back from drafts').tap();
  app.setDraining(false);
  await phone.getByText('Hive is preparing an update.').waitFor({ state: 'hidden' });
  await input.waitFor();
  assert.equal(await input.inputValue(), followDraft);

  // Make the next phone write fail in SQLite, then deny receipt lookups. A
  // missing receipt must not hide the still-readable storage failure.
  const writes: string[] = [];
  const lookups: string[] = [];
  await phone.route('**/api/phone/request', async (route) => {
    const action = phoneAction.parse(JSON.parse(route.request().postDataJSON().body));
    if (action.kind === 'receipt') {
      lookups.push(action.key);
      return route.fulfill({ status: 503, json: 'Storage unavailable.' });
    }
    if (action.kind === 'command') writes.push(action.key);
    return route.continue();
  });
  const disk = new DatabaseSync(db);
  try {
    disk.exec(`CREATE TRIGGER no_space BEFORE INSERT ON receipts
      BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`);
    await phoneTransition(
      phone,
      async () => {
        const [response] = await Promise.all([
          phone.waitForResponse(
            (r) =>
              r.url().endsWith('/api/phone/request') &&
              JSON.parse(r.request().postDataJSON().body).kind === 'command',
          ),
          queue.tap(),
        ]);
        assert.equal(response.status(), 503);
      },
      async () => {
        await screen(phone, 'storage-middle');
        const remaining = await phone
          .locator('.log')
          .evaluate((log) => log.scrollHeight - log.clientHeight - log.scrollTop);
        assert.ok(remaining <= 1, 'A storage warning should keep the reader at the end of the thread');
      },
    );
  } finally {
    disk.close();
  }
  const fault = phone.getByRole('alert').filter({ hasText: 'Hive couldn’t save' });
  await fault.waitFor();
  await phone.getByText(/Delivery unconfirmed/).waitFor();
  await screen(phone, 'storage');
  assert.equal(writes.length, 1);
  assert.equal(lookups[0], writes[0]);
  assert.equal(await phone.getByText('Hive is preparing an update.').count(), 0);
  await button(phone, 'Drafts').tap();
  await phone.getByRole('heading', { name: 'Unsent drafts' }).waitFor();
  const recovered = phone.getByRole('textbox');
  assert.deepEqual(
    (await recovered.evaluateAll((list) => list.map((el) => (el as HTMLTextAreaElement).value))).sort(),
    [newDraft, followDraft].sort(),
  );
  for (const field of await recovered.all()) assert.equal(await field.isEditable(), false);
  const local = await phone.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );
  assert.ok(!local.includes(newDraft) && !local.includes(followDraft));
  await screen(phone, 'drafts');
  await phone.setViewportSize({ width: 640, height: 320 });
  await screen(phone, 'drafts-landscape');
  await button(phone, 'Back from drafts').tap();
  await fault.waitFor();
  assert.ok(await queue.isHidden());
  await button(phone, 'Drafts').tap();
  await phone.context().setOffline(true);
  await button(phone, 'Retry connection').waitFor();
  assert.equal(await recovered.count(), 2);
  await phone.context().setOffline(false);
  await button(phone, 'Retry connection').waitFor({ state: 'hidden' });
  await owner('phones', { kind: 'revoke', id: deviceId });
  await phone.getByText('Access revoked', { exact: true }).waitFor();
  assert.equal(await recovered.count(), 0);
  assert.ok(await button(phone, 'Drafts').isHidden());
  assert.equal(writes.length, 1);
  assert.ok(lookups.every((key) => key === writes[0]));
  assert.equal(app.threads().length, 4);
  assert.deepEqual(issues, []);
  console.log(
    'Phone controls passed Watch, Swarm stop, draft recovery, live steering, queued follow-up and storage failure.',
  );
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await server?.close();
    } finally {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

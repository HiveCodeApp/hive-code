import { checkCollapse } from './check-collapse.ts';
import { chooseOption } from './dropdown.ts';
import { reviewShots } from './review-shot.ts';
import { chromium, type Page } from 'playwright';
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { serve } from '../apps/server/src/server.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';
import type { DeviceState } from '../packages/contracts/src/device-link.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const shot = reviewShots(process.env.HIVE_HANDOFF_SHOTS);
const phoneShot = reviewShots(process.env.HIVE_PHONE_SHOTS);
const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-two-machines-')));
const folder = join(root, 'sync'),
  repo = join(root, 'repo'),
  copy = join(root, 'copy');
const services: Awaited<ReturnType<typeof serve>>[] = [];
const browser = await chromium.launch({ args: ['--disable-gpu'] });
const errors: string[] = [];
const prompt = 'Run inference with CUDA for the confidential-fixture dataset.';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
async function start(name: string, cwd: string, gpu: boolean) {
  const accountRoot = join(root, name);
  mkdirSync(accountRoot, { mode: 0o700 });
  const gpus = gpu ? [{ name: 'NVIDIA test GPU', vramBytes: 16 * 2 ** 30, driver: null }] : [];
  let checkCount = 0;
  const app = await serve({
    accountRoot,
    cwd,
    db: join(accountRoot, 'test.db'),
    port: 0,
    limit: 2,
    available: ['demo'],
    sampleHost: () => syntheticSample({ gpu }),
    checkRuntimes: async (_project, _cards, signal) => {
      if (++checkCount === 1 && !signal.aborted)
        await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
      return [{ backend: 'cuda', driver: true, torch: true }];
    },
    sampleGpu: async () =>
      gpus.map((g) => ({
        name: g.name,
        totalBytes: g.vramBytes,
        freeBytes: 12 * 2 ** 30,
        utilization: 0.18,
      })),
    discover: async () => ({
      os: 'Windows',
      arch: 'x64',
      cpu: 'Fixture',
      physicalCores: 4,
      logicalCores: 8,
      memoryBytes: 16 * 2 ** 30,
      gpus,
      graphicsStatus: gpu ? 'detected' : 'none',
      battery: null,
      warnings: [],
    }),
  });
  services.push(app);
  const page = await browser.newPage({
    viewport: { width: gpu ? 390 : 1160, height: 840 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(23000);
  page.on('pageerror', (e) => errors.push(e.name));
  const url = app.origin;
  const denied = await fetch(url + '/api/task-handoff', {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(denied.status, 401);
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url }]);
  const pair = async (data: unknown): Promise<DeviceState> => {
    const response = await page.request.post(url + '/api/pairing', {
      headers: { origin: url },
      data: data as object,
    });
    assert.equal(response.status(), 200);
    return response.json();
  };
  const state = async (): Promise<Snapshot> => (await page.request.get(url + '/api/state')).json();
  return { page, pair, state, url };
}
type Host = Awaited<ReturnType<typeof start>>;
async function trust(a: Host, b: Host, name: string) {
  const invite = await a.pair({ kind: 'invite' });
  const response = await b.pair({ kind: 'join', code: invite.code, name });
  const submitted = await a.pair({ kind: 'submit', code: response.code });
  const id = submitted.devices.find((d) => d.name === name)!.id;
  await a.pair({ kind: 'approve', id });
}
try {
  mkdirSync(folder);
  mkdirSync(repo);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, stdio: 'ignore', timeout: 12000 });
  git('init', '-q');
  writeFileSync(join(repo, 'README.md'), 'identical project');
  git('add', 'README.md');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
  git('clone', '-q', '--no-local', repo, copy);
  const a = await start('sender', repo, false),
    b = await start('worker', copy, true);
  await trust(a, b, 'Studio PC');
  await trust(b, a, 'Laptop');
  for (const h of [a, b]) {
    await h.pair({ kind: 'sync', folder });
    await h.page.goto(h.url);
    await button(h.page, 'Try the local demo').click();
  }
  const worker = b.page,
    sender = a.page;
  await button(worker, 'Threads').click();
  await button(worker, 'Settings').click();
  await chooseOption(worker.getByLabel('Settings category'), 'Machines');
  const dialog = worker.getByRole('dialog', { name: 'Settings' });
  await button(worker, 'Check GPU runtimes').waitFor();
  const search = dialog.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('CUDA pytorch');
  assert.equal(await button(worker, 'Check WebGPU').count(), 0);
  await worker.emulateMedia({ reducedMotion: 'no-preference' });
  // Slow these transitions in this fixture so a busy test host can sample both labels.
  await worker.addStyleTag({ content: '.native-check .runtime-copy > span { animation-duration: 800ms; }' });
  await button(worker, 'Check GPU runtimes').click();
  await worker.waitForFunction(
    () => {
      const labels = document.querySelectorAll('.native-check button .runtime-copy > span');
      return (
        labels.length === 2 &&
        Array.from(labels).every((label) => {
          const opacity = Number(getComputedStyle(label).opacity);
          return opacity > 0 && opacity < 1;
        })
      );
    },
    undefined,
    { timeout: 3000 },
  );
  await search.fill('');
  assert.ok(await button(worker, 'Check WebGPU').isDisabled());
  await search.fill('CUDA pytorch');
  await button(worker, 'Cancel GPU check').click();
  await dialog.getByText(/GPU check stopped/).waitFor();
  await worker.emulateMedia({ reducedMotion: 'reduce' });
  await button(worker, 'Check GPU runtimes').click();
  await dialog.getByText('CUDA memory passed · PyTorch passed').waitFor();
  assert.equal(
    await dialog.locator('.native-check').evaluate((el) => el.getAnimations({ subtree: true }).length),
    0,
  );
  await dialog.getByText('CUDA memory passed · PyTorch passed').scrollIntoViewIfNeeded();
  await shot('hive-runtime-phone', dialog);
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await search.fill('');
  await dialog.getByText('This computer', { exact: true }).click();
  await worker.getByText('Paired tasks', { exact: true }).click();
  const activity = worker.getByRole('dialog', { name: 'Machine activity' });
  assert.ok(await activity.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot('hive-worker', activity);
  await activity.getByText('CUDA memory passed · PyTorch passed').waitFor();
  await button(worker, 'Allow one task').click();
  await button(worker, 'Withdraw access').waitFor();
  await sender.getByLabel('Message', { exact: true }).fill(prompt);
  await button(sender, 'Task hardware · GPU required').click();
  await button(sender, 'Send to Studio PC').waitFor();
  await shot('hive-handoff', sender.getByRole('dialog', { name: 'Task hardware' }));
  await button(sender, 'Send to Studio PC').click();
  await sender.locator('.strip').filter({ hasText: 'Running on the paired computer' }).waitFor();
  // The desktop stages an update while the sender is busy. Wait for delivery
  // instead of aborting the worker or queueing a second local attempt.
  services[0].setDraining(true);
  assert.equal(services[0].readyToRestart(), false);
  for (const name of readdirSync(folder))
    assert.ok(!readFileSync(join(folder, name)).includes('confidential-fixture'));
  await sender.getByText(/Paired task complete · GPU assigned/).waitFor();
  await worker.getByText('Response saved by the paired computer.', { exact: true }).waitFor();
  assert.equal(services[0].readyToRestart(), true);
  services[0].setDraining(false);
  await sender.reload();
  await sender.getByText(/Paired task complete · GPU assigned/).waitFor();
  const sent = (await a.state()).threads,
    received = (await b.state()).threads;
  assert.equal(sent.length, 1);
  assert.equal(received.length, 1);
  assert.equal(received[0].lastCompute?.use, 'gpu');
  assert.equal(sent[0].lastCompute, undefined);
  assert.equal(sent[0].messages.filter((m) => m.role === 'assistant').length, 1);
  assert.equal(
    received[0].messages.find((m) => m.role === 'assistant')!.text.trim(),
    sent[0].messages.find((m) => m.role === 'assistant')!.text,
  );
  // Automatic placement is scoped to both the project and this worker. A
  // regular local turn and the draft override never spend the worker grant.
  const armWorker = async () => {
    await button(worker, 'Dismiss').click();
    await button(worker, 'Dismiss').waitFor({ state: 'hidden' });
    if (!(await button(worker, 'Allow one task').isVisible()))
      await worker.getByText('Paired tasks', { exact: true }).click();
    await button(worker, 'Allow one task').click();
    await button(worker, 'Withdraw access').waitFor();
  };
  await armWorker();
  await button(sender, 'New thread').click();
  const draft = sender.getByLabel('Message', { exact: true });
  await draft.fill(prompt);
  await button(sender, 'Task hardware · GPU required').click();
  await button(sender, 'Send to Studio PC').waitFor();
  assert.equal(await sender.getByText('On send', { exact: true }).count(), 0);
  await sender.getByText(/100% delivered · 1 task/).waitFor();
  const elapsed = sender.getByText(/total · 1 similar task/);
  await elapsed.waitFor();
  const duration = sender
    .locator('.hardware-detail section')
    .filter({ hasText: 'Studio PC' })
    .locator('.duration-line');
  assert.equal(await duration.evaluate((el) => el.getAnimations().length), 0);
  const height = await duration.evaluate((el) => el.getBoundingClientRect().height);
  await sender.emulateMedia({ reducedMotion: 'no-preference' });
  await sender.addStyleTag({ content: '.duration-line { transition-duration: 800ms; }' });
  for (const [name, visible] of [
    ['CPU only', false],
    ['Auto', true],
  ] as const) {
    await button(sender, name).click();
    await sender.waitForFunction(
      ({ height }) => {
        const line = document.querySelectorAll('.hardware-detail .duration-line')[1];
        const opacity = +getComputedStyle(line).opacity;
        const h = line.getBoundingClientRect().height;
        return opacity > 0 && opacity < 1 && h > 0 && h < height;
      },
      { height },
      { timeout: 3000 },
    );
    await sender.waitForFunction(
      (expected) =>
        document.querySelectorAll('.hardware-detail .duration-line')[1].getBoundingClientRect().height ===
        expected,
      visible ? height : 0,
    );
  }
  await sender.emulateMedia({ reducedMotion: 'reduce' });
  await sender.getByText(/Reported load is 18%/).waitFor();
  await sender.getByText(/PyTorch calculations passed/).waitFor();
  await button(sender, 'Close task hardware').click();
  await button(sender, 'Settings').click();
  await button(sender, 'Machines').click();
  const settings = sender.getByRole('dialog', { name: 'Settings' });
  const auto = settings.getByRole('group', { name: 'Automatic routing to Studio PC' });
  await auto.getByRole('button', { name: 'Off', pressed: true }).waitFor();
  await settings.getByRole('searchbox').fill('automatic routing');
  const rule = settings.getByRole('combobox', { name: 'Eligible tasks for Studio PC' });
  assert.equal(await rule.count(), 0);
  await sender.emulateMedia({ reducedMotion: 'no-preference' });
  const scope = settings
    .locator('.worker-rule')
    .filter({ has: sender.getByRole('group', { name: 'Automatic routing to Studio PC' }) })
    .locator('.team-collapse');
  for (const enabled of [true, false]) {
    await checkCollapse(auto.getByRole('button', { name: enabled ? 'On' : 'Off' }), scope, enabled);
  }
  await sender.emulateMedia({ reducedMotion: 'reduce' });
  await auto.getByRole('button', { name: 'On' }).click();
  await auto.getByRole('button', { name: 'On', pressed: true }).waitFor();
  await chooseOption(rule, 'build-test');
  await rule.getByText('Builds and tests', { exact: true }).waitFor();
  await chooseOption(rule, 'required');
  await rule.getByText('GPU required', { exact: true }).waitFor();
  await settings.getByRole('searchbox').fill('');
  await auto.scrollIntoViewIfNeeded();
  await shot('hive-routing-settings', settings);
  await button(sender, 'Close settings').click();
  assert.equal(await draft.inputValue(), prompt);
  await button(sender, 'Task hardware · GPU required').click();
  await sender.getByText('On send', { exact: true }).waitFor();
  await shot('hive-route', sender.getByRole('dialog', { name: 'Task hardware' }));
  await button(sender, 'Close task hardware').click();
  // The local worktree default doesn't hide paired machines. An explicit
  // worktree choice on this draft keeps it local until the user changes it.
  for (const label of ['Own worktree', 'Project folder']) {
    await button(sender, label).click();
    assert.ok(await button(sender, 'Keep here').isHidden());
  }
  await button(sender, 'Task hardware · GPU required').click();
  await button(sender, 'Restore default workspace').click();
  await button(sender, 'Close task hardware').click();
  await button(sender, 'Keep here').click();
  const slot = sender.locator('.route-slot');
  assert.equal(await slot.evaluate((el) => el.getBoundingClientRect().height), 0);
  assert.equal(await button(sender, 'Keep here').count(), 0);
  await button(sender, 'Task hardware · GPU required').click();
  await button(sender, 'Use automatic routing').click();
  await button(sender, 'Close task hardware').click();
  await button(sender, 'Keep here').waitFor();
  await sender.emulateMedia({ reducedMotion: 'no-preference' });
  const full = await slot.evaluate((el) => el.getBoundingClientRect().height);
  for (const [text, open] of [
    ['Explain what a CUDA kernel does.', false],
    [prompt, true],
  ] as const) {
    await draft.fill(text);
    // Sample the actual opening and closing layout, including the surrounding composer.
    await sender.waitForFunction(
      (height) => {
        const rect = document.querySelector('.route-slot')!.getBoundingClientRect();
        return rect.height > 0 && rect.height < height;
      },
      full,
      { timeout: 2000 },
    );
    await sender.waitForFunction(
      (height) => document.querySelector('.route-slot')!.getBoundingClientRect().height === height,
      open ? full : 0,
      { timeout: 2000 },
    );
  }
  await sender.emulateMedia({ reducedMotion: 'reduce' });
  await sender.reload();
  // A restored draft stays here until the owner explicitly re-enables
  // automatic routing. A worker grant may have changed during reload.
  await draft.waitFor();
  assert.equal(await draft.inputValue(), prompt);
  await draft.fill(prompt + ' Again.');
  await button(sender, 'Task hardware · GPU required').click();
  await sender.getByText('This task will stay here.', { exact: true }).waitFor();
  await button(sender, 'Use automatic routing').click();
  await button(sender, 'Close task hardware').click();
  await button(sender, 'Keep here').waitFor();
  await sender.setViewportSize({ width: 390, height: 844 });
  await shot('hive-route-phone', sender.locator('.composer'));
  assert.ok(await sender.locator('.composer').evaluate((el) => el.scrollWidth <= el.clientWidth));
  const sending = sender.waitForRequest(
    (r) => r.url().endsWith('/api/task-handoff') && r.method() === 'POST',
  );
  await draft.press('Enter');
  assert.equal((await sending).postDataJSON().automatic, true);
  await sender.getByText(/Paired task complete · GPU assigned/).waitFor();
  await worker.getByText('Response saved by the paired computer.', { exact: true }).waitFor();
  const after = await a.state();
  assert.equal(after.threads.length, 2);
  assert.equal((await b.state()).threads.length, 2);
  assert.equal(Object.values(after.handoff!.placement!.costs)[0].samples, 2);

  // An approval holds one local agent while the owner assigns one additional
  // job to a live worker. The existing GPU-only routing rule remains unchanged.
  const ownerCommand = async (command: object): Promise<string> => {
    const response = await sender.request.post(a.url + '/api/command', {
      headers: { origin: a.url },
      data: { key: randomUUID(), command },
    });
    assert.equal(response.status(), 200);
    return response.json();
  };
  const lead = await ownerCommand({
    kind: 'create',
    provider: 'demo',
    chatMode: 'swarm',
    prompt: '/approval',
    reviewers: [{ provider: 'demo', focus: 'Local inspection only' }],
  });
  await sender.setViewportSize({ width: 1160, height: 840 });
  await sender.locator('.thread-link').filter({ hasText: '/approval' }).click();
  // Read and assert the same service snapshot. An async browser predicate can
  // finish on a different revision than the request made by the test harness.
  async function waitForSnapshot(ready: (snapshot: Snapshot) => boolean): Promise<Snapshot> {
    const deadline = Date.now() + 23000;
    for (;;) {
      const snapshot = await a.state();
      if (ready(snapshot)) return snapshot;
      if (Date.now() >= deadline) {
        const remote = await b.state();
        const describe = (s: Snapshot) => ({
          handoff: s.handoff?.state?.phase,
          threads: s.threads.map((t) => [t.status, !!t.paired?.delivered]),
          storageFailed: !!s.service?.writeFailed,
        });
        assert.fail(
          'Timed out waiting for team state ' + JSON.stringify([describe(snapshot), describe(remote)]),
        );
      }
      await delay(150);
    }
  }
  const waiting = await waitForSnapshot(({ threads }) =>
    threads.some((t) => t.parent === lead && t.status === 'approval' && t.approval),
  );
  const round = waiting.threads.find((t) => t.id === lead)?.preparing?.id;
  const local = waiting.threads.find((t) => t.parent === lead);
  assert.ok(local?.approval && round);
  const peer = after.machines.find((m) => m.name === 'Studio PC')!.id;
  const add = button(sender, 'Add paired agent');
  const offer = async () => {
    await armWorker();
    await add.waitFor();
  };
  await offer();
  const panel = sender.locator('.swarm-peer .team-collapse');
  const picker = sender.getByRole('combobox', { name: 'Paired computer' });
  const assignment = sender.getByLabel('Paired assignment');
  const submit = button(sender, 'Send assignment');
  await add.click();
  await picker.waitFor();
  const heightOpen = await panel.evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(heightOpen > 0);
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  await add.click();
  await panel.waitFor({ state: 'hidden' });
  await sender.addStyleTag({
    content:
      '@media (prefers-reduced-motion: no-preference) { .swarm-peer .team-collapse { transition-duration: 700ms; } }',
  });
  await sender.emulateMedia({ reducedMotion: 'no-preference' });
  for (const open of [true, false]) {
    await add.click();
    await sender.waitForFunction(
      (height) => {
        const el = document.querySelector('.swarm-peer .team-collapse')!;
        const h = el.getBoundingClientRect().height;
        const opacity = Number(getComputedStyle(el).opacity);
        return h > 0 && h < height && opacity > 0 && opacity < 1;
      },
      heightOpen,
      { timeout: 4000 },
    );
    await sender.waitForFunction(
      (height) =>
        document.querySelector('.swarm-peer .team-collapse')!.getBoundingClientRect().height === height,
      open ? heightOpen : 0,
      { timeout: 4000 },
    );
  }
  await sender.emulateMedia({ reducedMotion: 'reduce' });
  await add.click();
  const task = 'Inspect only the fixture README for the remote check.';
  await assignment.fill(task);
  assert.ok(await submit.isDisabled());
  await chooseOption(picker, peer);
  assert.ok(await submit.isEnabled());

  // Withdrawing and renewing the offer cannot silently replace the worker
  // selected under the previous code, even when its host ID stays the same.
  await button(worker, 'Withdraw access').click();
  await add.waitFor({ state: 'hidden' });
  await offer();
  if ((await add.getAttribute('aria-expanded')) !== 'true') await add.click();
  await picker.waitFor();
  assert.ok(await submit.isDisabled());
  await assignment.fill(task);
  assert.ok(await submit.isDisabled());
  await chooseOption(picker, peer);
  assert.ok(await submit.isEnabled());
  const panelRoot = sender.locator('.swarm-peer');
  assert.ok(await panelRoot.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await phoneShot('swarm-peer', panelRoot);
  const [request] = await Promise.all([
    sender.waitForRequest((r) => r.url().endsWith('/api/task-handoff') && r.method() === 'POST'),
    submit.click(),
  ]);
  const body = request.postDataJSON();
  assert.deepEqual(body.team, { lead, round });
  assert.equal(body.prompt, task);
  assert.equal(body.automatic, undefined);
  assert.equal((await request.response())?.status(), 200);
  await add.waitFor({ state: 'hidden' });
  const delivered = await waitForSnapshot(({ threads }) =>
    threads.some((t) => t.parent === lead && t.pairedRound === round && t.paired?.delivered),
  );
  await worker.getByText('Response saved by the paired computer.', { exact: true }).waitFor();
  const child = delivered.threads.find((t) => t.parent === lead && t.pairedRound === round);
  assert.ok(child?.paired?.delivered && child.reviewResult);
  assert.equal(child.active, undefined);
  assert.deepEqual(child.queue, []);
  assert.equal(delivered.threads.find((t) => t.id === lead)?.status, 'waiting');
  assert.deepEqual(child.paired.proof.team, { lead, round, child: child.id, ask: false });
  const remote = (await b.state()).threads;
  assert.equal(remote.length, 3);
  const paired = remote.find((t) => t.transferId === child.transferId);
  assert.ok(paired?.paired?.delivered);
  assert.equal(paired.paired.digest, child.paired.digest);
  assert.deepEqual(
    paired.messages.filter((m) => m.role === 'user').map((m) => m.text),
    [task],
  );
  assert.equal(paired.messages.find((m) => m.role === 'assistant')?.text.trim(), child.reviewResult);
  await ownerCommand({ kind: 'decide', id: local.id, approval: local.approval.id, accept: true });
  const completed = await waitForSnapshot(({ threads }) =>
    threads.some((t) => t.id === lead && t.status === 'idle'),
  );
  const complete = completed.threads.find((t) => t.id === lead)!;
  assert.deepEqual(complete.lastReviewBatch, [local.id, child.id]);
  assert.match(
    complete.messages
      .filter((m) => m.role === 'assistant')
      .map((m) => m.text)
      .join(''),
    /2 of 2 agents finished/,
  );
  await sender
    .getByText(/2 of 2 agents finished/)
    .first()
    .waitFor();
  assert.equal((await b.state()).threads.length, 3);

  // Deliver to the demo worker, but lose the HTTP reply while the owner
  // edits the draft. Undo must restore the warning without a page reload.
  await armWorker();
  await button(sender, 'New thread').click();
  const uncertain = prompt + ' Check the result exactly once.';
  await draft.fill(uncertain);
  await button(sender, 'Keep here').waitFor();
  const handoffURL = a.url + '/api/task-handoff';
  const commandURL = a.url + '/api/command';
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let transfers = 0;
  let localPosts = 0;
  sender.on('request', (event) => {
    if (event.url() === handoffURL) transfers++;
    if (event.url() === commandURL) localPosts++;
  });
  await sender.route(
    handoffURL,
    async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await held;
      await route.abort('failed');
    },
    { times: 1 },
  );
  try {
    const [outgoing] = await Promise.all([sender.waitForRequest(handoffURL), draft.press('Enter')]);
    assert.equal(outgoing.postDataJSON().prompt, uncertain);
    await draft.press('Control+Home');
    await draft.press('x');
    assert.equal(await draft.inputValue(), 'x' + uncertain);
    await worker.getByText('Response saved by the paired computer.', { exact: true }).waitFor();
  } finally {
    release();
  }
  await sender.getByText(/Delivery unconfirmed\. Check both machines/i).waitFor();
  assert.equal(await draft.inputValue(), 'x' + uncertain);
  await draft.press('Control+z');
  assert.equal(await draft.inputValue(), uncertain);
  const review = button(sender, 'Review complete');
  await sender.getByText(/This task may already be running/).waitFor();
  await review.waitFor();
  assert.ok(await button(sender, 'Send').isDisabled());
  await draft.press('Enter');
  await review.waitFor();
  assert.equal(await draft.inputValue(), uncertain);
  assert.equal(localPosts, 0);
  assert.equal(transfers, 1);
  assert.equal((await b.state()).threads.length, 4);

  // The owner can still explicitly choose a local retry after reviewing.
  await review.click();
  await review.waitFor({ state: 'hidden' });
  await button(sender, 'Task hardware · GPU required').click();
  await button(sender, 'CPU only').click();
  await button(sender, 'Close task hardware').click();
  assert.equal(localPosts, 0);
  const [retry] = await Promise.all([sender.waitForResponse(commandURL), draft.press('Enter')]);
  assert.equal(retry.status(), 200);
  const command = retry.request().postDataJSON().command;
  assert.equal(command.kind, 'create');
  assert.equal(command.prompt, uncertain);
  assert.equal(command.compute, 'cpu');
  assert.equal(localPosts, 1);
  assert.equal(transfers, 1);
  assert.deepEqual(errors, []);
  console.log(
    'Two Hive services passed · paired machines, clean Git checkouts, encrypted GPU handoff, saved response, update while running, automatic placement, override, mobile worker, renewed grant, verified Swarm agent and lost-reply review after undo',
  );
} finally {
  await browser.close();
  for (const app of services) await app.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}

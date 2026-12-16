import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { command as commandSchema } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { chooseOption } from './dropdown.ts';
import { reviewShots } from './review-shot.ts';

const shot = reviewShots(process.env.HIVE_ACCOUNT_SHOTS);

// The UI sees a real engine's public thread snapshots. Every provider request
// runs through this script, never through a CLI or a user's connected account.
const account = (label: string) => ({
  id: randomUUID(),
  provider: 'codex' as const,
  connected: true,
  verified: true,
  email: label.toLowerCase() + '@example.invalid',
  label,
});
const a = account('Personal');
const b = account('Work');
const c = { ...account('Studio'), connected: false };
const profiles = [a, b];
const peer = 'b'.repeat(43);
const deviceId = 'a'.repeat(43);
const gib = 1024 ** 3;
let startCompact!: () => void, finishCompact!: () => void;
const starting = new Promise<void>((resolve) => (startCompact = resolve));
const finishing = new Promise<void>((resolve) => (finishCompact = resolve));
const engine = new Engine({
  db: ':memory:',
  cwd: tmpdir(),
  available: ['codex'],
  blocked: () => null,
  autoTitles: () => false,
  run: async ({ accountId, prompt, emit }) => {
    if (prompt.includes('reported reset')) {
      emit({
        type: 'usage',
        windows: [{ label: '5h', usedPercent: 100, status: 'rejected', resetsAt: Date.now() + 3600000 }],
      });
      throw Error('Usage limit reached');
    }
    if (prompt.includes('pause here')) throw Error('Usage limit reached');
    emit({ type: 'session', text: randomUUID() });
    if (prompt.includes('First turn')) {
      emit({ type: 'usage', context: { used: 92000, limit: 100000 } });
      await starting;
      emit({ type: 'status', text: 'Compacting context…', compaction: 'started' });
      await finishing;
      emit({ type: 'status', text: 'Context compacted', compaction: 'completed' });
      emit({ type: 'usage', context: { used: 12000, limit: 100000 } });
    }
    emit({
      type: 'text',
      text: 'Fixture response',
      model: accountId === a.id ? 'personal-reported' : 'work-reported',
    });
  },
});
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const app = await serve({
    db: ':memory:',
    cwd: tmpdir(),
    port: 0,
    limit: 1,
    available: ['demo'],
    discover: async () => {
      throw Error('offline');
    },
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 }, reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.name));
    page.setDefaultTimeout(10000);
    await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
    await page.route('**/api/state', async (route) => {
      const response = await route.fetch();
      const base = await response.json();
      const now = Date.now();
      await route.fulfill({
        json: {
          ...base,
          installed: ['codex', 'demo'],
          checkingAccounts: false,
          accounts: profiles,
          usage: engine.usage,
          threads: engine.list.map(({ session, ...t }) => t),
          render: { ...base.render, now },
          hardware: { ...base.hardware, local: { ...base.hardware.local, gpus: [] } },
          handoff: { deviceId, state: null, placement: { allowed: [peer], costs: {} } },
          machines: [
            {
              id: peer,
              name: 'Studio PC',
              lastReportAt: now,
              capabilities: {
                os: 'Windows',
                arch: 'x64',
                logicalCores: 16,
                memoryBytes: 32 * gib,
                gpus: [{ name: 'NVIDIA RTX 4090', vramBytes: 24 * gib }],
                encoders: [],
              },
              activity: {
                agents: 0,
                cpuPercent: 5,
                memoryAvailable: 22 * gib,
                diskTotal: 500 * gib,
                diskAvailable: 320 * gib,
                onBattery: false,
                taskGrant: {
                  code: '012345abcdef',
                  forDevice: deviceId,
                  provider: 'codex',
                  expiresAt: now + 300000,
                },
              },
            },
          ],
        },
      });
    });
    await page.route('**/api/accounts', async (route) => {
      const { kind, id } = route.request().postDataJSON();
      if (kind === 'confirm' && id === c.id) {
        c.connected = true;
        return route.fulfill({ json: true });
      }
      if (kind === 'effort') return route.fulfill({ json: null });
      if (kind !== 'models') return route.fulfill({ json: [] });
      const name = id === a.id ? 'personal-default' : id === b.id ? 'work-default' : 'studio-default';
      await route.fulfill({
        json: [
          { id: name, name, recommended: true, effort: 'medium', efforts: ['low', 'medium', 'high'] },
          { id: 'saved-choice', name: 'Saved choice', recommended: false },
        ],
      });
    });
    const sent: unknown[] = [];
    await page.route('**/api/task-handoff', async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: 'fixture-receipt' });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const picker = page.locator('.model-trigger');
    const check = async (model: string, label = model) => {
      await picker.filter({ hasText: label }).waitFor();
      assert.ok((await picker.getAttribute('data-tip'))?.includes(model));
    };
    const id = engine.command(randomUUID(), {
      kind: 'create',
      provider: 'codex',
      accountId: a.id,
      prompt: 'First turn',
    });
    engine.tick();
    await page.goto(app.origin + '/#' + id);
    const meter = page.locator('.context-meter');
    await page.getByRole('img', { name: /Context · 92%/ }).waitFor();
    assert.match((await meter.getAttribute('data-tip'))!, /92,000 of 100,000/);
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    startCompact();
    await refresh();
    await page.locator('.chat-notice').filter({ hasText: 'Compacting context…' }).waitFor();
    await page.locator('.context-meter[data-busy=true]').waitFor();
    const spin = await meter.locator('circle:last-child').evaluate((el) => {
      const animation = el.getAnimations().find((a) => a instanceof CSSAnimation)!;
      animation.pause();
      animation.currentTime = 250;
      return getComputedStyle(el).transform;
    });
    assert.match(spin, /^matrix\(0, 1, -1, 0/);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => {
      const arc = document.querySelector('.context-meter[data-busy=true] circle:last-child');
      return matchMedia('(prefers-reduced-motion: reduce)').matches && arc?.getAnimations().length === 0;
    });
    finishCompact();
    await refresh();
    await page.getByRole('img', { name: /Context · 12%/ }).waitFor();
    await button('Dismiss compaction notice').click();
    await check('personal-reported');
    engine.command(randomUUID(), { kind: 'configure', id, provider: 'codex', accountId: b.id });
    await page.reload();
    await check('work-default');
    assert.equal(await meter.getAttribute('data-tip'), 'Waiting for context usage');
    assert.ok((await picker.getAttribute('data-tip'))?.includes('Work'));
    engine.command(randomUUID(), { kind: 'send', id, mode: 'queue', prompt: 'Second turn' });
    engine.tick();
    await page.reload();
    await check('work-reported');
    engine.command(randomUUID(), { kind: 'send', id, mode: 'queue', prompt: 'pause here' });
    engine.tick();
    await page.reload();
    await button('Switch to Personal').waitFor();
    page.once('dialog', (d) => void d.accept());
    await page.route(
      '**/api/command',
      async (route) => {
        const { key, command } = route.request().postDataJSON();
        assert.equal(command.kind, 'resume');
        engine.command(key, commandSchema.parse(command));
        await route.fulfill({ json: id });
      },
      { times: 1 },
    );
    await Promise.all([page.waitForResponse('**/api/command'), button('Switch to Personal').click()]);
    await page.reload();
    await check('personal-default');
    assert.equal(engine.list[0].accountId, a.id);
    assert.equal(engine.list[0].session, undefined);
    assert.equal(engine.list[0].messages.filter((m) => m.role === 'assistant').length, 2);
    // A stored model remains in force unless the draft explicitly opts out.
    await page.evaluate((pref) => localStorage.setItem('hive.defaultModel', JSON.stringify(pref)), {
      provider: 'codex',
      accountId: b.id,
      model: 'saved-choice',
    });
    await page.goto(app.origin);
    await page.reload();
    await check('saved-choice', 'Saved choice');
    const draft = page.getByLabel('Message', { exact: true });
    await draft.fill('Run a GPU-only simulation. GPU required.');
    await button('Task hardware · GPU required').click();
    const reset = button('Use provider default for this draft');
    await reset.waitFor();
    assert.equal(await button('Keep here').count(), 0);
    assert.equal(await page.getByText('On send', { exact: true }).count(), 0);
    const dialog = page.getByRole('dialog', { name: 'Task hardware' });
    await shot('hive-pinned-task', dialog);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await reset.click();
    await page.waitForFunction(() => {
      const el = document.querySelector('.composer .route-slot');
      return !!el && +getComputedStyle(el).opacity > 0 && +getComputedStyle(el).opacity < 1;
    });
    await page.getByText('On send', { exact: true }).waitFor();
    await button('Close task hardware').click();
    await dialog.waitFor({ state: 'detached' });
    await check('work-default');
    await button('Keep here').waitFor();
    assert.deepEqual(sent, []);
    await page.setViewportSize({ width: 390, height: 844 });
    const composer = page.locator('.composer');
    assert.ok(await composer.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await shot('hive-draft-default', composer);
    await Promise.all([page.waitForResponse('**/api/task-handoff'), draft.press('Enter')]);
    assert.deepEqual(sent, [
      {
        kind: 'send',
        provider: 'codex',
        accountId: b.id,
        peer,
        code: '012345abcdef',
        compute: 'auto',
        prompt: 'Run a GPU-only simulation. GPU required.',
        automatic: true,
      },
    ]);
    await page.goto(app.origin);
    await page.reload();
    await check('saved-choice', 'Saved choice');
    // Release the previously resumed turn before testing the next writer.
    engine.command(randomUUID(), { kind: 'stop', id });
    // A profile with a reported reset can opt in to one retry.
    const paused = engine.command(randomUUID(), {
      kind: 'create',
      provider: 'codex',
      accountId: b.id,
      prompt: 'Wait for reported reset',
    });
    engine.tick();
    await new Promise<void>((done) => setImmediate(done));
    assert.equal(engine.list.find((t) => t.id === paused)?.status, 'blocked');
    await page.goto(app.origin + '/#' + paused);
    await page.reload();
    const limit = page.getByRole('button', { name: /Sleep until reset/ });
    await limit.waitFor();
    const thread = engine.list.find((t) => t.id === paused)!;
    const at = engine.usage.find((account) => account.accountId === b.id)!.windows[0].resetsAt;
    await page.route(
      '**/api/command',
      async (route) => {
        const { key, command } = route.request().postDataJSON();
        assert.deepEqual(command, { kind: 'sleepUntilReset', id: paused, item: thread.queue[0].id, at });
        engine.command(key, commandSchema.parse(command));
        await route.fulfill({ json: paused });
      },
      { times: 1 },
    );
    await Promise.all([page.waitForResponse('**/api/command'), limit.click()]);
    await page.reload();
    await page
      .locator('.thread-controls')
      .getByText(/^Until /)
      .waitFor();
    assert.equal(thread.status, 'sleeping');
    assert.equal(thread.wakeAt, at);
    assert.equal(thread.accountId, b.id);
    // Editing a future task's target must name the new profile and bind its revision.
    const scheduled = engine.command(randomUUID(), {
      kind: 'create',
      provider: 'codex',
      accountId: b.id,
      prompt: 'Scheduled check',
      at: Date.now() + 3600000,
      interval: 'hourly',
    });
    const planned = engine.list.find((t) => t.id === scheduled)!;
    await page.setViewportSize({ width: 1180, height: 810 });
    await page.goto(app.origin + '/#' + scheduled);
    await page.reload();
    await check('work-default');
    await picker.click();
    // Changing only reasoning leaves the scheduled target untouched.
    const slider = page.getByRole('slider', { name: 'Reasoning for work-default' });
    await slider.waitFor();
    await page.route(
      '**/api/command',
      async (route) => {
        const { key, command } = route.request().postDataJSON();
        assert.equal(command.kind, 'configure');
        assert.equal(command.effort, 'high');
        assert.equal(command.scheduleRevision, undefined);
        engine.command(key, commandSchema.parse(command));
        await route.fulfill({ json: scheduled });
      },
      { times: 1 },
    );
    await Promise.all([page.waitForResponse('**/api/command'), slider.press('End')]);
    assert.equal(planned.effort, 'high');
    await page.reload();
    await check('work-default');
    await picker.click();
    await page.locator('.pick-model').filter({ hasText: 'Saved choice' }).click();
    await button('Switch model').waitFor();
    await button('Back').click();
    await page.locator('.pick-model').filter({ hasText: 'personal-default' }).click();
    await page
      .locator('.confirm-switch')
      .filter({ hasText: /future scheduled prompts and attachments will use personal@example.invalid/ })
      .waitFor();
    assert.equal(planned.accountId, b.id);
    await page.route(
      '**/api/command',
      async (route) => {
        const { key, command } = route.request().postDataJSON();
        assert.equal(command.scheduleRevision, planned.schedule?.revision);
        assert.equal(command.effort, 'high');
        engine.command(key, commandSchema.parse(command));
        await route.fulfill({ json: scheduled });
      },
      { times: 1 },
    );
    await Promise.all([page.waitForResponse('**/api/command'), button('Switch account').click()]);
    assert.equal(planned.accountId, a.id);
    assert.equal(planned.model, 'personal-default');
    assert.equal(planned.schedule?.prompt, 'Scheduled check');
    // Leave the first turn queued. No chat history exists yet, but switching
    // accounts would send both the prompt and its file to another profile.
    const queued = engine.command(randomUUID(), {
      kind: 'create',
      provider: 'codex',
      accountId: b.id,
      prompt: 'Review [File 1] before starting.',
      attachments: [
        { marker: '[File 1]', name: 'brief.txt', data: Buffer.from('Fixture').toString('base64') },
      ],
    });
    const first = engine.list.find((t) => t.id === queued)!;
    const staged = structuredClone(first.queue);
    assert.equal(first.status, 'queued');
    assert.equal(first.messages.length, 0);
    assert.equal(staged[0].attachments?.[0].name, 'brief.txt');
    let switches = 0;
    await page.route('**/api/command', async (route) => {
      const { key, command } = route.request().postDataJSON();
      switches++;
      assert.equal(command.kind, 'configure');
      assert.equal(command.id, queued);
      assert.equal(command.accountId, a.id);
      assert.equal(command.model, 'personal-default');
      engine.command(key, commandSchema.parse(command));
      await route.fulfill({ json: queued });
    });
    await page.goto(app.origin + '/#' + queued);
    await page.reload();
    await check('work-default');
    const file = page.locator('.queued-message').getByText('brief.txt', { exact: true });
    await file.waitFor();
    const personal = page.locator('.pick-model').filter({ hasText: 'personal-default' });
    const confirm = page.locator('.confirm-switch').filter({ hasText: a.email });
    await picker.click();
    await personal.click();
    await confirm.waitFor();
    await button('Back').click();
    await personal.waitFor();
    assert.equal(switches, 0);
    assert.equal(first.accountId, b.id);
    assert.deepEqual(first.queue, staged);
    // A second window changes the source model while confirmation is open.
    // Observe the new snapshot without reloading or dismissing the prompt.
    await personal.click();
    await confirm.waitFor();
    engine.command(randomUUID(), {
      kind: 'configure',
      id: queued,
      provider: 'codex',
      accountId: b.id,
      model: 'saved-choice',
    });
    await check('saved-choice', 'Saved choice');
    await button('Switch account').waitFor({ state: 'hidden' });
    assert.equal(switches, 0);
    assert.equal(first.accountId, b.id);
    assert.equal(first.messages.length, 0);
    assert.deepEqual(first.queue, staged);
    // A fresh confirmation applies exactly once and keeps the staged work.
    await page.reload();
    await check('saved-choice', 'Saved choice');
    await picker.click();
    await personal.click();
    await confirm.waitFor();
    assert.equal(switches, 0);
    await Promise.all([page.waitForResponse('**/api/command'), button('Switch account').click()]);
    await check('personal-default');
    await file.waitFor();
    assert.equal(switches, 1);
    assert.equal(first.accountId, a.id);
    assert.equal(first.model, 'personal-default');
    assert.equal(first.status, 'queued');
    assert.deepEqual(first.queue, staged);
    await page.unroute('**/api/command');
    // A draft stays with the profile it was composed under, even when Settings
    // is opened on another chat. Check the actual upload and target at send.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const note = { name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('Work draft fixture') };
    const stageWork = async () => {
      assert.ok((await picker.getAttribute('data-tip'))?.includes('Work'));
      await draft.fill('Review this draft');
      await draft.press('End');
      await page.locator('.composer input[type=file]').setInputFiles(note);
      await button('Remove draft.txt').waitFor();
      await page.locator('[data-thread-id="' + queued + '"] .thread-link').click();
      await file.waitFor();
      await button('Settings').click();
      await button('Models').click();
    };
    const sendWork = async (model: string, label = model) => {
      await button('New thread').click();
      await button('Remove draft.txt').waitFor();
      await check(model, label);
      assert.ok((await picker.getAttribute('data-tip'))?.includes('Work'));
      await page.route(
        '**/api/command',
        async (route) => {
          const { key, command } = route.request().postDataJSON();
          const created = engine.command(key, commandSchema.parse(command));
          await route.fulfill({ json: created });
        },
        { times: 1 },
      );
      const [response] = await Promise.all([page.waitForResponse('**/api/command'), button('Send').click()]);
      const { command } = response.request().postDataJSON();
      assert.equal(command.kind, 'create');
      assert.equal(command.accountId, b.id);
      assert.equal(command.model, model);
      assert.equal(command.prompt.trim(), 'Review this draft [File 1]');
      assert.deepEqual(command.attachments, [
        { marker: '[File 1]', name: note.name, data: note.buffer.toString('base64') },
      ]);
      await page.locator('.queued-message').getByText(note.name, { exact: true }).waitFor();
    };
    await button('New thread').click();
    await check('saved-choice', 'Saved choice');
    await stageWork();
    await chooseOption(page.getByLabel('Default model', { exact: true }), a.id + ':personal-default');
    await page.getByLabel('Close settings').click();
    await sendWork('saved-choice', 'Saved choice');
    await button('New thread').click();
    await check('personal-default');
    assert.ok((await picker.getAttribute('data-tip'))?.includes('Personal'));
    assert.equal(await button('Remove draft.txt').count(), 0);

    // Confirming a newly verified profile must not clear a manual override
    // on the hidden draft either. Only the mocked confirm action runs here.
    profiles.push(c);
    await picker.click();
    await page.locator('.pick-model').filter({ hasText: 'work-default' }).click();
    await check('work-default');
    await stageWork();
    await button('Providers').click();
    await page.locator('.connect-row').filter({ hasText: c.email }).click();
    await button('Use this account').click();
    await page.locator('.provider-settings .connect-row').filter({ hasText: c.email }).waitFor();
    await button('Close settings').click();
    await file.waitFor();
    assert.equal(c.connected, true);
    await sendWork('work-default');
    profiles.pop();
    // A stale automatic selection must never silently charge the next profile.
    await page.evaluate((id) => {
      localStorage.removeItem('hive.defaultModel');
      localStorage.setItem('hive.account', id);
      history.replaceState(null, '', '/');
    }, a.id);
    a.connected = false;
    await page.reload();
    await picker.filter({ hasText: 'Select account' }).waitFor();
    await page.getByLabel('Message', { exact: true }).fill('Keep this on my own account');
    assert.ok(await button('Send').isDisabled());
    await picker.click();
    await page.locator('.pick-model').filter({ hasText: 'work-default' }).click();
    await check('work-default');
    assert.ok(await button('Send').isEnabled());
    assert.equal(await page.evaluate(() => localStorage.getItem('hive.account')), b.id);
    await draft.clear();
    await page.waitForFunction(() => !sessionStorage.getItem('hive.composer.v1'));

    // Simulate only the account service. No login process is launched.
    const consoleAccount = { ...account('Studio'), provider: 'claude', billing: 'api', connected: false };
    const unknown = {
      ...consoleAccount,
      id: randomUUID(),
      label: 'Unknown',
      email: undefined,
      verified: false,
      unconfirmed: true,
    };
    const wrong = {
      ...unknown,
      id: randomUUID(),
      label: 'Wrong',
      email: consoleAccount.email,
      unconfirmed: false,
      mismatch: true,
    };
    const setupState = await (await page.request.get(app.origin + '/api/state')).json();
    let consoleOnly = true;
    await page.route('**/api/state', (route) =>
      route.fulfill({
        json: {
          ...setupState,
          checkingAccounts: false,
          installed: ['claude', 'codex'],
          desktopLogin: true,
          accounts: consoleOnly ? [{ ...consoleAccount, connected: true }] : [consoleAccount, unknown, wrong],
        },
      }),
    );
    let checks = 0;
    await page.route('**/api/accounts', (route) => {
      const { kind } = route.request().postDataJSON();
      if (kind === 'verify') checks++;
      if (kind === 'models')
        return route.fulfill({ json: [{ id: 'test', name: 'Test', recommended: true }] });
      return route.fulfill({ json: kind === 'add' ? unknown.id : null });
    });
    await page.evaluate(() => {
      localStorage.clear();
      history.replaceState(null, '', '/');
    });
    await page.reload();
    // A new browser profile has no previous billing decision. Require a
    // choice before the only connected account can receive a paid task.
    await picker.filter({ hasText: 'Select account' }).waitFor();
    await draft.fill('Choose an account before sending');
    assert.ok(await button('Send').isDisabled());
    await draft.clear();
    await page.waitForFunction(() => !sessionStorage.getItem('hive.composer.v1'));
    await page.evaluate((id) => localStorage.setItem('hive.account', id), consoleAccount.id);
    await page.reload();
    await picker.filter({ hasText: 'API billing' }).waitFor();
    await page.evaluate(() => localStorage.clear());
    consoleOnly = false;
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.reload();
    await page
      .locator('.connect-row')
      .filter({ hasText: /^Studio/ })
      .getByText(/API billing/)
      .click();
    await page.getByText(/costs money per token/).waitFor();
    await page.locator('.profile-summary').getByText('API billing').waitFor();
    const accountBody = page.locator('.account-body');
    await shot('billing-confirm', accountBody);
    await button('Accounts').click();
    await page.locator('.connect-row').filter({ hasText: 'Wrong' }).click();
    await page
      .getByRole('alert')
      .filter({ hasText: /email or billing type/ })
      .waitFor();
    await button('Accounts').click();
    await page.locator('.connect-row').filter({ hasText: 'Add Claude' }).click();
    assert.equal(await button('Claude subscription').getAttribute('aria-pressed'), 'true');
    await button('Sign in with Claude subscription').waitFor();
    await shot('billing-subscription', accountBody);
    const frame = await page.locator('.billing-copy').evaluateHandle((copy) => {
      const samples: number[] = [];
      copy.addEventListener(
        'transitionrun',
        () => {
          for (const a of document.getAnimations()) {
            if (a.effect instanceof KeyframeEffect && a.effect.target?.closest('.account-body')) {
              a.pause();
              a.currentTime = 70;
            }
          }
          samples.push(...Array.from(copy.children, (el) => Number(getComputedStyle(el).opacity)));
        },
        { once: true },
      );
      return samples;
    });
    await button('Anthropic Console').click();
    await page.waitForFunction((samples) => samples.length === 2, frame);
    assert.ok((await frame.jsonValue()).every((value) => value > 0 && value < 1));
    await shot('billing-transition', accountBody, true);
    await page.evaluate(() =>
      document.getAnimations().forEach((a) => {
        if (a.playState === 'paused') a.play();
      }),
    );
    await button('Sign in with Anthropic Console').waitFor();
    await page.getByText(/Console organization per token/).waitFor();
    await button('Switch to light mode').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button('Claude subscription').click();
    await button('Anthropic Console').click();
    assert.equal(
      await page.locator('.billing-copy span:last-child').evaluate((el) => getComputedStyle(el).opacity),
      '1',
    );
    await shot('billing-mobile', accountBody);
    const [add] = await Promise.all([
      page.waitForRequest((r) => r.url().endsWith('/api/accounts') && r.postDataJSON().kind === 'add'),
      button('Sign in with Anthropic Console').click(),
    ]);
    assert.equal(add.postDataJSON().billing, 'api');
    assert.equal(add.postDataJSON().provider, 'claude');
    await page.getByRole('alert').filter({ hasText: 'didn’t report an email' }).waitFor();
    await shot('billing-unconfirmed', accountBody);
    await page.waitForTimeout(4200);
    assert.equal(checks, 0);
    assert.deepEqual(errors, []);
    console.log('Session model, quota switch, account isolation and one-draft automatic routing passed');
  } finally {
    await Promise.all(browser.contexts().map((c) => c.close()));
    await app.close();
  }
} finally {
  startCompact();
  finishCompact();
  await engine.close();
  await browser.close();
}

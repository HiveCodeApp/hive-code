import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { phoneAction } from '../packages/contracts/src/phone.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-phone-browser-'));
const shots = process.env.HIVE_PHONE_SHOTS;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
let server: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
try {
  execFileSync('git', ['init', '-q'], { cwd: root, timeout: 5000, windowsHide: true });
  writeFileSync(join(root, 'review.md'), 'Review this change on the phone.\n');
  const app = await serve({
    cwd: root,
    db: ':memory:',
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  server = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  // Each page has its own browser context. Only the desktop gets a session.
  const owner = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
  const device = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  let phone = await device.newPage();
  const issues: string[] = [];
  for (const page of [owner, phone]) {
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => issues.push(error.message));
  }
  const screen = async (name: string) => {
    const width = await phone.evaluate(() => document.documentElement.scrollWidth);
    assert.equal(width, 390, name + ' should fit the phone');
    if (shots) await phone.screenshot({ path: join(shots, 'hive-phone-' + name + '.png') });
  };
  await owner.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await owner.goto(app.origin);
  await button(owner, 'Try the local demo').click();
  await button(owner, 'Settings').click();
  await button(owner, 'Machines').click();
  const access = owner.getByRole('group', { name: 'Phone access', exact: true });
  await access.getByRole('button', { name: 'Watch', pressed: true }).waitFor();
  await access.getByRole('button', { name: 'Control' }).click();
  await access.getByRole('button', { name: 'Pair phone' }).click();
  await access.getByText('Control invitation').waitFor();

  const name = 'Travel phone';
  await phone.goto(app.origin + '/phone');
  await phone.getByLabel('Device name').fill(name);
  await screen('pair');
  await phone.getByLabel('Pairing code').fill(await access.getByLabel('Phone pairing code').inputValue());
  await button(phone, 'Request access').tap();
  await access.getByText(name, { exact: true }).waitFor();
  const fingerprint = (await access.getByLabel(/^Phone fingerprint /).textContent())?.trim() ?? '';
  assert.match(fingerprint, /^[a-f0-9]{4}( [a-f0-9]{4}){2}$/i);
  assert.equal(await phone.getByLabel('Phone fingerprint').textContent(), fingerprint);
  await screen('pending');
  const approve = access.getByRole('button', { name: 'Approve phone' });
  assert.ok(await approve.isDisabled());
  await access.getByRole('checkbox', { name: 'Fingerprints match' }).check();
  await approve.click();
  const revoke = access.getByRole('button', { name: 'Revoke access for ' + name });
  await revoke.waitFor();
  if (shots) await access.screenshot({ path: join(shots, 'hive-phone-owner.png') });
  const start = button(phone, 'New thread');
  await start.waitFor();
  await screen('threads');

  // Freeze the transition at its midpoint before capturing it. A wall-clock
  // delay can miss the whole animation when the shared host is under load.
  await phone.emulateMedia({ reducedMotion: 'no-preference' });
  await phone.evaluate(() => {
    const controller = new AbortController();
    document.addEventListener(
      'animationstart',
      (event) => {
        if (!event.pseudoElement.startsWith('::view-transition-')) return;
        controller.abort();
        for (const animation of document.getAnimations()) {
          const effect = animation.effect;
          if (!(effect instanceof KeyframeEffect) || !effect.pseudoElement?.startsWith('::view-transition-'))
            continue;
          const { delay = 0, duration } = effect.getTiming();
          animation.pause();
          animation.currentTime = delay + Number(duration) / 2;
        }
      },
      { signal: controller.signal },
    );
  });
  await start.tap();
  await phone.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
  await screen('intermediate');
  const opacities = await phone.evaluate(() => {
    const samples: number[] = [];
    for (const animation of document.getAnimations()) {
      if (animation.playState !== 'paused') continue;
      const effect = animation.effect;
      if (effect instanceof KeyframeEffect && effect.pseudoElement) {
        samples.push(Number(getComputedStyle(document.documentElement, effect.pseudoElement).opacity));
      }
      animation.play();
    }
    return samples;
  });
  assert.ok(
    opacities.some((value) => value > 0 && value < 1),
    'Expected a partial crossfade',
  );
  await phone.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  await phone.emulateMedia({ reducedMotion: 'reduce' });
  const motion = await phone.evaluateHandle(() => {
    const events: string[] = [];
    document.addEventListener('animationstart', (event) => {
      if (event.pseudoElement.startsWith('::view-transition-')) events.push(event.pseudoElement);
    });
    return events;
  });
  const message = phone.getByLabel('Message', { exact: true });
  await message.fill('/approval');
  await screen('new');
  // The OS may have a working private forward but no public internet.
  // Retry must probe Hive itself before enabling the controls.
  await phone.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    window.dispatchEvent(new Event('offline'));
  });
  await button(phone, 'Retry connection').tap();
  await phone.getByRole('status').filter({ hasText: 'Live' }).waitFor();
  assert.equal(await message.inputValue(), '/approval');
  // Lose visibility after obtaining the challenge and before dispatch. A
  // never-posted command must leave no receipt and no manual resolution step.
  await phone.evaluate(() => {
    const subtle = crypto.subtle;
    const sign = subtle.sign.bind(subtle);
    subtle.sign = async (algorithm, key, data) => {
      const signature = await sign(algorithm, key, data);
      const envelope = JSON.parse(new TextDecoder().decode(data));
      if (JSON.parse(envelope[4]).kind === 'command') {
        subtle.sign = sign;
        window.dispatchEvent(new Event('pagehide'));
      }
      return signature;
    };
  });
  await button(phone, 'Start thread').tap();
  await phone.getByText(/Request wasn’t sent/).waitFor();
  assert.equal(
    await phone.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith('.receipt'))),
    false,
  );
  assert.equal(app.threads().length, 0);
  assert.equal(await message.inputValue(), '/approval');
  await button(phone, 'Dismiss message').tap();
  await button(phone, 'Start thread').tap();
  await phone.evaluate(() => {
    Reflect.deleteProperty(navigator, 'onLine');
  });
  const allow = button(phone, 'Allow once');
  const ready = phone.getByRole('button', { name: 'Allow once', disabled: false });
  const deny = button(phone, 'Deny');
  await ready.waitFor();
  assert.ok(await deny.isEnabled());
  await screen('approval');
  const [{ id, approval }] = app.threads();
  assert.ok(approval);

  await phone.context().setOffline(true);
  await phone.getByRole('status').filter({ hasText: 'Offline' }).waitFor();
  assert.ok(await allow.isDisabled());
  assert.ok(await deny.isDisabled());
  assert.ok(await button(phone, 'Stop work').isDisabled());
  await screen('offline');
  await phone.context().setOffline(false);
  await ready.waitFor();
  assert.ok(await deny.isEnabled());
  assert.equal(app.threads()[0].approval?.id, approval.id);

  // Lose only the response to the committed decision. Recovery must look up
  // that exact receipt, even if the user tapped twice in the same frame.
  const decisions: string[] = [];
  const receipts: string[] = [];
  await phone.route('**/api/phone/request', async (route) => {
    const action = phoneAction.parse(JSON.parse(route.request().postDataJSON().body));
    if (action.kind === 'receipt') receipts.push(action.key);
    if (action.kind === 'command') {
      assert.deepEqual(action.command, { kind: 'decide', id, approval: approval.id, accept: true });
      decisions.push(action.key);
      if (decisions.length === 1) {
        const committed = await route.fetch();
        assert.equal(committed.status(), 200);
        assert.deepEqual(await committed.json(), { id });
        return route.abort('failed');
      }
    }
    return route.continue();
  });
  await allow.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  const answer = phone.getByText(/Simulated edit confirmed\./).first();
  await phone.getByText('Delivery confirmed.', { exact: true }).waitFor();
  await answer.waitFor();
  await allow.waitFor({ state: 'hidden' });
  await phone
    .getByText(/for real work\./)
    .first()
    .waitFor();
  await screen('answer');
  assert.equal(decisions.length, 1);
  assert.deepEqual(receipts, decisions);
  assert.equal(app.threads().length, 1);
  const [thread] = app.threads();
  assert.equal(thread.status, 'idle');
  assert.equal(thread.messages.filter((m) => m.text === 'Approved once.').length, 1);
  assert.equal(thread.messages.filter((m) => m.role === 'user').length, 1);

  await button(phone, 'Changes').tap();
  const file = button(phone, 'review.md');
  await file.waitFor();
  await screen('changes');
  await file.tap();
  await phone.getByText(/\+Review this change on the phone\./).waitFor();
  await screen('diff');
  await button(phone, 'Back to changes').tap();
  await file.waitFor();
  await button(phone, 'Back to thread').tap();
  await answer.waitFor();
  await button(phone, 'Threads').tap();
  const row = phone.getByRole('button', { name: /\/approval/ });
  await row.waitFor();
  await screen('recent');
  await row.tap();
  await answer.waitFor();
  assert.deepEqual(await motion.jsonValue(), [], 'Reduced motion should skip view transitions');
  await phone.reload();
  await answer.waitFor();
  assert.equal((await phone.request.get(app.origin + '/api/state')).status(), 401);

  // The OS discards the WebView between the computer committing a Swarm and
  // the phone receiving its reply. Reopen with the same key, no session data.
  await phone.unroute('**/api/phone/request');
  await button(phone, 'Threads').tap();
  await button(phone, 'New thread').tap();
  await button(phone, 'Swarm').tap();
  await phone.getByText(/^Coordinator · /).waitFor();
  const prompt = '/approval';
  await message.fill(prompt);
  await button(phone, 'Threads').tap();
  await button(phone, 'New thread').tap();
  await button(phone, 'Use current settings').waitFor();
  assert.ok(await button(phone, 'Start thread').isDisabled());
  assert.equal(await message.inputValue(), prompt);
  assert.ok(!(await message.isEditable()));
  await button(phone, 'Swarm').tap();
  await button(phone, 'Use current settings').waitFor({ state: 'hidden' });
  assert.ok(await message.isEditable());
  await screen('new-swarm');
  const teamRequests: string[] = [];
  const teamLookups: string[] = [];
  await phone.route('**/api/phone/request', async (route) => {
    const action = phoneAction.parse(JSON.parse(route.request().postDataJSON().body));
    if (action.kind !== 'command') return route.continue();
    assert.ok(action.command.kind === 'create' && action.command.chatMode === 'swarm');
    teamRequests.push(action.key);
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await device.setOffline(true);
    return route.abort('failed');
  });
  await button(phone, 'Start thread').tap();
  await phone.getByRole('status').filter({ hasText: 'Offline' }).waitFor();
  assert.equal(teamRequests.length, 1);
  const durable = await phone.evaluate(() =>
    Object.entries(localStorage).filter(([key]) => key.startsWith('hive.phone.')),
  );
  assert.equal(durable.find(([key]) => key.endsWith('.receipt'))?.[1], teamRequests[0]);
  assert.ok(!JSON.stringify(durable).includes(prompt));
  await phone.close();
  await device.setOffline(false);
  phone = await device.newPage();
  phone.setDefaultTimeout(15000);
  phone.on('pageerror', (e) => issues.push(e.message));
  await phone.route('**/api/phone/request', async (route) => {
    const action = phoneAction.parse(JSON.parse(route.request().postDataJSON().body));
    if (action.kind === 'receipt') teamLookups.push(action.key);
    if (action.kind === 'command' && action.command.kind === 'create') teamRequests.push(action.key);
    return route.continue();
  });
  await phone.goto(app.origin + '/phone');
  await phone.getByText('Delivery confirmed.', { exact: true }).waitFor();
  await phone.getByText('Started 2 swarm agents.').waitFor();
  assert.deepEqual(teamLookups, teamRequests);
  assert.equal(teamRequests.length, 1);
  assert.equal(app.threads().length, 4);
  assert.equal(
    await phone.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith('.receipt'))),
    false,
  );
  await button(phone, 'Open agent 1 · Needs you').waitFor();
  await screen('reopened-team');
  await button(phone, 'Open agent 1 · Needs you').tap();
  await button(phone, 'Allow once').waitFor();
  await button(phone, 'Team lead').tap();
  await button(phone, 'Open agent 1 · Needs you').waitFor();
  await button(phone, 'Stop work').tap();
  await button(phone, 'Confirm stop').tap();
  await phone.getByText('Stopped', { exact: true }).first().waitFor();
  await revoke.click();
  await Promise.all([
    phone.waitForResponse((r) => r.url().startsWith(app.origin + '/api/phone/') && r.status() === 403),
    access.getByRole('button', { name: 'Confirm revocation' }).click(),
  ]);
  await revoke.waitFor({ state: 'hidden' });
  await phone.getByText('Access revoked', { exact: true }).waitFor();
  await phone.getByText('Started 2 swarm agents.').waitFor({ state: 'hidden' });
  assert.ok(await phone.getByLabel('Message', { exact: true }).isHidden());
  await screen('revoked');
  assert.deepEqual(issues, []);
  console.log('Phone browser passed pairing, reconnect, one approval, changes, reload and revocation.');
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await server?.close();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

import assert from 'node:assert/strict';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { mkdtempDisposable, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page, type Locator } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { demo } from '../packages/core/src/demo.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { bundledExtensions } from '../packages/extensions/src/bundled.ts';
import { startPairs } from '../packages/extensions/src/pairs.ts';
import { arcadeGames } from '../packages/extensions/src/games.ts';
import { parseManifest } from '../packages/extensions/src/manifest.ts';
import { signManifest } from '../packages/extensions/src/verification.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';

const secret = randomUUID();
await using project = await mkdtempDisposable(join(tmpdir(), 'hive-extension-ui-'));
const app = await serve({
  secret,
  port: 0,
  cwd: project.path,
  db: ':memory:',
  limit: 2,
  available: ['demo'],
  simulation: demo(1),
  sampleHost: () => syntheticSample(),
  sampleGpu: async () => [],
  discover: async () => basicInventory(),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
const issues: string[] = [];
const shots = process.env.HIVE_M7_SHOTS;
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
function observe(page: Page) {
  page.setDefaultTimeout(9500);
  page.on('pageerror', (e) => issues.push(e.stack ?? e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy|uncaught/i.test(m.text())) issues.push(m.text());
  });
}
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: join(shots, name + '.png') });
}
async function api(page: Page, data?: unknown): Promise<Snapshot> {
  return page.evaluate(async (body) => {
    if (body) {
      const r = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: crypto.randomUUID(), command: body }),
      });
      if (!r.ok) throw Error('Demo command failed');
    }
    return (await fetch('/api/state')).json();
  }, data);
}
async function fits(control: Locator) {
  assert.ok(await control.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
}
async function checkFade(control: Locator, trigger: () => Promise<void>) {
  // Start observing before the click. A slow round trip to Playwright can
  // outlast a short fade, even when the browser painted intermediate frames.
  const sample = await control.evaluateHandle((element) => {
    const result = { opacity: -1 };
    const once = new AbortController();
    element.addEventListener(
      'transitionrun',
      (event) => {
        if (event.target !== element || (event as TransitionEvent).propertyName !== 'opacity') return;
        const transition = element
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
        if (transition && transition.effect) {
          const { duration, delay = 0 } = transition.effect.getTiming();
          transition.currentTime = Number(duration) / 2 + delay;
          result.opacity = Number(getComputedStyle(element).opacity);
          once.abort();
        }
      },
      { signal: once.signal },
    );
    return result;
  });
  await trigger();
  await control.page().waitForFunction((frame) => frame.opacity >= 0, sample);
  const { opacity } = await sample.jsonValue();
  await sample.dispose();
  assert.ok(opacity > 0 && opacity < 1);
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, hasTouch: true });
  const page = await context.newPage();
  observe(page);
  const click = (name: string) => button(page, name).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const arcade = page.getByRole('dialog', { name: 'Agent Arcade' });
  const group = (name: string) => settings.getByRole('group', { name, exact: true });
  const launchFromArcade = async (name: string) => {
    await group(name).getByRole('switch', { checked: true }).waitFor();
    assert.equal(await button(settings, 'Play').count(), 0);
    await button(settings, 'Close settings').click();
    await click('Open Agent Arcade');
    await arcade.getByRole('group', { name: 'Choose game' }).getByText(name, { exact: true }).click();
  };
  const pulse = group('Pulse Pairs');
  const board = arcade.locator('.pulse-grid');
  const card = (index: number) => board.locator('.pulse-card').nth(index);
  const decisions: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/command')) decisions.push(r.postDataJSON().command.kind);
  });
  // A worker that never replies must be contained. No errors need to escape
  // the game to trip the deadline.
  await page.addInitScript(() => {
    const Original = window.Worker;
    window.Worker = class extends Original {
      override postMessage(message: unknown) {
        if (this.nameMarker && document.documentElement.hasAttribute('data-hang')) return;
        super.postMessage(message);
      }
      readonly nameMarker: boolean;
      constructor(url: string | URL, opts?: WorkerOptions) {
        super(url, opts);
        this.nameMarker = opts?.name === 'hive-extension-v1';
      }
    };
  });
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await click('Unlock workspace');
  await click('Try the local demo');
  await click('Settings');
  await click('Extensions');
  await pulse.waitFor();
  const icons = await settings
    .locator('.plug-summary [data-art]')
    .evaluateAll((items) => items.map((item) => getComputedStyle(item).backgroundImage));
  assert.equal(
    new Set(icons).size,
    arcadeGames.length + 1,
    'all built-in games, including Pulse Pairs, have distinct icons',
  );
  assert.ok(icons.every((icon) => icon.startsWith('url(')));
  await page.waitForTimeout(300);
  await shot(page, 'library');
  await fits(settings);
  const floe = group('Floe Fox');
  const info = button(floe, 'Floe Fox access');
  const tip = floe.locator('[role=tooltip]');
  await checkFade(tip, () => info.hover());
  assert.deepEqual(await tip.locator('.plug-chip').allTextContents(), [
    'Agent color',
    'Work mode',
    'Active job count',
    'Power saving',
  ]);
  await tip.getByText('No chat or approval access').waitFor();
  await page.waitForTimeout(330);
  await shot(page, 'hover');
  await checkFade(tip, () => page.mouse.move(0, 0));
  await tip.waitFor({ state: 'hidden' });
  await button(floe, 'Floe Fox').focus();
  await page.keyboard.press('Tab');
  await tip.waitFor();
  await page.waitForTimeout(330);
  await shot(page, 'focus');
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });
  assert.equal(await button(floe, 'Floe Fox').getAttribute('aria-expanded'), 'false');
  assert.equal(await pulse.getByRole('switch').getAttribute('aria-checked'), 'false');
  await checkFade(pulse.locator('.plug-fold').first(), () => pulse.getByRole('switch').click());
  await page.waitForTimeout(530);
  await shot(page, 'permission');
  assert.ok(
    await button(pulse, 'Allow and enable').evaluate(
      (button) =>
        button.getBoundingClientRect().bottom <= button.closest('dialog')!.getBoundingClientRect().bottom,
    ),
  );
  await button(pulse, 'Allow and enable').click();
  await launchFromArcade('Pulse Pairs');
  await board.waitFor();
  await page.waitForTimeout(280);
  assert.equal(await board.locator('button').count(), 12);
  await shot(page, 'game');
  await click('Expand game');
  await button(arcade, 'Fit to window').waitFor();
  assert.equal(await button(arcade, 'Fullscreen').count(), 0);
  await page.keyboard.press('F11');
  await button(arcade, 'Exit fullscreen').waitFor();
  assert.equal(await button(arcade, 'Fit to window').count(), 0);
  assert.ok(await page.evaluate(() => document.fullscreenElement === document.documentElement));
  await click('Exit fullscreen');
  await click('Fit to window');
  await board.waitFor();

  const entry = bundledExtensions.find((m) => m.id === 'hive.pulse-pairs');
  assert.ok(entry?.kind === 'game' && entry.game.template === 'pairs');
  const { deck } = startPairs(entry.game);
  const other = deck.findIndex((value) => value !== deck[0]);
  await checkFade(card(0).locator('.pulse-front'), () => card(0).press('Enter'));
  await board.locator('[data-face=open]').waitFor();
  await card(other).tap();
  await arcade.locator('[data-mismatch=true]').waitFor();
  await api(page, { kind: 'create', provider: 'demo', isolated: false, prompt: '/approval private-marker' });
  const notice = button(arcade, 'Waiting for you');
  await notice.waitFor();
  assert.equal(await arcade.locator('.pulse-signals [data-active=true]').count(), 1);
  assert.doesNotMatch(await arcade.innerText(), /private-marker|simulated edit/);
  assert.ok(await button(arcade, 'All games').isEnabled());
  await arcade.locator('[data-mismatch=true]').waitFor({ state: 'hidden' });
  assert.equal(await board.locator('[data-face=open]').count(), 0);
  await card(0).tap();
  await board.locator('[data-face=open]').waitFor();
  await click('Dock activity');
  await arcade.waitFor({ state: 'detached' });
  await button(page, 'Waiting for you').waitFor();
  await click('Resume Arcade');
  await board.locator('[data-face=open]').waitFor();
  await arcade.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  assert.deepEqual(decisions, ['create']);
  await shot(page, 'approval');

  const peer = await page.context().newPage();
  observe(peer);
  await peer.goto(app.origin);
  await button(peer, 'Settings').click();
  await button(peer, 'Extensions').click();
  const otherSwitch = peer.getByRole('switch', { name: 'Pulse Pairs' });
  const before = (await api(page)).threads[0];
  await otherSwitch.click();
  await board.waitFor({ state: 'detached' });
  await notice.waitFor();
  assert.deepEqual((await api(page)).threads[0], before);
  assert.ok(before.approval);
  await notice.click();
  await page.waitForURL('**/#' + before.id);
  await click('Deny');
  await page.getByText('Edit declined.').waitFor();
  assert.deepEqual(decisions, ['create', 'decide']);
  await peer.close();
  await click('Open Agent Arcade');
  await click('Manage extensions');
  await pulse.getByRole('switch').click();
  await button(pulse, 'Allow and enable').click();
  await launchFromArcade('Pulse Pairs');
  await board.waitFor();
  assert.equal(await board.locator('[data-face=down]').count(), 12);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(280);
  await shot(page, 'phone');
  await fits(arcade);
  for (let shape = 0; shape < entry.game.pairs; shape++) {
    await card(deck.indexOf(shape)).tap();
    await card(deck.lastIndexOf(shape)).tap();
  }
  await button(arcade, 'Play again').waitFor();
  await shot(page, 'won');
  assert.equal(await board.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
  await click('Play again');
  await page.locator('[data-round="2"]').waitFor();
  await card(0).tap();
  await board.locator('[data-face=open]').waitFor();
  await click('Dock activity');
  await arcade.waitFor({ state: 'detached' });
  await shot(page, 'pinned');
  assert.ok(
    await page
      .locator('.rush-dock')
      .evaluate(
        (dock) =>
          dock.getBoundingClientRect().bottom <=
          document.querySelector('.conversation')!.getBoundingClientRect().top,
      ),
  );
  await click('Resume Arcade');
  await board.locator('[data-face=open]').waitFor();
  await click('All games');
  await shot(page, 'phone-gallery');
  await fits(arcade);
  await click('Manage extensions');
  await button(settings, 'Workloads').click();
  const planner = group('Parallel planner');
  await button(planner, 'Parallel planner access').tap();
  const access = planner.getByRole('tooltip');
  await access.waitFor();
  assert.deepEqual(await access.locator('.plug-chip').allTextContents(), [
    'CPU load',
    'Free memory',
    'Free disk space',
    'Active job count',
    'Availability',
  ]);
  assert.ok(
    await access.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
    }),
  );
  assert.equal(await button(planner, 'Parallel planner').getAttribute('aria-expanded'), 'false');
  await shot(page, 'planner-access');
  await planner.getByRole('switch').click();
  await button(planner, 'Allow and enable').click();
  await planner.getByText('6 more jobs', { exact: true }).waitFor();
  await planner.getByLabel('CPU cores').fill('4');
  await planner.getByText('1 more job', { exact: true }).waitFor();
  await shot(page, 'planner');
  await fits(settings);
  await planner.getByRole('switch').click();
  await planner.locator('.plug-planner').waitFor({ state: 'detached' });
  assert.equal((await api(page)).extensions?.sample, undefined);

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button(settings, 'Games').click();
  await pulse.waitFor();
  await button(settings, 'Close settings').click();
  await click('Switch to light mode');
  await click('Open Agent Arcade');
  await button(arcade, 'Pulse Pairs').waitFor();
  await page.waitForTimeout(300);
  await shot(page, 'gallery');
  await page.evaluate(() => document.documentElement.toggleAttribute('data-hang', true));
  await click('Pulse Pairs');
  await api(page, { kind: 'create', provider: 'demo', isolated: false, prompt: 'still working' });
  await arcade.getByText(/stopped responding/).waitFor();
  const completed = (await api(page)).threads.find((t) => t.messages.some((m) => m.text === 'still working'));
  assert.equal(completed?.status, 'idle');
  assert.ok(completed?.messages.some((m) => m.role === 'assistant'));
  await button(arcade, 'Thread finished').waitFor();
  await page.evaluate(() => document.documentElement.removeAttribute('data-hang'));
  await click('All games');
  await click('Pulse Pairs');
  await board.locator('[data-face=open]').waitFor();
  await button(arcade, 'Thread finished').click();
  await page.waitForURL('**/#' + completed.id);
  await click('Open Agent Arcade');
  await click('Pulse Pairs');
  await board.locator('[data-face=open]').waitFor();
  assert.equal(await button(arcade, 'Thread finished').count(), 0);
  await click('All games');
  await click('Manage extensions');
  await pulse.waitFor();

  const key = generateKeyPairSync('ed25519').privateKey;
  const sign = (version: string, activity: boolean) =>
    signManifest(
      parseManifest({
        api: 1,
        id: 'lab.stars',
        author: 'Test Lab',
        version,
        name: 'Star Map',
        summary: 'Match three constellations.',
        kind: 'game',
        permissions: activity ? ['activity'] : [],
        game: { template: 'pairs', seed: 5, pairs: 3, palette: 'violet' },
      }),
      key,
    );
  const upload = async (manifest: unknown) => {
    await settings.locator('input[type=file][aria-label="Choose extension file"]').setInputFiles({
      name: 'stars.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(manifest)),
    });
  };
  const custom = group('Star Map');
  await upload({ ...sign('1.0.0', false), name: 'Edited' });
  await settings.getByText(/Choose a compatible Hive API/).waitFor();
  await upload(sign('1.0.0', false));
  await button(settings, 'Install').waitFor();
  await page.waitForTimeout(240);
  await shot(page, 'install');
  await button(settings, 'Install').click();
  await button(custom, 'Star Map access').hover();
  await custom.getByRole('tooltip').getByText('No activity data').waitFor();
  await custom.getByRole('switch').click();
  await launchFromArcade('Star Map');
  await board.waitFor();
  assert.equal(await board.locator('.pulse-card').count(), 6);
  assert.equal(await arcade.locator('.pulse-stage').getAttribute('data-eco'), 'true');
  await click('All games');
  await click('Manage extensions');
  await custom.waitFor();
  await upload(sign('1.1.0', true));
  await settings.getByText(/New access requested/).waitFor();
  await button(settings, 'Install update').click();
  await button(custom, 'Allow and enable').waitFor();
  assert.equal(await custom.getByRole('switch').getAttribute('aria-checked'), 'false');
  await button(custom, 'Allow and enable').click();
  const save = async (view: 'package' | 'report') => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      custom.getByRole('link', { name: 'Save ' + view }).click(),
    ]);
    assert.equal(
      download.suggestedFilename(),
      'Hive-lab.stars-1.1.0' + (view === 'report' ? '-report' : '') + '.json',
    );
    const value = JSON.parse(await readFile(await download.path(), 'utf8'));
    await download.delete();
    return value;
  };
  await button(custom, 'Share JSON').click();
  assert.deepEqual(await save('package'), sign('1.1.0', true));
  await button(custom, 'Report issue').click();
  const details = JSON.parse(await custom.getByLabel('Issue details').inputValue());
  assert.deepEqual(await save('report'), details);
  assert.deepEqual(Object.keys(details).sort(), ['api', 'fingerprint', 'format', 'id', 'sha256', 'version']);
  await button(custom, 'Roll back to 1.0.0').click();
  await button(custom, 'Confirm rollback').click();
  await custom.getByText(/Signed · v1.0.0/).waitFor();
  await custom.getByRole('switch', { disabled: false }).waitFor();
  assert.equal(await custom.getAttribute('data-open'), 'true');
  await button(custom, 'Uninstall').click();
  await button(custom, 'Confirm uninstall').click();
  await custom.waitFor({ state: 'detached' });
  assert.deepEqual(decisions, ['create', 'decide', 'create']);
  assert.deepEqual(issues, []);
  console.log(
    'Extension library, grants, non-blocking notices, revocation, recovery, games, planner and offline sharing passed.',
  );
} finally {
  await browser.close();
  await app.close();
}

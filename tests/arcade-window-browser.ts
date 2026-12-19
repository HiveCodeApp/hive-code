import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';
import type { ArcadeAction } from '../packages/contracts/src/updates.ts';
import { demo } from '../packages/core/src/demo.ts';
import { parseArcadeFrame, type ArcadeFrame } from '../packages/extensions/src/popout.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';

const secret = randomUUID();
const simulate = demo(1);
await using project = await mkdtempDisposable(join(tmpdir(), 'hive-arcade-window-'));
const app = await serve({
  secret,
  port: 0,
  cwd: project.path,
  db: ':memory:',
  limit: 2,
  available: ['demo'],
  simulation: async (input) => {
    if (input.prompt.startsWith('HIVE_GOAL')) {
      input.emit({ type: 'text', text: 'Which option?\nHIVE_GOAL: BLOCKED Need a choice' });
      return;
    }
    await simulate(input);
  },
  sampleHost: () => syntheticSample(),
  sampleGpu: async () => [],
  discover: async () => basicInventory(),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (error) => {
  await app.close();
  throw error;
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
try {
  // Each browser.newPage gets a separate context, like the desktop window's private partition.
  const owner = await browser.newPage();
  const child = await browser.newPage({ viewport: { width: 820, height: 660 } });
  const issues: string[] = [];
  const commands: string[] = [];
  const frames: ArcadeFrame[] = [];
  const actions: unknown[][] = [];
  let receiving = false;
  for (const page of [owner, child]) {
    page.setDefaultTimeout(12_000);
    page.on('pageerror', (error) => issues.push(error.message));
  }
  owner.on('request', (r) => {
    if (r.url().endsWith('/api/command')) commands.push(r.postDataJSON().command.kind);
  });
  child.context().on('request', (r) => {
    if (/^\/api(?:\/|$)/.test(new URL(r.url()).pathname)) issues.push('Detached renderer requested the API');
  });
  child.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy/i.test(m.text()))
      issues.push('Blocked child request');
  });

  // Replace only IPC. Both real renderers run from the built web app.
  await child.clock.install();
  await child.exposeFunction('relay', async (action: ArcadeAction, ...args: unknown[]) => {
    actions.push([action, ...args]);
    receiving = action !== 'closed';
    await owner.evaluate((detail) => dispatchEvent(new CustomEvent('arcade-action', { detail })), action);
  });
  await child.addInitScript(`
    window.hiveArcade = {
      prepareRawMouse: async () => true,
      onFrame(listener) {
        const receive = event => listener(event.detail);
        addEventListener('arcade-frame', receive);
        window.relay('ready');
        return () => removeEventListener('arcade-frame', receive);
      },
      review: revision => window.relay({review: revision}),
      close: () => window.relay('closed')
    };
  `);
  await owner.exposeFunction('openArcade', async () => (await child.goto(app.origin + '/arcade'))?.ok());
  await owner.exposeFunction('publishArcade', async (frame: ArcadeFrame) => {
    frames.push(frame);
    if (receiving)
      await child.evaluate((detail) => dispatchEvent(new CustomEvent('arcade-frame', { detail })), frame);
  });
  await owner.exposeFunction('closeArcade', () => child.close());
  await owner.addInitScript(`
    window.hiveDesktop = { arcade: {
      open: () => window.openArcade(),
      publish: frame => window.publishArcade(frame),
      close: () => window.closeArcade(),
      onAction(listener) {
        const receive = event => listener(event.detail);
        addEventListener('arcade-action', receive);
        return () => removeEventListener('arcade-action', receive);
      }
    }};
  `);

  await owner.goto(app.origin);
  await owner.getByLabel('Access key').fill(secret);
  await button(owner, 'Unlock workspace').click();
  await button(owner, 'Try the local demo').click();
  await button(owner, 'Open Agent Arcade').click();
  await button(owner, 'Pop out Arcade').click();
  await button(child, 'Signal Link').waitFor();
  assert.equal(child.url(), app.origin + '/arcade');
  assert.equal(await child.evaluate(() => 'hiveDesktop' in window), false);
  assert.equal((await child.context().cookies()).length, 0);
  assert.equal(
    await child.getByRole('button', { name: /Manage extensions|Pop out Arcade|Dock activity/ }).count(),
    0,
  );
  await button(child, 'Honey Hop').click();
  await button(child, 'Start Honey Hop').press('ArrowUp');
  await child.getByLabel('1 of 3 nectar').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Honey Hop').click();
  await button(child, 'Resume Honey Hop').waitFor();
  assert.equal(await child.locator('.honey-distance b').textContent(), '1');
  await button(child, 'All games').click();
  await button(child, 'Aim Relay').click();
  await button(child, 'Aim settings').click();
  assert.equal(await child.getByLabel('Raw mouse input').isChecked(), true);
  await child.getByLabel('Sensitivity', { exact: true }).fill('0.32');
  await child.locator('[data-do="apply"]').click();
  await child.locator('#start').click();
  await child.locator('#game').waitFor();
  await child.keyboard.press('p');
  await button(child, 'Resume').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Aim Relay').click();
  await button(child, 'Resume').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Rooftop Rhythm').click();
  await button(child, 'My videos').click();
  await button(child, 'Ask an agent').click();
  await child.getByLabel('Video link').fill('https://media.example.org/movie.webm');
  assert.ok(await button(child, 'Copy instructions').isEnabled());
  assert.equal(await button(child, 'Open draft').count(), 0);
  await button(child, 'Back to videos').click();
  await button(child, 'Originals').click();
  await button(child, 'Start song').click();
  await child.locator('.rr[data-phase="playing"]').waitFor();
  receiving = false;
  await child.clock.fastForward(7000);
  await child.locator('.rr[data-phase="paused"]').waitFor();
  receiving = true;
  await button(child, 'Resume').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Floe Fox').click();
  await button(child, 'Play').click();
  await child.keyboard.press('ArrowRight');
  await child.getByLabel('1 of 15 layers melted').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Floe Fox').click();
  await button(child, 'Resume').click();
  await child.keyboard.press('ArrowLeft');
  await child.getByLabel('1 of 15 layers melted').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Vault Tanks').click();
  await button(child, 'Play solo').click();
  await child.keyboard.press('k');
  await child.locator('.vault-tanks[data-phase="play"]').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Vault Tanks').click();
  await button(child, 'Resume').waitFor();
  await button(child, 'All games').click();
  await button(child, 'Signal Link').click();
  const tile = child.locator('.circuit-grid button').first();
  await tile.click();
  await child.getByText(/1 move$/).waitFor();

  // Silence just the bridge. A later heartbeat must unlock the same board.
  receiving = false;
  await child.clock.fastForward(7000);
  const offline = child.getByText('Connection lost');
  await offline.waitFor();
  assert.ok(await tile.isDisabled());
  assert.equal(await button(child, 'Waiting for you').count(), 0);
  receiving = true;
  await offline.waitFor({ state: 'hidden' });
  await tile.click();
  await child.getByText(/2 moves$/).waitFor();
  const position = await tile.boundingBox();
  const transitions = await child.locator('.rush-head').evaluateHandle((header) => {
    const frames: string[] = [];
    header.addEventListener('transitionrun', (e) => {
      const el = e.target;
      if (
        !(el instanceof HTMLElement) ||
        !el.dataset.notice ||
        (e as TransitionEvent).propertyName !== 'opacity'
      )
        return;
      for (const animation of el.getAnimations())
        if (animation instanceof CSSTransition && animation.effect)
          animation.currentTime = Number(animation.effect.getTiming().duration) / 2;
      const { opacity, visibility } = getComputedStyle(el);
      if (visibility === 'visible' && Number(opacity) > 0 && Number(opacity) < 1)
        frames.push(el.dataset.notice + (el.inert ? '-out' : '-in'));
    });
    return frames;
  });

  await owner.evaluate(async () => {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: crypto.randomUUID(),
        command: { kind: 'create', provider: 'demo', isolated: false, prompt: '/approval private-marker' },
      }),
    });
    if (!response.ok) throw Error('Demo command failed');
  });
  const review = button(child, 'Waiting for you');
  await review.waitFor();
  const state: Snapshot = await owner.evaluate(async () => (await fetch('/api/state')).json());
  const [thread] = state.threads;
  assert.ok(thread.approval && thread.active);
  const privateValues = [
    secret,
    project.path,
    'private-marker',
    thread.id,
    thread.active.id,
    thread.approval.id,
    thread.approval.text,
  ];
  const rendered = await child.locator('body').innerText();
  assert.ok(
    privateValues.every((value) => !rendered.includes(value)),
    'Private data rendered in the child',
  );
  assert.ok(await tile.isEnabled());
  assert.ok(await tile.evaluate((el) => el === document.activeElement), 'notice must not take focus');
  assert.deepEqual(await tile.boundingBox(), position);
  await tile.click();
  await child.getByText(/3 moves$/).waitFor();
  assert.equal(await child.getByRole('button', { name: /Deny|Approve/ }).count(), 0);
  assert.equal(new URL(owner.url()).hash, '');
  assert.deepEqual(actions, [['ready']]);
  const shots = process.env.HIVE_M7_SHOTS;
  if (shots) await child.screenshot({ path: join(shots, 'arcade-window.png'), animations: 'disabled' });
  // A review must never lose an open settings editor or navigate behind it.
  await button(owner, 'Settings').click();
  const settings = owner.getByRole('dialog', { name: 'Settings' });
  const filter = settings.getByRole('searchbox');
  await filter.fill('extensions');
  await review.click();
  const prompt = owner.getByRole('dialog', { name: 'Decision needed' });
  await prompt.getByRole('button', { name: 'Deny' }).waitFor();
  assert.deepEqual(commands, ['create']);
  await button(owner, 'Close decision needed').click();
  await prompt.waitFor({ state: 'detached' });
  assert.equal(await filter.inputValue(), 'extensions');
  assert.equal(new URL(owner.url()).hash, '');
  await button(owner, 'Close settings').click();
  await settings.waitFor({ state: 'detached' });
  await owner.waitForURL('**/#' + thread.id);
  const summary = owner.locator('details.approval > summary');
  await summary.click();
  await button(owner, 'Deny').waitFor({ state: 'hidden' });
  await review.click();
  await button(owner, 'Deny').waitFor();
  assert.equal(new URL(owner.url()).hash, '#' + thread.id);
  assert.deepEqual(commands, ['create']);
  assert.ok((await review.isVisible()) && (await tile.isEnabled()));
  await button(owner, 'Deny').click();
  await owner.getByText('Edit declined.').waitFor();
  await review.waitFor({ state: 'hidden' });
  const done = button(child, 'Thread finished');
  await done.waitFor();
  await tile.click();
  await child.getByText(/4 moves$/).waitFor();
  if (shots) await child.screenshot({ path: join(shots, 'arcade-finished.png'), animations: 'disabled' });
  await button(owner, 'New thread').click();
  await owner.waitForFunction(() => !location.hash);
  await button(owner, 'Settings').click();
  await filter.fill('preserve this filter');
  await done.click();
  await done.waitFor({ state: 'hidden' });
  assert.equal(await filter.inputValue(), 'preserve this filter');
  assert.equal(new URL(owner.url()).hash, '');
  await button(owner, 'Close settings').click();
  await owner.waitForURL('**/#' + thread.id);
  await child.getByText(/4 moves$/).waitFor();
  const fades = await transitions.jsonValue();
  for (const phase of ['reply-in', 'reply-out', 'finished-in', 'finished-out'])
    assert.ok(fades.includes(phase), 'missing intermediate frame on ' + phase + ' in ' + fades);

  await button(owner, 'Settings').click();
  await button(owner, 'Extensions').click();
  await owner.getByRole('switch', { name: 'Signal Link' }).click();
  await child.getByRole('group', { name: 'Choose game' }).waitFor();
  assert.equal(await tile.count(), 0);
  assert.equal(await button(child, 'Signal Link').count(), 0);
  assert.equal(await child.evaluate(() => 'hiveDesktop' in window), false);
  await button(child, 'Close game').click();
  await button(owner, 'Close settings').click();
  await owner.locator('.rush-launch[data-tip="Agent Arcade"]').waitFor();
  await child.close();
  await button(owner, 'Open Agent Arcade').click();
  await button(owner, 'Pop out Arcade').waitFor();

  const reply = frames.find((frame) => frame.notice?.kind === 'reply')?.notice;
  const finish = frames.find((frame) => frame.notice?.kind === 'finished')?.notice;
  assert.ok(reply && finish && finish.revision > reply.revision);
  assert.deepEqual(actions, [
    ['ready'],
    [{ review: reply.revision }],
    [{ review: reply.revision }],
    [{ review: finish.revision }],
    ['closed'],
  ]);
  assert.deepEqual(commands, ['create', 'decide']);
  assert.ok(frames.every((frame) => parseArcadeFrame(frame)));
  assert.ok(frames.some((frame) => frame.notice?.kind === 'reply' && frame.flight.count === 1));
  assert.ok(frames.every((frame) => !frame.notice || frame.hold === 'none'));
  const payload = JSON.stringify(frames);
  assert.ok(
    privateValues.every((value) => !payload.includes(value)),
    'Private data crossed the arcade bridge',
  );

  // A paused goal has no approval object. It should open like a normal
  // thread and never prevent launching a game from the gallery.
  await owner.emulateMedia({ reducedMotion: 'reduce' });
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.evaluate(async () => {
    const response = await fetch('/api/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: crypto.randomUUID(),
        command: { kind: 'create', provider: 'demo', prompt: 'Choose a route', chatMode: 'persistent' },
      }),
    });
    if (!response.ok) throw Error('Goal failed');
  });
  const waiting = button(owner, 'Waiting for you');
  await waiting.waitFor();
  const goalState: Snapshot = await owner.evaluate(async () => (await fetch('/api/state')).json());
  const goal = goalState.threads.find((t) => t.goalPaused);
  assert.ok(goal && !goal.approval);
  await button(owner, 'Lock Shift').click();
  await button(owner, 'Sequences').click();
  assert.ok(await button(owner, 'Start Lock Shift').isEnabled());
  assert.equal(await waiting.evaluate((el) => el.getAnimations().length), 0);
  if (shots) await owner.screenshot({ path: join(shots, 'arcade-goal.png') });
  // Even on a small phone, with the game expanded,
  // the notice must leave the close button on screen.
  await owner.setViewportSize({ width: 320, height: 650 });
  await button(owner, 'Expand game').click();
  await button(owner, 'Fit to window').waitFor();
  assert.ok(await owner.locator('.rush-head').evaluate((head) => head.scrollWidth <= head.clientWidth + 1));
  await button(owner, 'Fit to window').click();
  await owner.setViewportSize({ width: 390, height: 844 });
  await button(owner, 'Dock activity').click();
  await button(owner, 'Resume Arcade').waitFor();
  await waiting.click();
  await owner.waitForURL('**/#' + goal.id);
  await owner.getByText('Which option?').waitFor();
  await button(owner, 'Resume Arcade').click();
  await owner.getByRole('button', { name: 'Sequences', pressed: true }).waitFor();
  assert.deepEqual(commands, ['create', 'decide', 'create']);
  assert.deepEqual(issues, []);
  console.log('Arcade passed isolation, heartbeat recovery, notices, goal navigation, revocation and close.');
} finally {
  await browser.close();
  await app.close();
}

import { chooseOption } from './dropdown.ts';
import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { updatePage } from '../apps/desktop/src/updateWindow.ts';
const secret = randomUUID(),
  audio = process.env.HIVE_TEST_WAV;
const app = await serve({
  cwd: process.cwd(),
  db: ':memory:',
  port: 0,
  limit: 2,
  available: ['demo'],
  sampleHost: () => syntheticSample(),
  secret,
});
const browser = await chromium
  .launch({
    args: [
      '--disable-gpu',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      ...(audio ? ['--use-file-for-fake-audio-capture=' + audio] : []),
    ],
  })
  .catch(async (e) => {
    await app.close();
    throw e;
  });
let releaseFable: (() => void) | undefined;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
  const issues: string[] = [];
  page.on('pageerror', (e) => issues.push(e.name + ': ' + e.message.slice(0, 90)));
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy'))
      issues.push('CSP blocked asset');
  });
  page.setDefaultTimeout(9500);
  await page.addInitScript(() => {
    for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
      Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await page.getByRole('button', { name: 'Unlock workspace' }).click();
  await page.getByRole('heading', { name: 'Connect your first account' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: '/tmp/hive-setup.png' });
  await page.getByLabel('Switch to light mode').click();
  await page.reload();
  await page.getByLabel('Switch to dark mode').click();
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  await page.getByRole('heading', { name: /^What are we building in .+\?$/ }).waitFor();
  const folderChoice = page.getByRole('button', { name: 'Project folder', exact: true });
  assert.ok(await folderChoice.isDisabled());
  assert.match((await folderChoice.getAttribute('aria-describedby')) ?? '', /.+/);
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  const dialog = page.locator('dialog');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const tipFrames = await page.evaluateHandle(() => {
    const tip = document.querySelector('.hive-tip[popover]')!;
    const frames: number[] = [];
    const controller = new AbortController();
    tip.addEventListener(
      'transitionrun',
      (event) => {
        if (!(event instanceof TransitionEvent) || event.propertyName !== 'opacity') return;
        const fade = tip
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity')!;
        fade.currentTime = Number(fade.effect!.getTiming().duration) / 2;
        frames.push(Number(getComputedStyle(tip).opacity));
        if (frames.length === 2) controller.abort();
      },
      { signal: controller.signal },
    );
    return frames;
  });
  await settings.hover();
  const settingsTip = page.getByRole('tooltip', { name: 'Settings', exact: true });
  await settingsTip.waitFor();
  await settingsTip.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.keyboard.press('Escape');
  await settingsTip.waitFor({ state: 'hidden' });
  const opacities = await tipFrames.jsonValue();
  assert.equal(opacities.length, 2);
  assert.ok(opacities.every((opacity) => opacity > 0 && opacity < 1));
  const motion = await page.evaluateHandle(() => {
    const transitions: string[] = [];
    const controller = new AbortController();
    document.addEventListener(
      'transitionrun',
      (e) => {
        if (e.target instanceof HTMLDialogElement) transitions.push(e.pseudoElement || e.propertyName);
      },
      { signal: controller.signal },
    );
    return { transitions, controller };
  });
  await settings.click();
  const searchSettings = page.getByRole('searchbox', { name: 'Search settings' });
  await page.keyboard.press('/');
  assert.ok(await searchSettings.evaluate((el) => el === document.activeElement));
  await searchSettings.fill('report a problem');
  const projectUrl = 'https://github.com/HiveCodeApp/hive-code';
  for (const [name, href] of [
    ['Hive Code', projectUrl],
    ['Report a problem', projectUrl + '/issues'],
  ]) {
    const link = dialog.getByRole('link', { name });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), href);
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.ok(await link.evaluate((el) => el.matches('a.chat-link')));
  }
  await searchSettings.fill('ASK auto approvals');
  assert.equal(await dialog.getByRole('group', { name: 'Appearance' }).count(), 0);
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await page.locator('button[aria-pressed="true"]').filter({ hasText: 'Ask' }).waitFor();
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await page.locator('button[aria-pressed="true"]').filter({ hasText: 'Auto' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await searchSettings.inputValue(), '');
  const titles = page.getByRole('group', { name: 'AI thread titles' });
  await titles.getByRole('button', { name: 'On', pressed: true }).waitFor();
  await page.getByText(/about 40 extra tokens/).waitFor();
  await page.screenshot({ path: '/tmp/hive-title-settings.png', animations: 'disabled' });
  await titles.getByRole('button', { name: 'Off' }).click();
  await titles.getByRole('button', { name: 'Off', pressed: true }).waitFor();
  await page.getByText(/No extra tokens/).waitFor();
  await titles.getByRole('button', { name: 'On' }).click();
  await titles.getByRole('button', { name: 'On', pressed: true }).waitFor();
  const context = page.getByRole('button', { name: 'Project context', exact: true });
  const notes = page.getByRole('textbox', { name: 'Project notes' });
  const enabled = page.getByRole('switch', { name: 'Use in new threads' });
  const saveContext = page.getByRole('button', { name: 'Save context' });
  await context.click();
  await notes.fill('Keep tests local and reuse the existing controls.');
  await dialog.getByText('Unsaved changes', { exact: true }).first().waitFor();
  await searchSettings.fill('start new threads');
  const worktree = dialog.getByRole('group', { name: 'Start new threads in their own worktree' });
  assert.ok(await worktree.getByRole('button', { name: 'On' }).isDisabled());
  await dialog.getByText(/This project can’t create Git worktrees/).waitFor();
  await searchSettings.fill('cleanup');
  await dialog.getByRole('switch', { name: 'Automatic cleanup' }).waitFor();
  assert.equal(await notes.isVisible(), false);
  await searchSettings.fill('no matching preference');
  await dialog.getByText('No matching settings').waitFor();
  await searchSettings.fill('project notes');
  assert.equal(await notes.inputValue(), 'Keep tests local and reuse the existing controls.');
  await dialog.getByRole('button', { name: 'Clear search', exact: true }).click();
  await page.getByText(/Preview context/).click();
  await page.locator('.context-preview pre').filter({ hasText: 'Keep tests local' }).waitFor();
  await saveContext.click();
  await page.getByText('Context saved').waitFor();
  await context.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: '/tmp/hive-context-desktop.png' });
  const effects = ['::backdrop', 'opacity', 'transform'];
  assert.deepEqual(await motion.evaluate((m) => m.transitions.splice(0).sort()), effects);
  await page.getByLabel('Close settings').click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await motion.evaluate((m) => m.transitions.splice(0).sort()), effects);
  assert.ok(await settings.evaluate((el) => el === document.activeElement));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settings.click();
  await dialog.waitFor();
  await context.click();
  await notes.waitFor();
  assert.equal(await notes.inputValue(), 'Keep tests local and reuse the existing controls.');
  await page.setViewportSize({ width: 360, height: 720 });
  const category = page.getByLabel('Settings category');
  await chooseOption(category, 'Theme');
  await dialog.getByRole('group', { name: 'Appearance' }).waitFor();
  await dialog.getByRole('combobox', { name: 'Chat font' }).waitFor();
  assert.ok(await dialog.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await chooseOption(category, 'Project context');
  await enabled.uncheck();
  await saveContext.click();
  await page.getByText('Context saved').waitFor();
  assert.equal(await page.locator('.context-preview').count(), 0);
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: '/tmp/hive-context-phone.png' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.mouse.click(5, 5);
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await motion.evaluate((m) => m.transitions), []);
  await motion.evaluate((m) => m.controller.abort());
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByLabel('Usage', { exact: true }).click();
  await page.getByRole('button', { name: 'Connect account', exact: true }).waitFor();
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.getByLabel('Machine pool').click();
  await page.getByRole('region', { name: 'Machines' }).getByText('0 agents').waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: '/tmp/hive-ui-desktop.png' });
  assert.equal(await page.locator('.workspace > header').getByText('Connected', { exact: true }).count(), 0);
  await page.locator('.machine').click();
  await page.getByText('Graphics', { exact: true }).waitFor();
  await page.getByText(/logical processors/).waitFor();
  await page.screenshot({ path: '/tmp/hive-machine.png', animations: 'disabled' });
  await page.getByLabel('Close machine panel').click();
  await page.getByLabel('Project changes').click();
  await page.getByRole('heading', { name: 'Project changes' }).waitFor();
  await page.getByLabel('Close changes').click();
  await page.getByLabel('Dictate').click();
  await page.getByText('Download a speech model?').waitFor();
  const fakeSpeech = `(() => {
    class Fake {
      static async available() { return 'available'; }
      get processLocally() { return true; }
      set processLocally(value) {
        if (!value) throw Error('Cloud voice forbidden');
      }
      start() {
        this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'Voice draft' } }] });
      }
      stop() { this.onend?.(); }
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Fake });
  })()`;
  if (audio) {
    page.on('response', (r) => {
      if (r.status() >= 400) console.log('HTTP failure', new URL(r.url()).hostname, r.status());
    });
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    await page
      .locator('.voice-status')
      .filter({ hasText: /ready|could not/ })
      .waitFor({ timeout: 90000 });
    assert.match(await page.locator('.voice-status').innerText(), /ready/);
    await page.getByLabel('Dictate', { exact: true }).click();
    await page.locator('.voice-wave').waitFor({ timeout: 90000 });
    await page.waitForTimeout(5200);
    await page.getByRole('button', { name: 'Stop and add text' }).click();
    await page.waitForFunction(
      () => !!document.querySelector('textarea')?.value || !!document.querySelector('[role=alert]'),
      null,
      { timeout: 120000 },
    );
    const result = await page.getByLabel('Message', { exact: true }).inputValue();
    if (!result) console.log('status', await page.locator('[role=alert]').first().innerText(), issues);
    assert.match(result, /hello|voice|testing|world|hive|test/i);
    console.log('Real local Whisper transcription passed');
  } else {
    await page.getByText('Not now').click();
    await page.evaluate(fakeSpeech);
    await page.getByLabel('Dictate').click();
    await page.locator('.speech-session.wide').waitFor();
    await page.waitForFunction(() => {
      const bars = document.querySelector<SVGPathElement>('.voice-wave path');
      return (
        !!bars &&
        (bars.getAttribute('d')?.match(/V/g)?.length ?? 0) > 12 &&
        bars.getAttribute('stroke-linecap') === 'round' &&
        bars.getBBox().height > 5
      );
    });
    await page.waitForTimeout(1350);
    assert.equal(
      await page.locator('.wide .voice-accept').evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgb(255, 202, 88)',
    );
    await page.screenshot({ path: '/tmp/hive-voice-inline.png' });
    await page.keyboard.press('Escape');
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), '');
    await page.getByLabel('Message', { exact: true }).fill('Already typed');
    await page.keyboard.press('Control+Shift+d');
    await page.locator('.speech-session.mini').waitFor();
    assert.ok(
      await page
        .locator('.speech-session.mini')
        .evaluate(
          (el) => el.getBoundingClientRect().top >= el.closest('.composer')!.getBoundingClientRect().top,
        ),
    );
    await page.waitForFunction(() => {
      const bars = document.querySelector<SVGPathElement>('.voice-wave path');
      return (
        !!bars &&
        (bars.getAttribute('d')?.match(/V/g)?.length ?? 0) > 12 &&
        bars.getAttribute('stroke-linecap') === 'round' &&
        bars.getBBox().height > 5
      );
    });
    await page.waitForTimeout(580);
    await page.screenshot({ path: '/tmp/hive-voice-mini.png' });
    await page.getByLabel('Stop dictation and add the text').click();
    assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'Already typed Voice draft');
  }
  await page.getByText('Try an approval').click();
  await page.getByLabel('Send', { exact: true }).click();
  await page.getByText('Decision needed').waitFor();
  const rename = page.getByRole('button', { name: 'Rename thread' });
  const name = page.getByRole('textbox', { name: 'Thread name' });
  await rename.click();
  await name.fill('   ');
  assert.ok(await page.getByLabel('Save name').isDisabled());
  await name.fill('Discard me');
  await name.press('Escape');
  assert.equal(await rename.textContent(), '/approval');
  await rename.click();
  await name.fill('Review simulated edit');
  await page.screenshot({ path: '/tmp/hive-thread-rename.png' });
  await name.press('Enter');
  await page.locator('nav').getByText('Review simulated edit').waitFor();
  await page.reload();
  await rename.filter({ hasText: 'Review simulated edit' }).waitFor();
  assert.equal(await page.locator('.account-screen').count(), 0);
  const input = page.getByLabel('Message', { exact: true });
  const primary = page.locator('.composer .end .submit');
  const stop = primary.and(page.getByRole('button', { name: 'Stop', exact: true }));
  const send = primary.and(page.getByRole('button', { name: 'Send', exact: true }));
  await stop.waitFor();
  assert.ok(await stop.isEnabled());
  assert.equal(await page.locator('.thread-controls [aria-label="Stop"]').count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Queue', exact: true }).count(), 0);
  await page.locator('.bottom .approval summary').click();
  assert.ok(await page.getByText('Approve once').isHidden());
  await input.fill('   ');
  await input.press('Enter');
  assert.ok(await stop.isVisible());
  const stopPosition = await stop.boundingBox();
  await input.fill('Keep this for later');
  assert.ok(await send.isEnabled());
  assert.deepEqual(await send.boundingBox(), stopPosition);
  await input.clear();
  assert.ok(await stop.isVisible());
  await input.fill('Keep this for later');
  await input.press('Enter');
  await page.locator('.queued-text').filter({ hasText: 'Keep this for later' }).waitFor();
  await stop.waitFor();
  await input.fill('Prioritize the tests');
  await page.getByLabel('Send', { exact: true }).click();
  const queued = page.locator('.queued-message');
  await queued.filter({ hasText: 'Prioritize the tests' }).waitFor();
  await page.screenshot({ path: '/tmp/hive-steer.png' });
  await queued.last().getByRole('button', { name: 'Steer' }).click();
  await page.getByText('Steer accepted.').waitFor();
  assert.equal(await queued.count(), 1);
  await queued.getByLabel('Remove queued message').click();
  await queued.waitFor({ state: 'detached' });
  await page.locator('.bottom .approval summary').click();
  await page.evaluate(fakeSpeech);
  const stopSpeech = page.getByLabel('Stop dictation and add the text');
  await page.getByLabel('Dictate').click();
  await stopSpeech.waitFor();
  assert.equal(await primary.count(), 0);
  await stopSpeech.click();
  assert.equal(await input.inputValue(), 'Voice draft');
  await send.click();
  await queued.filter({ hasText: 'Voice draft' }).waitFor();
  await stop.waitFor();
  await queued.getByLabel('Remove queued message').click();
  await queued.waitFor({ state: 'detached' });
  await input.fill('Before approval');
  await page.getByLabel('Dictate').click();
  await stopSpeech.waitFor();
  const stream = await page.evaluateHandle(() => {
    const frames = new Set<string>();
    const observer = new MutationObserver(() => {
      const text = document.querySelector('.assistant[data-streaming] p')?.textContent;
      if (text) frames.add(text);
    });
    observer.observe(document.querySelector('.timeline')!, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return { frames, observer };
  });
  await page.getByText('Approve once').click();
  await page.locator('nav .chosen [aria-label="Working"]').waitFor();
  await input.fill('Edited during approval');
  await stopSpeech.click();
  assert.equal(await input.inputValue(), 'Edited during approval Voice draft');
  assert.ok(await send.isEnabled());
  const elapsed = page.locator('nav .chosen time');
  // Time includes the approval wait, which can exceed nine seconds on slower hosts.
  const ticking = elapsed.filter({ hasText: /^(?!00:00$)\d{2}:[0-5]\d$/ });
  await ticking.waitFor();
  await page.getByText(/Simulated edit confirmed/).waitFor();
  await page.locator('.assistant strong').filter({ hasText: '/quota' }).waitFor();
  const frames = await stream.evaluate(({ frames, observer }) => {
    observer.disconnect();
    return [...frames];
  });
  assert.ok(frames.length <= 1, 'The short demo paragraph should never appear word by word');
  assert.ok(frames.every((text) => text.endsWith('for real work.') && !text.includes('*')));
  await page.getByLabel('Dictate').click();
  await stopSpeech.waitFor();
  await rename.click();
  await name.press('Escape');
  await page.getByRole('button', { name: 'New thread' }).click();
  await page.getByText('Dictating to Review simulated edit').waitFor();
  await settings.click();
  await searchSettings.fill('sign in');
  await dialog.getByRole('button', { name: /Add ChatGPT/ }).click();
  await dialog.getByText(/Install Codex CLI/).waitFor();
  await page.getByLabel('Close settings').click();
  await page.getByLabel('Usage', { exact: true }).click();
  await page.getByRole('button', { name: 'Connect account', exact: true }).click();
  await page.locator('.voice-overlay .voice-accept').waitFor();
  await page.getByText('Back to workspace').click();
  await stopSpeech.click();
  assert.equal(await input.inputValue(), '');
  const draftCard = page.locator('nav .thread-draft');
  const review = page.locator('nav .thread-row').filter({ hasText: 'Review simulated edit' });
  await input.fill('Finish this draft later');
  await draftCard.getByText('Editing').waitFor();
  await review.hover();
  const gap = await review.evaluate(
    (row) => row.getBoundingClientRect().top - row.previousElementSibling!.getBoundingClientRect().bottom,
  );
  assert.ok(gap > 0, 'Adjacent thread highlights should have a gap');
  const settle = review.getByRole('button', { name: 'Settle thread' });
  await settle.hover();
  // The tooltip must fit even on the first frame, before it slides into place.
  const overflow = await settle.evaluate((button) => {
    const list = button.closest('.thread-list')!;
    const tip = button.querySelector('[role="tooltip"]')!;
    for (const animation of tip.getAnimations()) animation.currentTime = 0;
    return list.scrollHeight - list.clientHeight;
  });
  assert.equal(overflow, 0, 'Hovering Settle thread should not create a scrollbar');
  await settle.getByRole('tooltip').filter({ hasText: 'Settle thread' }).waitFor();
  assert.equal(await settle.evaluate((el) => getComputedStyle(el).cursor), 'pointer');
  // Check the source row before the server can move it into Settled.
  let hiddenAtRequest = false;
  await page.route(
    '**/api/command',
    async (route) => {
      hiddenAtRequest = await review.locator('.thread-settle').isHidden();
      await route.continue();
    },
    { times: 1 },
  );
  await settle.click();
  const nav = page.getByRole('navigation', { name: 'Thread list' });
  const workingGroup = nav.getByRole('button', { name: /^Working 1$/i });
  const settledGroup = nav.getByRole('button', { name: /^Settled 1$/i });
  await settledGroup.waitFor();
  assert.ok(hiddenAtRequest);
  assert.equal(await review.getAttribute('data-status'), 'settled');
  const atBottom = () =>
    nav.evaluate(
      (el) =>
        Math.abs(el.getBoundingClientRect().bottom - el.lastElementChild!.getBoundingClientRect().bottom) < 1,
    );
  assert.ok(await atBottom());
  const waitForGroup = (group: typeof settledGroup) =>
    group.evaluate(async (button) => {
      const list = document.getElementById(button.getAttribute('aria-controls')!)!;
      const heights = [list.getBoundingClientRect().height];
      const deadline = performance.now() + 2000;
      while (list.getAnimations().some((a) => a.playState === 'running')) {
        if (performance.now() > deadline) throw Error('Thread list did not finish moving');
        // These single-row groups fit when open. Headless Chromium hides native scrollbars.
        if (list.scrollHeight > list.clientHeight && getComputedStyle(list).overflowY === 'auto')
          throw Error('Thread list introduced a scrollbar while toggling');
        await new Promise(requestAnimationFrame);
        heights.push(list.getBoundingClientRect().height);
      }
      if (getComputedStyle(list).overflowY === 'auto')
        throw Error('Only the shared thread navigation should scroll');
      return heights;
    });
  await workingGroup.click();
  await waitForGroup(workingGroup);
  assert.ok(await draftCard.isHidden());
  assert.ok(await review.isVisible());
  const fullHeight = await nav
    .locator('#settled-threads')
    .evaluate((el) => el.getBoundingClientRect().height);
  const between = (height: number) => height > 0 && height < fullHeight;
  await settledGroup.press('Space');
  assert.equal(await settledGroup.getAttribute('aria-expanded'), 'false');
  assert.ok((await waitForGroup(settledGroup)).some(between));
  assert.ok(await review.isHidden());
  assert.ok(
    await settledGroup.evaluate(
      (el) =>
        Math.abs(el.closest('nav')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom) < 1,
    ),
  );
  await workingGroup.click();
  await waitForGroup(workingGroup);
  assert.ok(await draftCard.isVisible());
  assert.ok(await review.isHidden());
  const threadSearch = page.getByPlaceholder('Find a thread');
  await threadSearch.fill('simulated edit');
  assert.ok(await review.isVisible());
  await threadSearch.clear();
  assert.ok(await review.isHidden());
  await settledGroup.click();
  assert.ok((await waitForGroup(settledGroup)).some(between));
  assert.ok(await atBottom());
  // Reverse while closing. The next frame should start from the current height.
  await settledGroup.press('Space');
  const partial = await nav.locator('#settled-threads').evaluate((list) => {
    const animation = list.getAnimations()[0];
    animation.pause();
    animation.currentTime = Number(animation.effect!.getTiming().duration) / 3;
    return list.getBoundingClientRect().height;
  });
  assert.ok(between(partial));
  await settledGroup.press('Space');
  const reversed = await waitForGroup(settledGroup);
  assert.ok(reversed[0] >= partial - 1 && reversed[0] < fullHeight);
  assert.equal(reversed.at(-1), fullHeight);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settledGroup.click();
  assert.deepEqual(await waitForGroup(settledGroup), [0]);
  await settledGroup.press('Space');
  assert.deepEqual(await waitForGroup(settledGroup), [fullHeight]);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await input.inputValue(), 'Finish this draft later');
  await review.locator('.thread-link').click();
  assert.ok(
    await page
      .locator('nav .thread-link')
      .first()
      .evaluate((el) => el.matches('.thread-draft')),
  );
  await draftCard.click();
  assert.equal(await input.inputValue(), 'Finish this draft later');
  await input.fill('');
  await draftCard.waitFor({ state: 'detached' });
  await page.locator('nav .working-label button').click();
  await review.hover();
  await review.getByRole('button', { name: 'Move to Working' }).click();
  await page.locator('nav .settled-label').waitFor({ state: 'detached' });
  assert.equal(await review.getAttribute('data-status'), 'working');
  assert.ok(await review.isVisible());
  await page.locator('nav').getByText('Review simulated edit').click();
  assert.equal(await input.inputValue(), 'Edited during approval Voice draft Voice draft');
  await input.fill('');
  const inputHeight = () => input.evaluate((el) => el.clientHeight);
  const compact = await inputHeight();
  await input.fill('A draft that wraps naturally. '.repeat(12));
  const expanded = await inputHeight();
  assert.ok(expanded > compact);
  await input.fill('Short draft');
  assert.equal(await inputHeight(), compact);
  const paragraphs = Array.from(
    { length: 30 },
    (_, i) => 'Layout example ' + (i + 1) + ': keep this conversation readable.',
  );
  await input.fill(paragraphs.join('\n\n'));
  assert.ok(
    await input.evaluate((el) => {
      el.scrollTop = 40;
      return (
        getComputedStyle(el).resize === 'none' && el.clientHeight <= innerHeight * 0.3 && el.scrollTop > 0
      );
    }),
  );
  await page.getByLabel('Send', { exact: true }).click();
  await page.getByText(paragraphs.at(-1)!, { exact: true }).waitFor();
  await page.locator('nav .chosen [aria-label="Done"]').waitFor();
  assert.equal(await elapsed.count(), 0);
  assert.equal(await page.locator('.composer').getByText('idle').count(), 0);
  assert.equal(await inputHeight(), compact);
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(viewport);
    // The final message must clear the floating composer, even after it grows.
    await input.fill('A longer draft. '.repeat(32));
    await page.waitForFunction(() => {
      const last = document.querySelector('.timeline article:last-of-type')!.getBoundingClientRect();
      const dock = document.querySelector('.bottom')!.getBoundingClientRect();
      return last.bottom <= dock.top && last.bottom > 0;
    });
    await input.fill('');
    await page.locator('.log').evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.getByRole('button', { name: 'Scroll to end' }).waitFor();
    assert.ok(
      await page.evaluate(() => {
        const composer = document.querySelector('.composer')!.getBoundingClientRect();
        const log = document.querySelector('.log')!.getBoundingClientRect();
        const message = document.querySelector('.timeline article:last-of-type')!.getBoundingClientRect();
        return (
          log.bottom > composer.bottom &&
          message.bottom > composer.top &&
          !!document.elementFromPoint(log.left + 3, composer.top + 10)?.closest('.log')
        );
      }),
      'Conversation scrolls behind the composer and its open margins remain interactive',
    );
    const before = await page.locator('.log').evaluate((el) => el.scrollTop);
    await page.locator('header').getByLabel('Sleep', { exact: true }).click();
    const alarm = page.getByRole('dialog', { name: 'Sleep thread' });
    await alarm.waitFor();
    assert.ok(await alarm.evaluate((el) => el.scrollWidth === el.clientWidth));
    if (viewport.width === 390)
      await page.screenshot({ path: '/tmp/hive-sleep.png', animations: 'disabled' });
    assert.equal(await page.locator('.log').evaluate((el) => el.scrollTop), before);
    await page.keyboard.press('Escape');
    await alarm.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Scroll to end' }).click();
    await page.waitForFunction(() => {
      const last = document.querySelector('.timeline article:last-of-type')!.getBoundingClientRect();
      return last.bottom <= document.querySelector('.composer')!.getBoundingClientRect().top;
    });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const sleep = page.getByRole('button', { name: 'Sleep', exact: true });
  const resume = page.getByRole('button', { name: 'Resume', exact: true });
  await sleep.click();
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  await page.getByRole('spinbutton', { name: 'Hour' }).press('End');
  await page.getByRole('spinbutton', { name: 'Minute' }).press('Home');
  await page.getByRole('spinbutton', { name: 'AM or PM' }).press('End');
  await page.locator('.time-wheel').nth(1).getByText('01', { exact: true }).click();
  await page.locator('.time-wheel[aria-valuetext="01"]').waitFor();
  await page.getByRole('button', { name: 'Set wake time' }).click();
  await page
    .locator('.thread-controls')
    .filter({ hasText: /Until.*12:01 PM/i })
    .waitFor();
  await resume.click();
  await sleep.click();
  await page.getByRole('button', { name: 'Sleep indefinitely' }).click();
  await page.locator('.thread-controls').getByText('Sleeping', { exact: true }).waitFor();
  await resume.click();
  await sleep.waitFor();
  await page.screenshot({ path: '/tmp/hive-ui-phone.png' });
  await rename.click();
  await name.fill('Review local workspace edits');
  await page.screenshot({ path: '/tmp/hive-thread-rename-phone.png' });
  await page.getByLabel('Save name').click();
  await rename.filter({ hasText: 'Review local workspace edits' }).waitFor();
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.getByLabel('Threads', { exact: true }).click();
  await page.getByRole('button', { name: 'New thread' }).click();
  const schedule = page.getByRole('button', { name: 'Schedule', exact: true });
  await schedule.click();
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  const repeat = page.getByRole('combobox', { name: 'Repeat' });
  await repeat.press('ArrowDown');
  const list = dialog.getByRole('listbox');
  const activeOption = () =>
    repeat.evaluate((el) => document.getElementById(el.getAttribute('aria-activedescendant')!)?.textContent);
  await list.getByRole('option', { selected: true, name: 'Once' }).waitFor();
  await page.keyboard.press('End');
  assert.equal(await activeOption(), 'Every 24 hours');
  await page.keyboard.press('Home');
  await page.keyboard.press('e');
  assert.equal(await activeOption(), 'Every hour');
  await page.keyboard.press('Escape');
  assert.ok(await repeat.evaluate((el) => el === document.activeElement));
  assert.equal(await repeat.getAttribute('value'), '');
  await repeat.press('Space');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Set schedule' }).click();
  await schedule.click();
  assert.equal(await page.getByLabel('Repeat').getAttribute('value'), 'daily');
  await page.getByRole('button', { name: 'Remove schedule' }).click();
  await page.getByRole('button', { name: 'Chat mode · Normal' }).click();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByText('See a streamed reply').click();
  await page.getByLabel('Send', { exact: true }).click();
  await page.getByText(/Pass · Simulated review/).waitFor({ timeout: 20000 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: 'New thread' }).click();
  await page.getByRole('button', { name: 'Chat mode · Normal' }).waitFor();
  // A Review can still be moving in the sidebar when the new composer appears.
  // Type into the settled editor and verify its draft before sending.
  await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  await input.click();
  await input.pressSequentially('/crash');
  assert.equal(await input.inputValue(), '/crash');
  await page.getByLabel('Send', { exact: true }).click();
  await page.locator('nav .chosen [aria-label="Needs approval"]').waitFor();
  // Keep the recognition result pending until after the command completes.
  await page.evaluate(`SpeechRecognition.prototype.stop = function () {
    window.finishSpeech = () => this.onend();
  }`);
  await page.getByLabel('Dictate').click();
  await stopSpeech.click();
  await page.getByText('Approve once').click();
  await page.locator('nav .chosen [aria-label="Failed · retry needed"]').waitFor();
  await page.getByText('Transcribing…').waitFor();
  await page.evaluate('window.finishSpeech()');
  assert.equal(await input.inputValue(), 'Voice draft');
  await input.fill('');
  await page.getByRole('button', { name: 'Retry', exact: true }).waitFor();
  await page.screenshot({ path: '/tmp/hive-thread-status.png' });
  await page.getByRole('button', { name: 'New thread' }).click();
  await page.getByText('See a streamed reply').click();
  await send.click();
  await page.locator('nav .chosen [aria-label="Working"]').waitFor();
  await stop.click();
  await page.locator('nav .chosen [aria-label="Stopped"]').waitFor();
  assert.ok(await send.isDisabled());
  // The older reply streams while the newer thread waits for a decision.
  // Neither streaming nor completion should take the newer request's place.
  for (const prompt of ['/approval older', '/approval newer']) {
    await page.getByRole('button', { name: 'New thread' }).click();
    await input.fill(prompt);
    await send.click();
    await page.locator('nav .chosen [aria-label="Needs approval"]').waitFor();
  }
  await page.getByRole('button', { name: 'New thread' }).click();
  await input.fill('Test the queue');
  await send.click();
  const queueStatus = page.locator('.queue-status');
  await queueStatus.getByText(/2 of 2 slots in use/).waitFor();
  await page.locator('nav .chosen').getByText('Queued').waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await queueStatus.getByRole('button', { name: 'Start now' }).click();
  await queueStatus.getByText('Queued with priority').waitFor();
  assert.ok(await queueStatus.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.screenshot({ path: '/tmp/hive-queue-phone.png', animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await queueStatus.getByRole('button', { name: 'Check again' }).click();
  await page.getByRole('button', { name: /^Machine activity/ }).click();
  const sharing = dialog.getByLabel('Run threads together in the same folder');
  assert.ok(await sharing.isChecked());
  await sharing.click();
  await dialog.getByText(/Only one thread at a time can edit the project folder/).waitFor();
  assert.ok(!(await sharing.isChecked()));
  await sharing.click();
  await dialog.getByText(/Threads in the project folder can edit the same files/).waitFor();
  await chooseOption(dialog.getByLabel('Simultaneous turns'), '8');
  await dialog.getByText('Up to 8 simultaneous turns').waitFor();
  await page.screenshot({ path: '/tmp/hive-concurrency.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.locator('nav .chosen [aria-label="Working"]').waitFor();
  await stop.click();
  await queueStatus.waitFor({ state: 'detached' });
  const topThread = page.locator('#working-threads .thread-row .thread-summary').first();
  await nav.getByText('/approval older').click();
  await page.getByText('Approve once').click();
  await ticking.waitFor();
  assert.equal(await topThread.textContent(), '/approval newer');
  await page.locator('nav .chosen [aria-label="Done"]').waitFor();
  assert.equal(await topThread.textContent(), '/approval newer');
  await nav.getByText('/approval newer').click();
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await page.locator('nav .chosen [aria-label="Done"]').waitFor();
  assert.equal(await topThread.textContent(), '/approval newer');
  const older = nav.locator('.thread-row').filter({ hasText: 'Review local workspace edits' });
  await older.hover();
  await older.getByRole('button', { name: 'Settle thread' }).click();
  await older.getByRole('button', { name: 'Move to Working' }).waitFor();
  await older.hover();
  await older.getByRole('button', { name: 'Move to Working' }).click();
  await nav
    .locator('#working-threads .thread-row')
    .first()
    .getByText('Review local workspace edits')
    .waitFor();
  // Play through account confirmation, model selection and update deferral
  // without reading any real CLI profile or using a subscription.
  const owner = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  owner.setDefaultTimeout(9000);
  owner.on('pageerror', (e) => issues.push(e.message));
  const work = {
    id: randomUUID(),
    provider: 'codex',
    label: 'Work',
    email: 'work@example.invalid',
    plan: 'Team',
    connected: true,
    verified: true,
  };
  const personal = {
    ...work,
    id: randomUUID(),
    label: 'Personal',
    email: 'personal@example.invalid',
    plan: 'Plus',
  };
  const other = {
    ...work,
    id: randomUUID(),
    label: 'Studio',
    provider: 'claude',
    email: 'studio@example.invalid',
  };
  const now = Date.now();
  const caps = {
    os: 'Ubuntu',
    arch: 'x64',
    logicalCores: 12,
    memoryBytes: 32 * 1024 ** 3,
    gpus: [{ name: 'Test GPU', vramBytes: 8 * 1024 ** 3 }],
    encoders: ['h264_nvenc'],
  };
  const activity = {
    cpuPercent: 54,
    agents: 3,
    memoryAvailable: 16 * 1024 ** 3,
    diskTotal: 256 * 1024 ** 3,
    diskAvailable: 113 * 1024 ** 3,
  };
  const windows = [
    { label: '5h', usedPercent: 43, resetsAt: now + 8000000, updatedAt: now },
    { label: '7d', usedPercent: 67, resetsAt: now + 90000000, updatedAt: now },
  ];
  const days = [18000, 8000, 14000, 11200, 31000, 19000, 27000, 8200].map((input, i) => ({
    date: new Date(now - (7 - i) * 86400000).toISOString().slice(0, 10),
    input,
    output: input / 4,
    cached: input / 2,
    turns: 3,
  }));
  let connected = false;
  let checkingAccounts = false;
  const activeThread = randomUUID(),
    activeTurn = randomUUID();
  let turnMode = 'ask';
  let testingPermissions = true;
  let testingQuota = false;
  let agentFinished = false;
  const agentRef = { id: 'checks', turn: activeTurn };
  let reply = 'Fir';
  await owner.route('**/api/permission', async (route) => {
    const body = route.request().postDataJSON();
    if (typeof body === 'string') return route.continue();
    assert.deepEqual(body, { mode: body.mode, thread: activeThread, turn: activeTurn });
    turnMode = body.mode;
    // The live account is simulated. Use the real preference endpoint to
    // broadcast changes and refresh the selected turn in the state fixture.
    await route.continue({ postData: JSON.stringify(body.mode) });
  });
  await owner.addInitScript(`(()=>{
    let phase=sessionStorage.offer ? 'available' : 'current';
    const updated=!!sessionStorage.installed;
    let installed=updated;
    if(installed)phase='current';
    window.hiveDesktop={customTitle:true,openProject:async()=>{},forgetMicrophone:async()=>{},update:async(action,build)=>{
      if(action==='help' && phase==='manual')sessionStorage.openedDownload='yes';
      if(action==='check')phase=sessionStorage.manual?'manual':'checking';
      if(action==='status' && phase==='checking'){
        phase=updated?'current':'available';
        if(!updated)sessionStorage.offer='yes';
      }
      if(action==='download' && build===5)phase='downloading';
      const progress=Number(sessionStorage.progress || 42);
      if(action==='status' && phase==='downloading' && progress===100)phase='ready';
      if(action==='cancel')sessionStorage.cancelled='yes';
      if(action==='install'){
        phase='installing';
        sessionStorage.installed='yes';
      }
      const justUpdated=installed;
      installed=false;
      return {phase,build:updated?5:4,version:updated?'0.3.0':'0.2.0',justUpdated,progress,
        ...(!updated && phase!=='current' && phase!=='checking' && {next:5,nextVersion:'0.3.0'}),
        providers:updated?'Codex 0.10.0 (updated) · Claude Code update unverified':undefined}
    }};
  })()`);
  let activeAtUpdate = false;
  await owner.route('**/api/usage', (route) =>
    route.fulfill({
      json: { usage: [{ accountId: work.id, provider: 'codex', days, windows }], partial: false },
    }),
  );
  await owner.route('**/api/state', async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const state = await response.json();
    await route.fulfill({
      json: {
        ...state,
        installed: ['demo', 'codex', 'claude'],
        checkingAccounts,
        accounts: connected
          ? [work, personal, other]
          : checkingAccounts
            ? [{ ...work, connected: false, verified: false }]
            : [],
        machines: [
          { id: 'render', name: 'Render PC', capabilities: caps, lastReportAt: Date.now(), activity },
          { id: 'old', name: 'Laptop', capabilities: caps, lastReportAt: now - 120000, activity: null },
        ],
        usage: [{ accountId: work.id, provider: 'codex', days, windows }],
        threads: [
          {
            id: activeThread,
            title: 'Active fixture',
            model: 'gpt-6.1-astra',
            effort: 'high',
            reportedModel: 'gpt-6.1-astra',
            reportedEffort: 'max',
            accountId: work.id,
            provider: 'codex',
            status: testingPermissions ? 'running' : testingQuota ? 'blocked' : 'idle',
            active: testingPermissions ? { id: activeTurn, startedAt: now, permission: turnMode } : undefined,
            messages: [
              { id: 'live', role: 'assistant', at: now, text: reply, model: 'gpt-6.1-astra' },
              {
                id: 'start',
                role: 'system',
                provider: 'codex',
                at: now - 65000,
                text: 'Check dependencies and report any version conflicts.',
                model: 'gpt-6.2-sol',
                agent: { ...agentRef, name: 'Dependencies', state: 'running', role: 'user' },
              },
              {
                id: 'nested',
                role: 'system',
                provider: 'codex',
                at: now - 3000,
                text: '[sub-agent] Command: pnpm list',
                agent: agentRef,
              },
              {
                id: 'nested-exit',
                role: 'system',
                provider: 'codex',
                at: now - 2000,
                text: 'Command exited with 1',
                agent: agentRef,
              },
              {
                id: 'report',
                role: 'system',
                provider: 'codex',
                at: now - 1000,
                text: 'The **lockfile** matches the project.',
                agent: { ...agentRef, role: 'assistant' },
              },
              ...(agentFinished
                ? [
                    {
                      id: 'complete',
                      role: 'system',
                      provider: 'codex',
                      at: now,
                      text: 'Agent finished',
                      agent: { ...agentRef, state: 'finished' },
                    },
                    ...['codex', 'claude'].map((provider, i) => ({
                      id: 'review-' + i,
                      role: 'system',
                      provider,
                      at: now,
                      text: i ? 'No problems on mobile.' : 'The build passed.',
                      agent: {
                        id: 'worker-' + i,
                        turn: activeTurn,
                        name: i ? 'Layout' : 'Build',
                        state: 'finished',
                        role: 'assistant',
                      },
                    })),
                  ]
                : []),
            ],
            children: [],
            queue: [],
          },
          {
            id: 'recommended',
            title: 'Recommended fixture',
            provider: 'claude',
            accountId: other.id,
            status: 'idle',
            messages: [],
            children: [],
            queue: [],
          },
          {
            id: 'unbound',
            title: 'Unbound thread',
            provider: 'codex',
            status: activeAtUpdate ? 'running' : 'idle',
            active: activeAtUpdate ? { id: 'turn', startedAt: now } : undefined,
            messages: [
              { role: 'user', text: 'Check the workspace.' },
              { role: 'assistant', text: 'I’ll check the current branch and run the tests.' },
              { text: 'Command: git branch --show-current', model: 'gpt-6.3-astra' },
              { text: 'Approved once.' },
              { text: 'Codex warning: Automatic approval review approved (risk: low)' },
              { text: 'Command exited with 0' },
              { text: 'Command: pnpm test\n# ' + 'x'.repeat(260), model: 'gpt-6.3-astra' },
              { text: 'Command exited with 1' },
              { text: 'Native sub-agent call: spawnAgent' },
              { text: '[sub-agent] Command: git status', model: 'gpt-6.2-sol' },
              { text: 'Command exited with 0' },
              { role: 'assistant', text: 'One test failed. I’ll check the fixture.' },
              { text: 'Command: git diff' },
              { text: 'Command exited with 0' },
            ].map((message, i) => ({ id: String(i), at: now, role: 'system', ...message })),
            children: [],
            queue: [],
          },
        ],
      },
    });
  });
  const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
  const codexLevels = [...levels, 'ultra'];
  let hasOpus55 = false;

  const fable = new Promise<void>((resolve) => {
    releaseFable = resolve;
  });
  await owner.route('**/api/accounts', async (route) => {
    const request = route.request().postDataJSON();
    if (request.kind === 'limits')
      return route.fulfill({
        json: [{ label: '5h', usedPercent: request.id === work.id ? 48 : 12, resetsAt: now + 8000000 }],
      });
    assert.equal(checkingAccounts, false, 'Model and reasoning requests must wait for account checks');
    if (request.kind === 'effort') {
      assert.notEqual(request.model, '');
      if (request.model === 'fable') await fable;
      const level = request.model === 'fable' ? 'xhigh' : request.model === 'haiku' ? null : 'medium';
      return route.fulfill({ json: level });
    }
    assert.equal(request.kind, 'models');
    const json =
      request.id === other.id
        ? [
            { id: '', name: 'Default (recommended)', recommended: true },
            { id: 'opus', name: hasOpus55 ? 'Claude Opus 5.5' : 'Opus', recommended: true, efforts: levels },
            { id: 'fable', name: 'Fable', resolved: 'claude-fable-5-2', recommended: false, efforts: levels },
            { id: 'haiku', name: 'Haiku', resolved: 'claude-haiku-5-5', recommended: false },
          ]
        : [
            {
              id: 'gpt-6.3-astra',
              name: 'GPT-6.3-Astra',
              recommended: true,
              effort: 'medium',
              efforts: [...codexLevels, 'persistent'],
            },
            {
              id: 'gpt-6.2-sol',
              name: 'GPT-6.2-Sol',
              recommended: false,
              effort: 'medium',
              efforts: codexLevels,
            },
            {
              id: 'gpt-6.1-astra',
              name: 'GPT-6.1-Astra',
              recommended: false,
              effort: 'medium',
              efforts: codexLevels,
            },
            ...Array.from({ length: 5 }, (_, i) => ({
              id: 'extra-' + i,
              name: 'Additional model ' + (i + 1),
              recommended: false,
            })),
          ];
    await route.fulfill({ json });
  });
  await owner.goto(app.origin);
  await owner.getByLabel('Access key').fill(secret);
  await owner.getByRole('button', { name: 'Unlock workspace' }).click();
  await owner.getByRole('button', { name: /ChatGPT/ }).click();
  await owner.getByPlaceholder('Personal or Work').fill('Work');
  await owner.screenshot({ path: '/tmp/hive-signin.png' });
  // During startup a saved profile initially has no verified identity. Even
  // partial success must not open setup or select the wrong default account.
  checkingAccounts = true;
  await owner.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('.account-screen')) document.documentElement.dataset.sawSetup = 'yes';
    }).observe(document, { childList: true, subtree: true });
  });
  const checking = owner.waitForResponse('**/api/state');
  await owner.reload();
  await checking;
  const loading = owner.getByRole('status', { name: 'Loading Hive' });
  await loading.waitFor();
  const flying = loading.locator('.bee ellipse').first();
  const positionBefore = await flying.boundingBox();
  await owner.waitForTimeout(350);
  assert.notDeepEqual(await flying.boundingBox(), positionBefore);
  assert.equal(await owner.locator('.account-screen,.app').count(), 0);
  await owner.screenshot({ path: '/tmp/hive-loading.png' });
  await owner.emulateMedia({ reducedMotion: 'reduce' });
  await flying.waitFor({ state: 'hidden' });
  assert.ok(await loading.locator('svg').isVisible());
  await owner.emulateMedia({ reducedMotion: 'no-preference' });
  connected = true;
  checkingAccounts = false;
  const choose = owner.getByRole('button', { name: /Choose model/ });
  await choose.filter({ hasText: 'Astra 6.3' }).waitFor();
  assert.equal(await owner.locator('html').getAttribute('data-saw-setup'), null);
  assert.equal(await loading.count(), 0);
  const permission = owner.locator('.composer').getByRole('button', { name: 'Ask', exact: true });
  const chooseAsk = async () => {
    await owner.getByRole('button', { name: 'Settings', exact: true }).click();
    await owner.getByRole('button', { name: 'Ask', exact: true }).click();
    await owner.getByRole('button', { name: 'Ask', exact: true, pressed: true }).waitFor();
    await owner.getByLabel('Close settings').click();
    await owner.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });
    await permission.waitFor();
  };
  assert.ok(await permission.isHidden());
  await chooseAsk();
  assert.match((await permission.getAttribute('data-tip'))!, /Settings → General/);
  await owner.getByRole('button', { name: 'Settings', exact: true }).click();
  await owner.getByText(/Applies to new turns on this machine/).waitFor();
  await owner.getByRole('button', { name: 'Forget microphone permission' }).click();
  await owner.getByText('Hive will ask again the next time you dictate.').waitFor();
  await owner.getByRole('button', { name: 'Ask', exact: true, pressed: true }).waitFor();
  await owner.getByRole('button', { name: 'Auto', exact: true }).click();
  await owner.getByRole('button', { name: 'Auto', exact: true, pressed: true }).waitFor();
  await owner.getByLabel('Close settings').click();
  await owner.locator('.permission').waitFor({ state: 'hidden' });
  await owner.getByRole('button', { name: /Active fixture/ }).click();
  // A turn already running in Ask keeps it after the machine default changes.
  await permission.waitFor();
  await owner.getByRole('button', { name: 'Settings', exact: true }).click();
  await owner.getByText('Changes apply to this turn (Ask) and new turns (Auto) on this machine.').waitFor();
  await owner.getByRole('button', { name: 'Ask', exact: true, pressed: true }).waitFor();
  await owner.getByLabel('Close settings').click();
  // Closing keeps the native modal open through its exit animation. Only
  // type into the underlying composer once it can actually receive input.
  await owner.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'detached' });
  // The permission changes below broadcast snapshots of the same live reply.
  const live = owner.locator('.assistant[data-streaming]');
  const activityRow = owner.locator('.log .chat-activity');
  await activityRow.getByText('Working…').waitFor();
  assert.ok(await live.isHidden(), 'No empty assistant header before the first paragraph');
  const workerRow = owner.locator('.timeline .agent-replies');
  await workerRow.getByText(/Running/).waitFor();
  assert.match(await workerRow.locator('.agent-disclosure').innerText(), /Subagent/);
  assert.equal(await workerRow.locator('.agent-author strong').innerText(), 'Dependencies');
  assert.equal(await workerRow.locator('.agent-answer strong').innerText(), 'lockfile');
  assert.match(await workerRow.locator('.agent-task').innerText(), /Check dependencies/);
  assert.doesNotMatch(await workerRow.innerText(), /failed/i);
  assert.equal(await owner.locator('.assistant + .agent-replies').count(), 1);
  const pinnedRow = await workerRow.elementHandle();
  const parentDraft = owner.getByLabel('Message', { exact: true });
  await parentDraft.fill('Draft for the lead');
  assert.equal(await parentDraft.inputValue(), 'Draft for the lead');
  // Sample the first render. Waiting for the chat to settle misses a parent
  // reply that stays visible for the duration of the disclosure animation.
  const replyAtOpen = await workerRow.locator('.agent-answer').evaluateHandle((reply) => {
    const conversation = reply.closest('.conversation')!;
    const visible: boolean[] = [];
    const observer = new MutationObserver(() => {
      if (!conversation.querySelector('.agent-chat')) return;
      visible.push(reply.checkVisibility({ visibilityProperty: true }));
      if (visible.length === 2) observer.disconnect();
    });
    observer.observe(conversation, { attributeFilter: ['class'] });
    return visible;
  });
  const inspector = owner.getByRole('region', { name: /Chat with/ });
  await workerRow.getByRole('button', { name: 'Open chat with Dependencies' }).click();
  await inspector.getByRole('button', { name: 'Parent thread' }).click();
  await workerRow.locator('.agent-answer').waitFor();
  const switcher = owner.getByRole('button', { name: 'View subagents, 1 running' });
  assert.equal(await switcher.innerText(), '1');
  await switcher.click();
  const roster = owner.getByRole('group', { name: 'Subagent chats' });
  assert.equal(await roster.locator('[aria-current]').locator('strong').innerText(), 'Active fixture');
  await roster.getByRole('button', { name: /Dependencies/ }).click();
  await inspector
    .locator('article.user')
    .getByText(/Check dependencies/)
    .waitFor();
  assert.deepEqual(await replyAtOpen.jsonValue(), [false, false]);
  await inspector.locator('article.assistant strong').getByText('lockfile').waitFor();
  await inspector.locator('.chat-activity').getByText('Working…').waitFor();
  assert.equal(await owner.locator('dialog[open]').count(), 0);
  assert.ok(await owner.locator('.composer').isHidden());
  await inspector.locator('summary').click();
  await inspector.getByText('Command: pnpm list').waitFor();
  await inspector.getByText('Command exited with 1').waitFor();
  await owner.screenshot({ path: '/tmp/hive-agent-chat.png', animations: 'disabled' });
  await switcher.click();
  assert.equal(await roster.locator('[aria-current] strong').innerText(), 'Dependencies');
  await roster.getByRole('button', { name: /Active fixture.*Parent/ }).click();
  await inspector.waitFor({ state: 'hidden' });
  assert.equal(await parentDraft.inputValue(), 'Draft for the lead');
  await parentDraft.clear();
  agentFinished = true;
  assert.equal(await live.locator('p').count(), 0);
  reply = 'First **paragraph**.\n\nSec';
  await permission.click();
  await owner.locator('.permission').waitFor({ state: 'hidden' });
  assert.equal(turnMode, 'auto');
  await workerRow.getByText('3 replied').waitFor();
  for (const stack of [owner.locator('.agent-button'), workerRow]) {
    assert.deepEqual(await stack.locator('.agent-total b').allTextContents(), ['2', '1']);
    const [a, b] = await stack.locator('.agent-total').evaluateAll((items) =>
      items.map((item) => {
        const disc = item.getBoundingClientRect();
        const logo = item.querySelector('.provider-icon')!.getBoundingClientRect();
        const button = item.closest('button')!.getBoundingClientRect();
        return {
          left: disc.left,
          right: disc.right,
          dx: logo.x + logo.width / 2 - (disc.x + disc.width / 2),
          dy: logo.y + logo.height / 2 - (button.y + button.height / 2),
          badgeTop: item.querySelector('b')!.offsetTop,
        };
      }),
    );
    assert.ok(a.right > b.left && a.left < b.left);
    for (const { dx, dy, badgeTop } of [a, b]) {
      assert.ok(Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5, 'Keep the logo centered');
      assert.ok(badgeTop >= 0, 'Inset the badge into the disc');
    }
  }
  assert.ok(await pinnedRow.evaluate((el) => el.isConnected));
  assert.equal(await workerRow.locator('.agent-answer').count(), 3);
  await owner.screenshot({ path: '/tmp/hive-agent-replies.png', animations: 'disabled' });
  const panel = workerRow.locator('.agent-feed');
  const initialHeight = await panel.evaluate((el) => el.clientHeight);
  const foldFrames = await panel.evaluateHandle((el) => {
    const heights: number[] = [];
    el.addEventListener('transitionrun', (event) => {
      if (
        !(event instanceof TransitionEvent) ||
        event.target !== el ||
        event.propertyName !== 'grid-template-rows'
      )
        return;
      const fold = el
        .getAnimations()
        .find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows')!;
      fold.currentTime = Number(fold.effect!.getTiming().duration) / 2;
      heights.push(el.clientHeight);
    });
    return heights;
  });
  await workerRow.locator('.agent-disclosure').click();
  await workerRow.locator('.agent-feed').waitFor({ state: 'hidden' });
  await owner.locator('.agent-button').click();
  assert.equal(
    await roster
      .getByRole('button', { name: /Dependencies/ })
      .locator('time')
      .innerText(),
    '01:05',
  );
  await roster.locator('.agent-all').click();
  await workerRow.getByText('No problems on mobile.').waitFor();
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const heights = await foldFrames.jsonValue();
  assert.equal(heights.length, 2);
  assert.ok(heights.every((height) => height > 0 && height < initialHeight));
  assert.equal(await owner.locator('.timeline .event').count(), 0);
  const composer = owner.locator('.composer');
  await composer.locator('.end .submit[aria-label="Stop"]').waitFor();
  await composer.screenshot({ path: '/tmp/hive-composer-stop.png' });
  await composer.getByLabel('Message', { exact: true }).fill('Check the tests too');
  assert.ok(await composer.getByRole('button', { name: 'Send', exact: true }).isEnabled());
  await composer.screenshot({ path: '/tmp/hive-composer-send.png' });
  await composer.getByLabel('Message', { exact: true }).clear();
  await live.locator('strong').waitFor();
  assert.deepEqual(await live.locator('p').allTextContents(), ['First paragraph.']);
  reply += 'ond paragraph.\n\n' + 'More context.\n\n'.repeat(24) + 'Unfinished';
  await chooseAsk();
  assert.equal(turnMode, 'ask');
  await live.getByText('Second paragraph.').waitFor();
  assert.equal(await activityRow.innerText(), 'Working…');
  await owner.waitForFunction(() => {
    const el = document.querySelector('.log')!;
    return el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 2;
  });
  assert.equal(await live.getByText('Unfinished').count(), 0);
  await owner.locator('.log').evaluate((el) => {
    el.scrollTop = 0;
  });
  await owner.getByRole('button', { name: 'Scroll to end' }).waitFor();
  reply += ' paragraph.\n\nFinal fragment';
  await permission.click();
  await owner.locator('.permission').waitFor({ state: 'hidden' });
  await live.getByText('Unfinished paragraph.').waitFor();
  assert.equal(await owner.locator('.log').evaluate((el) => el.scrollTop), 0);
  testingPermissions = false;
  await chooseAsk();
  await owner.locator('.assistant').getByText('Final fragment').waitFor();
  await activityRow.waitFor({ state: 'hidden' });
  assert.equal(await owner.locator('.log').evaluate((el) => el.scrollTop), 0);
  testingQuota = true;
  await permission.click();
  await owner.locator('.permission').waitFor({ state: 'hidden' });
  const switchAccount = owner.getByRole('button', { name: 'Switch to Personal', exact: true });
  await switchAccount.waitFor();
  assert.equal(await owner.getByRole('button', { name: 'Switch to Work', exact: true }).count(), 0);
  await owner.route('**/api/command', (route) => route.fulfill({ json: activeThread }), { times: 1 });
  owner.once('dialog', (dialog) => void dialog.accept());
  const [quotaRequest] = await Promise.all([owner.waitForRequest('**/api/command'), switchAccount.click()]);
  assert.deepEqual(quotaRequest.postDataJSON().command, {
    kind: 'resume',
    id: activeThread,
    provider: 'codex',
    accountId: personal.id,
  });
  testingQuota = false;
  // A restored thread's profile can finish checking before the other profiles.
  checkingAccounts = true;
  await owner.reload();
  const restoring = owner.locator('.model-trigger');
  await restoring.waitFor();
  assert.ok(await restoring.isDisabled());
  assert.equal(await restoring.locator('.model-label').textContent(), 'Checking accounts…');
  assert.equal(await restoring.getAttribute('aria-label'), 'Choose model · Checking accounts…');
  assert.equal(await restoring.getAttribute('data-tip'), 'Work · Checking accounts… · gpt-6.1-astra');
  assert.equal(await owner.locator('.picker [role=slider]').count(), 0);
  checkingAccounts = false;
  await owner.getByLabel('Choose model · Astra 6.1 Max', { exact: true }).waitFor();
  // A preference belongs to new threads, even when saved from an existing conversation.
  const settingsButton = owner.getByRole('button', { name: 'Settings', exact: true });
  const defaultModel = owner.getByLabel('Default model', { exact: true });
  await settingsButton.click();
  await owner.getByRole('button', { name: 'Models', exact: true }).click();
  await defaultModel.press('Enter');
  await owner.getByRole('listbox').getByRole('group', { name: 'Work' }).waitFor();
  await owner.getByRole('heading', { name: 'Settings' }).click();
  assert.equal(await defaultModel.getAttribute('aria-expanded'), 'false');
  assert.ok(await defaultModel.evaluate((el) => el === document.activeElement));
  await chooseOption(defaultModel, work.id + ':gpt-6.2-sol');
  await owner.getByLabel('Close settings').click();
  await owner.getByLabel('Choose model · Astra 6.1 Max', { exact: true }).waitFor();
  assert.match((await choose.getAttribute('data-tip'))!, /Astra 6.1 Max · gpt-6.1-astra/);
  const reasoning = owner.getByRole('slider', { name: /Reasoning for/ });
  const choiceShots = '/tmp/hive-effort-slider-shots/';
  const pickerShot = async (file: string) => {
    await owner.screenshot({ path: choiceShots + file + '.png', animations: 'disabled' });
  };
  // The fixture keeps reporting the original selection between mocked commands.
  const configure = async (click: () => Promise<void>, expected: object) => {
    await owner.route('**/api/command', (route) => route.fulfill({ json: activeThread }), { times: 1 });
    const [response] = await Promise.all([owner.waitForResponse('**/api/command'), click()]);
    assert.deepEqual(response.request().postDataJSON().command, {
      kind: 'configure',
      id: activeThread,
      provider: 'codex',
      accountId: work.id,
      ...expected,
    });
  };
  await owner.getByRole('button', { name: /Recommended fixture/ }).click();
  await owner.getByLabel('Choose model · Opus Medium', { exact: true }).waitFor();
  await choose.click();
  await owner
    .locator('.pick-model')
    .filter({ hasText: 'Opus' })
    .and(owner.locator('[aria-pressed=true]'))
    .waitFor();
  assert.equal(await reasoning.getAttribute('aria-label'), 'Reasoning for Opus');
  assert.equal(await reasoning.getAttribute('aria-valuemax'), '4');
  assert.equal(await reasoning.getAttribute('aria-valuetext'), 'Medium');
  await owner.keyboard.press('Escape');
  await owner.getByRole('button', { name: /Active fixture/ }).click();
  await choose.click();
  assert.equal(await reasoning.getAttribute('aria-label'), 'Reasoning for Astra 6.1');
  assert.equal(await reasoning.getAttribute('aria-valuemin'), '0');
  assert.equal(await reasoning.getAttribute('aria-valuemax'), '5');
  assert.equal(await reasoning.getAttribute('aria-valuenow'), '4');
  assert.equal(await reasoning.getAttribute('aria-valuetext'), 'Max');
  assert.equal(await reasoning.locator('.effort-tick').count(), 6);
  assert.equal(await reasoning.locator('[data-default=true] small').innerText(), 'Default');
  await pickerShot('other');
  const sliderCommands: unknown[] = [];
  const record = (request: import('playwright').Request) => {
    if (request.url().endsWith('/api/command')) sliderCommands.push(request.postDataJSON().command);
  };
  owner.on('request', record);
  const track = (await reasoning.boundingBox())!;
  const moveTo = (i: number) => owner.mouse.move(track.x + (track.width * i) / 5, track.y + 16, { steps: 5 });
  await moveTo(4);
  await owner.mouse.down();
  await moveTo(2);
  assert.equal(await reasoning.getAttribute('aria-valuetext'), 'High');
  await pickerShot('mid-drag');
  assert.equal(await owner.locator('.reasoning-value').innerText(), 'High');
  await moveTo(1);
  assert.equal(sliderCommands.length, 0);
  await configure(() => owner.mouse.up(), {
    model: 'gpt-6.1-astra',
    effort: 'medium',
  });
  assert.equal(sliderCommands.length, 1);
  await owner.getByLabel('Choose model · Astra 6.1 Medium', { exact: true }).waitFor();
  const focusedLevel = async (level: string) => {
    await owner.locator(`.effort-track:focus[aria-valuetext="${level}"]`).waitFor();
    assert.equal(await choose.getAttribute('aria-expanded'), 'true');
  };
  await focusedLevel('Medium');
  await pickerShot('default');
  await configure(() => reasoning.click({ position: { x: track.width * 0.62, y: 16 } }), {
    model: 'gpt-6.1-astra',
    effort: 'xhigh',
  });
  await focusedLevel('Extra High');
  await configure(
    async () => {
      // Freeze the 350 ms save timer across the keyboard burst. On a busy host
      // the accessibility queries between key presses can take longer than that.
      const start = Date.now();
      await owner.clock.install({ time: start });
      await owner.clock.pauseAt(start + 1000);
      await reasoning.press('End');
      assert.equal(await reasoning.getAttribute('aria-valuetext'), 'Ultra');
      await reasoning.press('Home');
      assert.equal(await reasoning.getAttribute('aria-valuetext'), 'Low');
      await reasoning.press('ArrowRight');
      await reasoning.press('ArrowUp');
      await reasoning.press('ArrowLeft');
      assert.equal(await reasoning.getAttribute('aria-valuenow'), '1');
      assert.equal(sliderCommands.length, 2);
      await owner.clock.runFor(350);
      await owner.clock.resume();
    },
    { model: 'gpt-6.1-astra', effort: 'medium' },
  );
  assert.equal(sliderCommands.length, 3);
  owner.off('request', record);
  await focusedLevel('Medium');
  await owner.route(
    '**/api/command',
    (route) => route.fulfill({ status: 409, json: 'Reasoning save failed' }),
    { times: 1 },
  );
  await owner.keyboard.press('ArrowRight');
  await owner.getByText('Reasoning save failed', { exact: true }).waitFor();
  await focusedLevel('Max');

  // Hold the first receipt through two more clicks. Only the latest change should follow it.
  let releaseChange!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseChange = resolve;
  });
  await owner.route(
    '**/api/command',
    async (route) => {
      await gate;
      await route.fulfill({ json: activeThread });
    },
    { times: 1 },
  );
  const clickStop = (i: number) => reasoning.click({ position: { x: (track.width * i) / 5, y: 16 } });
  await Promise.all([owner.waitForRequest('**/api/command'), clickStop(1)]);
  await focusedLevel('Medium');
  await clickStop(2);
  await clickStop(3);
  await focusedLevel('Extra High');
  await owner.route('**/api/command', (route) => route.fulfill({ json: activeThread }), { times: 1 });
  const lastChange = owner.waitForRequest('**/api/command');
  releaseChange();
  assert.equal((await lastChange).postDataJSON().command.effort, 'xhigh');
  await focusedLevel('Extra High');

  const solRow = owner.locator('.pick-model').filter({ hasText: 'Sol 6.2' });
  await owner.keyboard.press('Tab');
  await solRow.focus();
  await owner.keyboard.press('ArrowLeft');
  await owner.getByRole('slider', { name: 'Reasoning for Sol 6.2' }).waitFor();
  const catalogPosition = () =>
    solRow.evaluate((el) => [el.getBoundingClientRect().top, el.closest('.catalog')!.scrollTop]);
  const beforeSelection = await catalogPosition();
  await configure(() => clickStop(2), { model: 'gpt-6.2-sol', effort: 'high' });
  await focusedLevel('High');
  assert.equal(await solRow.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await catalogPosition(), beforeSelection);
  await pickerShot('preview-selected');
  await configure(() => owner.locator('.pick-model').getByText('Sol 6.2').click(), {
    model: 'gpt-6.2-sol',
    effort: 'high',
  });
  await choose.click();
  await configure(() => owner.locator('.pick-model').getByText('Additional model 1').click(), {
    model: 'extra-0',
  });
  await choose.click();
  await owner.getByLabel('Choose account for Astra 6.1').click();
  await owner
    .locator('.model-accounts')
    .getByRole('button', { name: /Personal/ })
    .click();
  await configure(() => owner.getByRole('button', { name: 'Switch account', exact: true }).click(), {
    accountId: personal.id,
    model: 'gpt-6.1-astra',
    effort: 'high',
  });
  const newThread = owner.getByRole('button', { name: 'New thread', exact: true });
  await newThread.click();
  await choose.filter({ hasText: 'Sol 6.2' }).waitFor();
  await choose.click();
  await owner.locator('.catalog').getByText('Astra 6.3', { exact: true }).click();
  await choose.filter({ hasText: 'Astra 6.3' }).waitFor();
  await owner.getByRole('button', { name: /Active fixture/ }).click();
  await newThread.click();
  await choose.filter({ hasText: 'Sol 6.2' }).waitFor();
  await choose.click();
  await reasoning.waitFor();
  assert.equal(await reasoning.getAttribute('aria-valuemax'), '5');
  await pickerShot('normal');
  await owner.getByPlaceholder('Find a model').press('ArrowUp');
  await owner.keyboard.press('Home');
  await owner.getByLabel('Choose model · Sol 6.2 Low', { exact: true }).waitFor();
  await focusedLevel('Low');
  await owner.keyboard.press('ArrowRight');
  await owner.mouse.click(2, 2);
  await owner.getByLabel('Choose model · Sol 6.2 Medium', { exact: true }).waitFor();
  assert.equal(await choose.getAttribute('aria-expanded'), 'false');
  await choose.click();
  await owner.getByPlaceholder('Find a model').press('ArrowUp');
  await owner.keyboard.press('End');
  await owner.keyboard.press('Escape');
  await owner.getByLabel('Choose model · Sol 6.2 Ultra', { exact: true }).waitFor();
  await owner.reload();
  await owner.getByLabel('Choose model · Sol 6.2 Ultra', { exact: true }).waitFor();
  await owner.route('**/api/command', (route) => route.fulfill({ json: activeThread }), { times: 1 });
  await owner.getByLabel('Message', { exact: true }).fill('Check the default');
  const [creation] = await Promise.all([
    owner.waitForRequest('**/api/command'),
    owner.getByRole('button', { name: 'Send', exact: true }).click(),
  ]);
  const created = creation.postDataJSON().command;
  assert.equal(created.kind, 'create');
  assert.ok(!('isolated' in created));
  assert.equal(created.accountId, work.id);
  assert.equal(created.model, 'gpt-6.2-sol');
  assert.equal(created.effort, 'ultra');
  await choose.filter({ hasText: 'Astra 6.1' }).waitFor();
  // Claude's alias for a family carries no version. The account's model list names it, with the
  // picker closed and nothing remembered on the device.
  await settingsButton.click();
  await owner.getByRole('button', { name: 'Models', exact: true }).click();
  await chooseOption(defaultModel, other.id + ':fable');
  await owner.getByLabel('Close settings').click();
  await owner.getByRole('button', { name: 'New thread', exact: true }).click();
  await owner.evaluate(() => localStorage.removeItem('hive.modelNames'));
  await owner.reload();
  await choose.filter({ hasText: 'Fable 5.2' }).waitFor();
  assert.equal(await owner.locator('.catalog').count(), 0);
  await owner.screenshot({ path: '/tmp/hive-model-alias.png' });
  await settingsButton.click();
  await owner.getByRole('button', { name: 'Models', exact: true }).click();
  await chooseOption(defaultModel, '');
  await owner.getByLabel('Close settings').click();
  await owner.getByRole('button', { name: 'New thread', exact: true }).click();
  await owner.reload();
  await owner.getByRole('button', { name: 'Chat mode · Normal' }).click();
  await owner.getByRole('button', { name: 'Review', exact: true }).click();
  await owner.getByText('Opus 5.5 unavailable. Choose a reviewer.').waitFor();
  await owner.getByLabel('Edit reviewer').click();
  await chooseOption(owner.getByLabel('Reviewer 1 account'), other.id);
  await chooseOption(owner.getByLabel('Reviewer 1 model'), 'opus');
  assert.equal(await owner.getByRole('button', { name: 'Add agent' }).count(), 0);
  await owner.getByRole('button', { name: 'Chat mode · Review' }).click();
  hasOpus55 = true;
  await owner.getByRole('button', { name: 'Review', exact: true }).click();
  await owner.getByRole('button', { name: 'Chat mode · Normal' }).click();
  await owner.getByRole('button', { name: 'Review', exact: true }).click();
  await owner.getByText('Reviewer · Opus 5.5').waitFor();
  await owner.getByLabel('Edit reviewer').click();
  assert.equal(await owner.getByLabel('Reviewer 1 account').getAttribute('value'), other.id);
  assert.equal(await owner.getByLabel('Reviewer 1 model').getAttribute('value'), 'opus');
  hasOpus55 = false;
  await owner.getByRole('button', { name: 'Chat mode · Review' }).click();
  await owner.getByLabel('Swarm', { exact: true }).click();
  await owner.getByLabel('Edit agents').click();
  assert.equal(await owner.getByLabel('Agent 1 account').getAttribute('value'), work.id);
  await chooseOption(owner.getByLabel('Agent 1 account'), other.id);
  await chooseOption(owner.getByLabel('Agent 1 model'), 'opus');
  await owner.getByRole('button', { name: 'Remove agent 3' }).click();
  // Agents on the lead's provider share its account.
  const agentAccount = owner.getByLabel('Agent 2 account');
  assert.equal(await agentAccount.getAttribute('value'), work.id);
  await agentAccount.click();
  const accountOptions = owner.getByRole('listbox').getByRole('option');
  await accountOptions.filter({ hasText: work.email }).waitFor();
  assert.equal(await accountOptions.filter({ hasText: personal.email }).count(), 0);
  await owner.keyboard.press('Escape');
  await chooseOption(owner.getByLabel('Agent 2 model'), 'gpt-6.2-sol');
  assert.equal(await owner.getByLabel('Agent 1 model').getAttribute('value'), 'opus');
  await owner.screenshot({ path: '/tmp/hive-swarm-accounts.png', animations: 'disabled' });
  await owner.getByRole('button', { name: 'Chat mode · Swarm' }).click();
  await owner.getByRole('button', { name: 'Swarm', exact: true }).click();
  await owner.getByLabel('Settings', { exact: true }).click();
  const aboutSearch = owner.getByRole('searchbox', { name: 'Search settings' });
  await aboutSearch.fill('version');
  await owner.getByRole('dialog').getByText('Version 0.2.0', { exact: true }).waitFor();
  await aboutSearch.clear();
  await owner.getByRole('button', { name: 'Machines', exact: true }).click();
  await owner.screenshot({ path: '/tmp/hive-settings.png', animations: 'disabled' });
  await owner.getByLabel('Close settings').click();
  await owner.getByLabel('Usage', { exact: true }).click();
  await owner.locator('.token-total').filter({ hasText: '148K' }).waitFor();
  await owner.screenshot({ path: '/tmp/hive-usage.png', animations: 'disabled' });
  await owner.getByRole('tab', { name: 'Limits' }).click();
  await owner.getByText('57%', { exact: true }).waitFor();
  await owner.getByRole('button', { name: 'Refresh all accounts' }).click();
  await owner.getByText('52%', { exact: true }).waitFor();
  await owner.getByRole('tab', { name: 'Tokens' }).click();
  await owner.getByText('30 days', { exact: true }).click();
  await owner.locator('.usage-plot button').nth(29).waitFor();
  await chooseOption(owner.getByLabel('Usage account'), other.id);
  await owner.getByText(/No token activity/).waitFor();
  await owner.getByLabel('Close usage').click();
  await owner.getByLabel('Machine pool').click();
  await owner.getByText('3 agents', { exact: true }).waitFor();
  await owner.getByText('No live data', { exact: true }).waitFor();
  await owner.screenshot({ path: '/tmp/hive-pool.png' });
  await owner.getByRole('button', { name: /Render PC/ }).click();
  await owner.locator('dialog .adapter').filter({ hasText: 'Test GPU' }).waitFor();
  await owner.screenshot({ path: '/tmp/hive-remote.png', animations: 'disabled' });
  assert.equal(
    await owner.locator('dialog').evaluate((el) => getComputedStyle(el, '::backdrop').backdropFilter),
    'blur(7px)',
  );
  await owner.keyboard.press('Escape');
  await choose.click();
  await owner.locator('.catalog').getByText('Astra 6.3', { exact: true }).waitFor();
  await owner.screenshot({ path: '/tmp/hive-models.png' });
  const models = owner.locator('.catalog .pick-model');
  await reasoning.waitFor();
  assert.equal(await reasoning.getAttribute('aria-valuemax'), '6');
  await pickerShot('seven');
  await owner.setViewportSize({ width: 390, height: 844 });
  await pickerShot('phone');
  await owner.setViewportSize({ width: 640, height: 380 });
  await pickerShot('short');
  assert.ok(
    await reasoning.evaluate(
      (el) => el.getBoundingClientRect().bottom <= el.closest('.model-list')!.getBoundingClientRect().bottom,
    ),
  );
  await owner.setViewportSize({ width: 1200, height: 800 });
  await owner.keyboard.press('Escape');
  await owner.locator('header .theme-switch').click();
  await choose.click();
  await pickerShot('light');
  await owner.keyboard.press('Escape');
  await owner.locator('header .theme-switch').click();
  await choose.click();
  // Freeze the actual crossfade as keyboard focus moves from Astra to Sol.
  await owner.getByPlaceholder('Find a model').press('ArrowDown');
  await owner.locator('.reasoning').evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
    el.addEventListener(
      'animationstart',
      () => {
        for (const animation of el.getAnimations({ subtree: true })) animation.pause();
      },
      { once: true },
    );
  });
  await owner.keyboard.press('ArrowDown');
  await owner.locator('.reasoning-options[aria-hidden]').waitFor();
  for (const time of [40, 100, 150]) {
    await owner.locator('.reasoning').evaluate((el, time) => {
      for (const animation of el.getAnimations({ subtree: true })) animation.currentTime = time;
    }, time);
    await owner.locator('.model-list').screenshot({ path: choiceShots + 'change-' + time + '.png' });
  }
  await owner
    .locator('.reasoning')
    .evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.finish()));
  await owner.getByPlaceholder('Find a model').focus();
  assert.equal(await models.count(), 7);
  await owner.getByText('Show more', { exact: true }).click();
  assert.equal(await models.count(), 8);
  await owner.getByLabel('Favorite Astra 6.3', { exact: true }).click();
  await owner.getByLabel('Favorite models', { exact: true }).click();
  assert.equal(await models.count(), 1);
  await owner.getByLabel('ChatGPT models', { exact: true }).click();
  for (const width of [1200, 820, 720]) {
    await owner.setViewportSize({ width, height: 800 });
    assert.ok(
      await owner
        .locator('header .theme-switch')
        .evaluate((el) => el.getBoundingClientRect().right <= innerWidth - 146),
      'Keep workspace controls clear of Windows caption buttons',
    );
  }
  await owner.setViewportSize({ width: 1200, height: 800 });
  await owner.getByPlaceholder('Find a model').fill('sol');
  await owner.getByPlaceholder('Find a model').press('Enter');
  await owner.getByLabel('Choose model · Sol 6.2 Ultra', { exact: true }).waitFor();
  assert.equal(await choose.getAttribute('aria-expanded'), 'false');
  await choose.click();
  await owner.locator('.catalog').getByText('Astra 6.3', { exact: true }).waitFor();
  assert.equal(await owner.locator('.catalog').getByText('Astra 6.3', { exact: true }).count(), 1);
  const badge = owner.getByLabel('Choose account for Astra 6.3');
  const modelList = owner.getByRole('region', { name: 'Models', exact: true });
  const side = owner.getByRole('region', { name: 'Accounts for Astra 6.3' });
  const position = await modelList.boundingBox();
  await badge.click();
  await side.waitFor();
  const sidePosition = await side.boundingBox();
  assert.ok(
    position &&
      sidePosition &&
      sidePosition.x >= position.x + position.width &&
      sidePosition.x + sidePosition.width < 1200,
  );
  assert.deepEqual(await modelList.boundingBox(), position);
  await owner.screenshot({ path: '/tmp/hive-accounts.png' });
  const gptMark = await modelList
    .locator('.provider-icon.codex')
    .first()
    .evaluate((el) => getComputedStyle(el, '::before').maskImage);
  const claudeMark = await modelList
    .locator('.provider-icon.claude')
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundImage);
  assert.match(gptMark, /data:image\/svg\+xml/);
  assert.match(claudeMark, /data:image\/svg\+xml/);
  assert.notEqual(gptMark, claudeMark);
  await owner.keyboard.press('Escape');
  await side.waitFor({ state: 'hidden' });
  await badge.waitFor();
  await badge.click();
  await owner.getByRole('button', { name: /Personal/ }).click();
  await owner.locator('.model-trigger .account-badge[data-tip*="personal@example.invalid"]').waitFor();
  await choose.click();
  await owner.getByRole('button', { name: 'Claude models' }).click();
  await owner.locator('.catalog').getByText('Claude Opus 5.5', { exact: true }).waitFor();
  // A provider's "default" entry is not a row: Settings holds the model a new thread starts with.
  assert.equal(
    await owner
      .locator('.catalog')
      .getByText(/default/i)
      .count(),
    0,
  );
  // The most expensive family comes first, whatever order the provider lists them in.
  assert.deepEqual((await owner.locator('.catalog .pick-model > span').allTextContents()).filter(Boolean), [
    'Fable 5.2',
    'Claude Opus 5.5',
    'Haiku 5.5',
  ]);
  // A later catalogue with just "Opus" retains the version learned in Review.
  await owner.locator('.catalog').getByText('Claude Opus 5.5', { exact: true }).click();
  await choose.filter({ hasText: 'Claude Opus 5.5' }).waitFor();
  await choose.click();
  await owner.locator('.catalog').getByText('Fable 5.2', { exact: true }).click();
  const shots = choiceShots;
  await owner.getByLabel('Choose model · Fable 5.2', { exact: true }).waitFor();
  await choose.screenshot({ path: shots + 'pending.png', animations: 'disabled' });
  await choose.evaluate((button) => {
    button.querySelector('.model-effort')!.addEventListener(
      'animationstart',
      () => {
        for (const animation of button.getAnimations({ subtree: true })) animation.pause();
      },
      { once: true },
    );
  });
  await choose.click();
  await owner.getByPlaceholder('Find a model').press('ArrowUp');
  assert.ok(await reasoning.evaluate((el) => el === document.activeElement));
  assert.equal(await reasoning.locator('[data-default=true]').count(), 0);
  releaseFable!();
  await owner.getByLabel('Choose model · Fable 5.2 Extra High', { exact: true }).waitFor();
  await reasoning.locator('[data-default=true]').waitFor();
  assert.ok(await reasoning.evaluate((el) => el === document.activeElement));
  await owner.keyboard.press('Escape');
  assert.match((await choose.getAttribute('data-tip'))!, /Fable 5.2 Extra High · fable/);
  const tools = owner.locator('.tools');
  for (const time of [40, 100, 160]) {
    await choose.evaluate((button, time) => {
      for (const animation of button.getAnimations({ subtree: true })) animation.currentTime = time;
    }, time);
    await tools.screenshot({ path: shots + 'entrance-' + time + '.png' });
  }
  await choose.evaluate((button) =>
    button.getAnimations({ subtree: true }).forEach((animation) => animation.finish()),
  );
  await tools.screenshot({ path: shots + 'closed.png' });
  await owner.setViewportSize({ width: 390, height: 844 });
  await tools.screenshot({ path: shots + 'narrow.png', animations: 'disabled' });
  assert.ok(await choose.locator('.model-effort').isHidden());
  assert.ok(await choose.locator('.model-name').evaluate((node) => node.scrollWidth <= node.clientWidth));
  assert.ok(await tools.evaluate((el) => el.getBoundingClientRect().height < 45));
  await owner.setViewportSize({ width: 1200, height: 800 });
  await choose.click();
  const noLevel = owner.waitForResponse(
    (response) =>
      response.url().endsWith('/api/accounts') && response.request().postDataJSON().model === 'haiku',
  );
  await owner.locator('.catalog').getByText('Haiku 5.5', { exact: true }).click();
  assert.equal(await (await noLevel).json(), null);
  await owner.getByLabel('Choose model · Haiku 5.5', { exact: true }).waitFor();
  await tools.screenshot({ path: shots + 'no-level.png', animations: 'disabled' });
  assert.equal(await choose.locator('.model-effort').innerText(), '');
  await choose.click();
  assert.equal(await reasoning.count(), 0);
  await pickerShot('none');
  await owner.keyboard.press('Escape');
  await owner.getByLabel('Message', { exact: true }).fill('unsent');
  const check = owner.locator('.update-check');
  const dot = owner.locator('.update-dot');
  const updateArea = { x: 0, y: 600, width: 275, height: 200 };
  // Sample the real exit before display switches to none, including timer-driven removal.
  const observeExit = (badge: typeof dot) =>
    badge.evaluateHandle((el) => {
      const frames: number[][] = [];
      const controller = new AbortController();
      el.addEventListener(
        'transitionrun',
        (event) => {
          if (
            !(event instanceof TransitionEvent) ||
            event.propertyName !== 'opacity' ||
            !el.hasAttribute('hidden')
          )
            return;
          controller.abort();
          // Sample the real CSS transitions together, even on a busy host
          // that may skip every painted frame of the short exit.
          for (const animation of el.getAnimations()) {
            if (
              animation instanceof CSSTransition &&
              ['opacity', 'scale'].includes(animation.transitionProperty)
            )
              animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
          }
          const style = getComputedStyle(el);
          if (style.display !== 'none') frames.push([Number(style.opacity), Number(style.scale)]);
        },
        { signal: controller.signal },
      );
      return frames;
    });
  const arrowsExit = await observeExit(owner.locator('.update-arrows'));
  await owner.getByRole('button', { name: 'Check for updates' }).click();
  await owner.getByRole('button', { name: 'Checking for updates…' }).waitFor();
  await owner.getByText('Downloading · 42%').waitFor();
  const bars = owner.locator('.update-bars i');
  const filled = () =>
    bars.evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el, '::before').width)));
  await owner.waitForTimeout(430);
  await owner.locator('.update-arrows').waitFor({ state: 'hidden' });
  const fading = ([opacity, scale]: number[]) => opacity > 0 && opacity < 1 && scale > 0.65 && scale < 1;
  assert.ok((await arrowsExit.jsonValue()).some(fading));
  const widths = await filled();
  assert.deepEqual(widths.slice(0, 2), [3, 3]);
  assert.ok(widths[2] > 0 && widths[2] < 1);
  assert.deepEqual(widths.slice(3), [0, 0]);
  await owner.evaluate(() => sessionStorage.setItem('progress', '78'));
  await owner.getByText('Downloading · 78%').waitFor();
  await owner.waitForTimeout(430);
  assert.ok((await filled())[3] > 2);
  await owner.screenshot({ path: '/tmp/hive-update-progress.png', clip: updateArea });
  await owner.emulateMedia({ reducedMotion: 'reduce' });
  await owner.evaluate(() => sessionStorage.setItem('progress', '100'));
  await owner.getByText(/Send or clear unsent drafts/).waitFor();
  assert.deepEqual(await filled(), [3, 3, 3, 3, 3]);
  assert.equal(
    await owner
      .locator('.update-bars i')
      .first()
      .evaluate((el) => getComputedStyle(el).animationName),
    'none',
  );
  await owner.emulateMedia({ reducedMotion: 'no-preference' });
  await owner.waitForTimeout(1600);
  await owner.screenshot({ path: '/tmp/hive-update-bars.png', clip: updateArea });
  assert.equal(await owner.locator('.updater.installing').count(), 0);
  const ready = owner.getByRole('button', { name: 'Update ready' });
  assert.ok(await ready.isDisabled());
  assert.equal(
    await owner
      .locator('#update-hint')
      .getByText(/cancel/i)
      .count(),
    0,
  );
  await ready.dispatchEvent('click');
  assert.equal(await owner.evaluate(() => sessionStorage.cancelled), undefined);
  assert.ok(await ready.isVisible());
  await owner.setViewportSize({ width: 390, height: 844 });
  await choose.click();
  await owner.locator('.catalog').getByText('Claude Opus 5.5', { exact: true }).waitFor();
  await owner.screenshot({ path: '/tmp/hive-models-phone.png' });
  await owner.getByPlaceholder('Find a model').fill('astra');
  await badge.click();
  await side.waitFor();
  assert.equal(await modelList.isVisible(), false);
  await owner.screenshot({ path: '/tmp/hive-accounts-phone.png' });
  await owner.getByLabel('Back to models').click();
  assert.equal(await owner.getByPlaceholder('Find a model').inputValue(), 'astra');
  await badge.click();
  await owner.getByRole('button', { name: /Work/ }).click();
  await owner
    .locator('.model-trigger .account-badge[data-tip*="work@example.invalid"]')
    .waitFor({ state: 'attached' });
  assert.ok(await owner.evaluate(() => document.body.scrollWidth <= innerWidth));
  await owner.screenshot({ path: '/tmp/hive-permissions-phone.png' });
  assert.ok(await owner.locator('.tools').evaluate((el) => el.getBoundingClientRect().height < 45));
  await owner.getByLabel('Threads', { exact: true }).click();
  await owner.getByLabel('Usage', { exact: true }).click();
  await owner.getByRole('tab', { name: 'Limits' }).click();
  await owner.getByText('52%', { exact: true }).waitFor();
  await owner.screenshot({ path: '/tmp/hive-usage-phone.png', animations: 'disabled' });
  await owner.getByLabel('Close usage').click();
  await owner.getByLabel('Close navigation').click({ position: { x: 370, y: 420 } });
  await owner.getByLabel('Switch to light mode').click();
  await owner.setViewportSize({ width: 1180, height: 750 });
  await choose.click();
  await badge.click();
  await owner.screenshot({ path: '/tmp/hive-accounts-light.png' });
  await owner.keyboard.press('ArrowLeft');
  await side.waitFor({ state: 'hidden' });
  await owner.keyboard.press('Escape');
  await owner.getByRole('button', { name: 'Unbound thread' }).click();
  const activityRows = owner.locator('.timeline .tool-activity');
  const commands = activityRows.first();
  const summary = commands.locator('summary');
  await summary.waitFor();
  assert.equal(await activityRows.count(), 2);
  assert.equal(await summary.locator('span').first().innerText(), 'Ran 2 commands');
  assert.equal(await summary.locator('.tool-model').innerText(), 'Astra 6.3');
  const oldAgent = owner.locator('.timeline .agent-row');
  assert.equal(await oldAgent.locator('.tool-model').innerText(), 'Sol 6.2');
  assert.equal(await activityRows.last().locator('summary .tool-model').count(), 0);
  await oldAgent.click();
  await inspector.locator('summary').click();
  await inspector.getByText('Command: git status').waitFor();
  await inspector.getByRole('button', { name: 'Parent thread' }).click();
  await inspector.waitFor({ state: 'hidden' });
  assert.equal(await owner.locator('.timeline .provider-icon.codex').count(), 3);
  assert.equal(await owner.locator('.timeline .event').count(), 0);
  assert.equal(await owner.locator('.timeline .assistant').count(), 2);
  assert.ok(await commands.locator('.tool-events').isHidden());
  await owner.getByLabel('Switch to dark mode').click();
  await owner.screenshot({ path: '/tmp/hive-tool-activity.png' });
  await summary.press('Enter');
  assert.deepEqual(await commands.locator('.tool-events .tool-model').allInnerTexts(), [
    'Astra 6.3',
    'Astra 6.3',
  ]);
  await commands.getByText(/Automatic approval review approved/).waitFor();
  await commands.getByText('Approved once.').waitFor();
  await commands.getByText('Command exited with 1').waitFor();
  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.screenshot({ path: '/tmp/hive-tool-activity-phone.png' });
  await oldAgent.click();
  await inspector.locator('summary').click();
  await inspector.getByText('Command: git status').waitFor();
  assert.ok(await inspector.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await owner.screenshot({ path: '/tmp/hive-agent-phone.png', animations: 'disabled' });
  await inspector.getByRole('button', { name: 'Parent thread' }).click();
  await inspector.waitFor({ state: 'hidden' });
  assert.ok(await commands.locator('.tool-events').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await summary.click();
  assert.ok(await commands.locator('.tool-events').isHidden());
  await owner.setViewportSize({ width: 1180, height: 750 });
  await owner
    .locator('.composer')
    .getByRole('button', { name: /Select account/ })
    .waitFor();
  assert.equal(await owner.getByText(/Select an account for this thread/).count(), 0);
  await owner.getByLabel('Message', { exact: true }).fill('Draft without a connected account');
  assert.ok(await owner.getByLabel('Send', { exact: true }).isDisabled());
  await choose.click();
  await modelList.waitFor();
  activeAtUpdate = true;
  await owner.clock.setFixedTime(now + 3_725_000);
  await owner.reload();
  const workingTime = owner.locator('nav time');
  assert.equal(await workingTime.textContent(), '1:02:05');
  const available = owner.getByRole('button', { name: 'Update available' });
  await available.hover();
  await dot.waitFor();
  await owner.getByText('0.2.0 → 0.3.0 · Click to update').waitFor();
  await owner.getByText(/save and resume active threads/).waitFor();
  await owner.screenshot({ path: '/tmp/hive-update-offer.png', clip: updateArea, animations: 'disabled' });
  const dotExit = await observeExit(dot);
  await available.click();
  await dot.waitFor({ state: 'hidden' });
  assert.ok((await dotExit.jsonValue()).some(fading));
  // Reload now restores drafts in both the active chat and the new-thread editor.
  // The ready patch must wait until we clear the last one, even in the background.
  await ready.waitFor();
  const recoveredInput = owner.getByLabel('Message', { exact: true });
  await owner.getByRole('button', { name: /Unbound thread/ }).click();
  assert.equal(await recoveredInput.inputValue(), 'Draft without a connected account');
  await recoveredInput.fill('');
  await owner
    .locator('nav .thread-row')
    .filter({ hasText: 'Unbound thread' })
    .locator('.draft-label')
    .waitFor({ state: 'detached' });
  await owner.locator('nav .thread-draft').filter({ hasText: 'unsent' }).click();
  assert.equal(await recoveredInput.inputValue(), 'unsent');
  assert.ok(await ready.isDisabled());
  assert.equal(await owner.evaluate(() => sessionStorage.installed), undefined);
  await recoveredInput.fill('');
  assert.equal(await recoveredInput.inputValue(), '');
  await owner.locator('nav .thread-draft').waitFor({ state: 'hidden' });
  assert.deepEqual(
    await owner
      .locator('nav .thread-row')
      .filter({ has: owner.locator('.draft-label') })
      .allTextContents(),
    [],
  );
  await owner.locator('.updater.installing').waitFor();
  assert.equal(await owner.locator('.update-flight,.updating').count(), 0);
  // Measure from the badge's appearance. Reload and screenshot time can consume
  // more than the 400 ms margin before the two-second success state expires.
  await owner.addInitScript(() => {
    let start: number | undefined;
    const observer = new MutationObserver(() => {
      if (document.querySelector('.updater.success')) {
        start ??= performance.now();
      } else if (start !== undefined) {
        document.documentElement.dataset.successMs = String(performance.now() - start);
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true, attributeFilter: ['class'] });
  });
  await owner.clock.setFixedTime(now + 3_745_000);
  await owner.reload();
  assert.equal(await workingTime.textContent(), '1:02:25');
  await check.waitFor();
  const checkExit = await observeExit(check);
  assert.equal(await owner.locator('.updater.success').count(), 1);
  await owner.screenshot({ path: '/tmp/hive-update-success.png', clip: updateArea, animations: 'disabled' });
  await owner.getByRole('button', { name: 'Check for updates' }).waitFor({ timeout: 2600 });
  const duration = await owner.evaluate(() => Number(document.documentElement.dataset.successMs));
  assert.ok(duration >= 1600 && duration <= 2600, 'Success badge lasted ' + duration + ' ms');
  await check.waitFor({ state: 'hidden' });
  assert.ok((await checkExit.jsonValue()).some(fading));
  await owner.getByRole('button', { name: 'Check for updates' }).hover();
  await owner
    .getByRole('tooltip')
    .filter({ hasText: 'Version 0.3.0 · Codex 0.10.0 (updated) · Claude Code update unverified' })
    .waitFor();
  await owner.emulateMedia({ reducedMotion: 'reduce' });
  await owner.getByRole('button', { name: 'Check for updates' }).click();
  await owner.getByRole('button', { name: 'Hive is up to date' }).waitFor();
  await check.waitFor();
  assert.equal(await check.evaluate((el) => el.getAnimations().length), 0);
  await check.waitFor({ state: 'hidden' });
  await owner.evaluate(() => sessionStorage.setItem('manual', 'yes'));
  await owner.getByRole('button', { name: 'Check for updates' }).click();
  await owner.getByRole('button', { name: 'Download full installer' }).click();
  assert.equal(await owner.evaluate(() => sessionStorage.openedDownload), 'yes');
  // Let the last state refresh finish reading its response before disposing this page.
  await owner.unrouteAll({ behavior: 'wait' });
  await owner.close();
  // The independent desktop window renders the same page throughout replacement.
  const update = await browser.newPage();
  await update.setContent(updatePage(true));
  const logo = update.getByRole('img', { name: 'Updating Hive' });
  await logo.waitFor();
  assert.equal(await update.locator('body').innerText(), '');
  const bee = logo.locator('.bee ellipse').first();
  const start = await bee.boundingBox();
  await update.waitForTimeout(650);
  assert.notDeepEqual(await bee.boundingBox(), start);
  await update.emulateMedia({ reducedMotion: 'reduce' });
  await bee.waitFor({ state: 'hidden' });
  assert.ok(await logo.isVisible());
  await update.close();
  assert.deepEqual(issues, []);
  console.log('Browser checks passed · consent, draft, approval reload, mobile Review');
} finally {
  releaseFable?.();
  for (const context of browser.contexts())
    for (const page of context.pages()) await page.unrouteAll({ behavior: 'wait' });
  await browser.close();
  await app.close();
}

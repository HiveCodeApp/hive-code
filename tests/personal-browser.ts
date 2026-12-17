import { shot as hostShot } from './owner-browser.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Locator } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { dictionarySchema, memorySchema, specialistBookSchema } from '../packages/contracts/src/personal.ts';
import { taskPreferencesSchema } from '../packages/contracts/src/task-preferences.ts';
import { chooseOption } from './dropdown.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-personal-browser-'));
const shots = process.env.HIVE_PERSONAL_SHOTS;
let app: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  if (shots) mkdirSync(shots, { recursive: true });
  app = await serve({ cwd: root, db: join(root, 'project.sqlite'), port: 0, limit: 1, available: ['demo'] });
  const { origin } = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({
    viewport: { width: 1260, height: 900 },
    reducedMotion: 'reduce',
    locale: 'en-US',
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(12500);
  const endpoint = origin + '/api/personal/';
  assert.equal((await fetch(endpoint + 'memory')).status, 401);
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: origin }]);
  const read = async (section: string) => {
    const response = await page.request.get(endpoint + section);
    assert.equal(response.status(), 200, section);
    return response.json();
  };

  // Use the real project settings and invalidation stream. Only account discovery,
  // the reply fixture and command receipts are simulated. No provider runs.
  const account = { id: randomUUID(), provider: 'codex', label: 'Studio', verified: true, connected: true };
  const standard = 'gpt-6.3-astra';
  const suggested = 'gpt-6.2-sol';
  const manual = 'gpt-6-luna';
  const reply = 'The local checks passed.';
  const now = Date.now();
  const thread = {
    id: randomUUID(),
    title: 'Local check',
    permission: 'edits',
    provider: account.provider,
    accountId: account.id,
    model: standard,
    status: 'idle',
    created: now,
    updated: now,
    queue: [],
    children: [],
    messages: [
      { id: randomUUID(), role: 'assistant', text: 'Earlier reply', at: now - 2000 },
      { id: randomUUID(), role: 'user', text: 'What passed?', at: now - 1000 },
      { id: randomUUID(), role: 'assistant', text: reply, at: now },
      { id: randomUUID(), role: 'system', text: 'Local check finished', at: now + 1 },
    ],
  };
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push('Unexpected external request');
    return route.abort();
  });
  await page.route(origin + '/api/state', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      json: {
        ...(await response.json()),
        installed: ['demo', 'codex'],
        checkingAccounts: false,
        accounts: [account],
        threads: [thread],
      },
    });
  });
  await page.route(origin + '/api/accounts', (route) => {
    const { kind } = route.request().postDataJSON();
    if (kind === 'models')
      return route.fulfill({
        json: [
          { id: standard, name: 'Astra 6.3', recommended: true },
          { id: suggested, name: 'Sol 6.2', recommended: false },
          { id: manual, name: 'Luna 6', recommended: false },
        ],
      });
    return route.fulfill({ json: kind === 'effort' ? null : [] });
  });
  const commands: string[] = [];
  await page.route(origin + '/api/command', (route) => {
    commands.push(route.request().postDataJSON().command.kind);
    return route.fulfill({ json: thread.id });
  });

  // The local voice is deliberately not the default. A remote default and a
  // truthy but unproven service must never appear in the list or receive text.
  type Speech = SpeechSynthesis & {
    played: { voice: string; text: string }[];
    cancelled: number;
    installed: boolean;
  };
  await page.addInitScript(`(() => {
    const speaker = Object.assign(new EventTarget(), {
      installed: true, played: [], cancelled: 0, speaking: false,
      getVoices() {
        return [
          { voiceURI: 'online', name: 'Online', lang: 'en-US', default: true, localService: false },
          { voiceURI: 'unknown', name: 'Unknown', lang: 'en-US', localService: 'true' },
          { voiceURI: 'local', name: 'Sage', lang: 'en-US', localService: true },
          ...(this.installed ? [{ voiceURI: 'other', name: 'Willow', lang: 'en-US', localService: true }] : []),
        ];
      },
      speak(utterance) {
        this.played.push({ voice: utterance.voice?.name, text: utterance.text });
        this.speaking = true;
      },
      cancel() { this.cancelled++; this.speaking = false; }
    });
    Object.defineProperty(window, 'speechSynthesis', { value: speaker });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class { constructor(text) { this.text = text; } }
    });
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => new AudioContext().createMediaStreamDestination().stream
    });
    Object.defineProperty(window, 'SpeechRecognition', { value: class {
      static async available(options) { return options.processLocally ? 'available' : 'unavailable'; }
      get processLocally() { return this.local; }
      set processLocally(local) { this.local = local; }
      start() {
        if (!this.local) throw Error('Expected local dictation');
        this.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'high five launch handoff' } }] });
      }
      stop() { this.onend(); }
      abort() {}
    } });
  })()`);
  const played = () => page.evaluate(() => (speechSynthesis as Speech).played);
  const available = (installed: boolean) =>
    page.evaluate((present) => {
      (speechSynthesis as Speech).installed = present;
      speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    }, installed);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const combo = (name: string) => page.getByRole('combobox', { name, exact: true });
  const group = (name: string) => page.getByRole('group', { name, exact: true });
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const search = page.getByRole('searchbox', { name: 'Search settings' });
  const profile = group('Saved specialists');
  const memories = group('Saved memories');
  const dictionary = group('Project dictionary');
  const preferences = group('Task preferences');
  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  const context = combo('Project context for this chat');
  const newMode = combo('New thread mode');
  const shot = async (name: string, area?: Locator) => {
    if (area) assert.ok(await area.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), name);
    if (shots)
      await page.screenshot({ path: join(shots, 'hive-personal-' + name + '.png'), animations: 'disabled' });
  };
  const close = async () => {
    await button('Close settings').click();
    await settings.waitFor({ state: 'detached' });
  };
  const send = async () => {
    const [request] = await Promise.all([
      page.waitForRequest(origin + '/api/command'),
      button('Send').click(),
    ]);
    await page.waitForURL(origin + '/#' + thread.id);
    await page.getByText(reply, { exact: true }).waitFor();
    const command = request.postDataJSON().command;
    assert.equal(command.kind, 'create');
    assert.equal(command.chatMode, 'normal');
    assert.equal(command.provider, account.provider);
    assert.equal(command.accountId, account.id);
    return command;
  };
  await page.goto(origin);
  await context.waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('hive.defaultModel')), null);
  await button('Settings').click();
  await button('Threads').click();
  const defaultMode = combo('Default mode');
  await defaultMode.waitFor();
  await hostShot(page, 'settings-threads');
  await defaultMode.click();
  await hostShot(page, 'settings-modes');
  await page.keyboard.press('Escape');
  await button('General').click();
  await search.fill('saved specialists');
  const name = 'Release steward';
  const instructions = 'Check compatibility before proposing changes.';
  await profile.getByLabel('Specialist name').fill(name);
  await profile.getByLabel('Instructions', { exact: true }).fill(instructions);
  await profile.getByLabel('Skills (optional)').fill('Compare the changelog with public exports.');
  assert.equal(await combo('Tool access').getAttribute('value'), 'ask');
  await button('Save profile').click();
  await profile.getByText('Profile saved', { exact: true }).waitFor();
  const [saved] = specialistBookSchema.parse(await read('specialists')).items;
  assert.equal(saved.instructions, instructions);
  assert.equal(saved.revision, 1);
  await shot('specialist', profile);

  await button('New specialist').click();
  await profile.getByLabel('Specialist name').fill('Launch adviser');
  await profile.getByLabel('Instructions', { exact: true }).fill('Summarize release notes.');
  await chooseOption(combo('Account match'), account.id);
  await chooseOption(combo('Model match'), standard);
  await button('Save profile').click();
  await profile.getByText('Profile saved', { exact: true }).waitFor();
  await chooseOption(combo('Saved specialists'), saved.id);

  const note = 'Run the fixture command before publishing.';
  const privateNote = 'Check the public changelog last.';
  await search.fill('saved memories');
  const content = memories.getByLabel('Memory text');
  await content.fill(note);
  await memories.getByRole('switch', { name: 'Pinned' }).check();
  await button('Save memory').click();
  await memories.getByText('Memory saved', { exact: true }).waitFor();
  await chooseOption(combo('Memory scope'), 'agent');
  await chooseOption(combo('Memory target'), saved.id);
  await content.fill(privateNote);
  await button('Save memory').click();
  await memories.getByText('Memory saved', { exact: true }).waitFor();
  const book = memorySchema.parse(await read('memory'));
  assert.equal(book.items.length, 2);
  assert.equal(book.items.find((item) => item.text === privateNote)?.target, saved.id);
  await shot('memory', memories);

  await search.fill('task preferences');
  await preferences.getByRole('switch').check();
  await chooseOption(combo('Task type'), 'review');
  await chooseOption(combo('Preferred model'), suggested);
  const keywords = preferences.getByLabel('Keywords');
  await keywords.fill('launch handoff');
  // Another tab adds a rule. Keep the draft, require a new click and preserve both rules.
  const otherRule = { kind: 'tests', provider: 'codex', model: standard };
  const concurrent = await page.request.post(endpoint + 'models', {
    headers: { origin },
    data: { version: 0, enabled: false, rules: [otherRule] },
  });
  assert.equal(concurrent.status(), 200);
  await button('Save preferences').click();
  await preferences.getByText(/Preferences changed elsewhere/).waitFor();
  assert.equal(await keywords.inputValue(), 'launch handoff');
  assert.deepEqual(taskPreferencesSchema.parse(await read('models')).rules, [otherRule]);
  await button('Save preferences').click();
  await preferences.getByText('Preferences saved', { exact: true }).waitFor();
  assert.deepEqual(taskPreferencesSchema.parse(await read('models')).rules, [
    otherRule,
    { kind: 'review', provider: 'codex', model: suggested, keywords: ['launch handoff'] },
  ]);
  await shot('models', preferences);

  await search.fill('dictionary');
  const playback = page.getByRole('switch', { name: 'Read replies aloud' });
  assert.equal(await playback.isChecked(), false);
  await playback.check();
  await combo('Playback voice').click();
  const choices = page.getByRole('listbox').getByRole('option');
  assert.deepEqual(await choices.allTextContents(), ['Sage · en-US', 'Willow · en-US']);
  await choices.filter({ hasText: 'Willow' }).click();
  await dictionary.getByLabel('Heard').fill('high five');
  await dictionary.getByLabel('Written').fill('Hive');
  await button('Save spelling').click();
  await dictionary.getByText('Spelling saved', { exact: true }).waitFor();
  assert.deepEqual(dictionarySchema.parse(await read('dictionary')).entries, [
    { heard: 'high five', written: 'Hive' },
  ]);
  await shot('voice', dictionary);
  await close();
  const snapshot = await (await page.request.get(origin + '/api/state')).text();
  for (const text of [instructions, note, privateNote, 'high five', 'launch handoff']) {
    assert.ok(!snapshot.includes(JSON.stringify(text)), 'Content leaked into the polling snapshot');
  }

  // A fresh draft uses only corrected speech. Existing typed text is not rewritten.
  let modelReads = 0;
  await page.route(endpoint + 'models', (route) => {
    if (route.request().method() === 'GET' && ++modelReads === 1) return route.fulfill({ status: 503 });
    return route.continue();
  });
  await Promise.all([
    page.waitForResponse(endpoint + 'models'),
    page.waitForResponse(endpoint + 'dictionary'),
    page.reload(),
  ]);
  await message.fill('Typed high five');
  await button('Dictate').click();
  await button('Stop dictation and add the text').click();
  await button('Use provider default').waitFor();
  assert.ok(modelReads >= 2, 'A transient launch error must not disable suggestions until reload');
  assert.equal(await message.inputValue(), 'Typed high five Hive launch handoff');
  assert.deepEqual(commands, []);
  await page.locator('.model-trigger').filter({ hasText: 'Sol 6.2' }).waitFor();
  await shot('suggestion');
  await chooseOption(newMode, 'edits');
  // On reload keep the actual suggested model, even if automatic selection
  // would otherwise revert to the provider default during catalogue loading.
  await page.reload();
  await page.locator('.model-trigger').filter({ hasText: 'Sol 6.2' }).waitFor();
  assert.equal(await message.inputValue(), 'Typed high five Hive launch handoff');
  await newMode.getByText('Auto-accept edits').waitFor();
  const automatic = await send();
  assert.equal(automatic.permission, 'edits');
  assert.ok(await newMode.isHidden());
  await button('Thread details').click();
  const threadMode = combo('Thread mode');
  await threadMode.getByText('Auto-accept edits').waitFor();
  await threadMode.click();
  await page.getByRole('option', { name: /Full access/ }).waitFor();
  await hostShot(page, 'thread-mode');
  const failure = 'The thread changed. Try again.';
  await page.route(
    origin + '/api/permission',
    async (route) => {
      assert.deepEqual(route.request().postDataJSON(), { mode: 'full', thread: thread.id });
      await route.fulfill({ status: 409, json: failure });
    },
    { times: 1 },
  );
  await page.getByRole('option', { name: /Full access/ }).click();
  await page.locator('.chat-notice [role=alert]').filter({ hasText: failure }).waitFor();
  await threadMode.getByText('Auto-accept edits').waitFor();
  await button('Dismiss').click();
  await button('Close thread details').click();
  assert.equal(automatic.model, suggested);
  assert.equal(automatic.prompt, 'Typed high five Hive launch handoff');
  assert.equal(automatic.profile, undefined);

  const play = button('Read aloud');
  await play.waitFor();
  assert.deepEqual(await played(), []);
  assert.equal(await play.count(), 1);
  assert.equal(await play.evaluate((node) => node.getAnimations({ subtree: true }).length), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const blend = await play.evaluate(async (node) => {
    const icons = [...node.querySelectorAll('svg')].slice(0, 2);
    getComputedStyle(icons[0]).opacity;
    (node as HTMLButtonElement).click();
    await new Promise(requestAnimationFrame);
    const animations = icons.flatMap((icon) => icon.getAnimations());
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 75;
    }
    const opacity = icons.map((icon) => Number(getComputedStyle(icon).opacity));
    for (const animation of animations) animation.finish();
    return opacity;
  });
  assert.ok(
    blend.every((opacity) => opacity > 0 && opacity < 1),
    String(blend),
  );
  await button('Stop reading').waitFor();
  assert.deepEqual(await played(), [{ voice: 'Willow', text: reply }]);
  await shot('speaking');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await available(false);
  await page.locator('.read-aloud').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => (speechSynthesis as Speech).cancelled), 1);
  await available(true);
  await play.waitFor();
  assert.equal((await played()).length, 1);
  await play.click();
  await button('Stop reading').waitFor();
  await button('New thread').click();
  await context.waitFor();
  assert.equal(await page.evaluate(() => (speechSynthesis as Speech).cancelled), 2);

  // A manual choice wins even if the prompt changes and still matches.
  await message.fill('Discuss the launch handoff');
  await button('Use provider default').waitFor();
  await page.locator('.model-trigger').click();
  await page.locator('.pick-model').filter({ hasText: 'Luna 6' }).click();
  await message.fill('Discuss another launch handoff');
  await page.locator('.thread-link').filter({ hasText: 'Local check' }).first().click();
  await page.waitForURL(origin + '/#' + thread.id);
  await button('New thread').click();
  await context.waitFor();
  assert.equal(await message.inputValue(), 'Discuss another launch handoff');
  await page.locator('.model-trigger').filter({ hasText: 'Luna 6' }).waitFor();
  // The specialist's required model lasts only as long as the selection.
  const pickAdviser = async () => {
    await context.click();
    await page.getByRole('option', { name: /Launch adviser/ }).click();
    await page.locator('.model-trigger').filter({ hasText: 'Astra 6.3' }).waitFor();
  };
  await pickAdviser();
  await button('Use project settings').click();
  await page.locator('.model-trigger').filter({ hasText: 'Luna 6' }).waitFor();
  await pickAdviser();
  await context.click();
  await page.getByRole('option', { name: /Release steward/ }).click();
  await page.locator('.model-trigger').filter({ hasText: 'Luna 6' }).waitFor();
  await button('Use project settings').click();
  await button('Use provider default').waitFor({ state: 'hidden' });
  assert.equal((await send()).model, manual);

  await button('New thread').click();
  await context.waitFor();
  assert.ok(await newMode.isEnabled());
  await context.click();
  await page.getByRole('option', { name: /Release steward/ }).click();
  await newMode.getByText('Supervised').waitFor();
  assert.equal(await newMode.isDisabled(), true);
  await message.fill('Review this launch handoff');
  assert.equal(await button('Use provider default').isVisible(), false);
  await shot('selected');
  const chosen = await send();
  assert.equal(chosen.permission, 'ask');
  assert.deepEqual(chosen.profile, { id: saved.id, revision: saved.revision });
  assert.equal(chosen.model, undefined);
  assert.deepEqual(commands, ['create', 'create', 'create']);
  assert.equal((await played()).length, 2);

  // Re-open narrow settings, verify persistence, then forget entries through the owner UI.
  await button('Settings').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await search.fill('saved memories');
  await combo('Saved memory').filter({ hasText: note }).waitFor();
  assert.equal(await content.inputValue(), note);
  assert.equal(await memories.getByRole('switch', { name: 'Pinned' }).isChecked(), true);
  await shot('memory-phone', memories);
  await button('Forget memory').click();
  await memories.getByRole('button', { name: 'Confirm forget' }).click();
  await memories.getByText('Memory forgotten', { exact: true }).waitFor();
  assert.deepEqual(
    memorySchema.parse(await read('memory')).items.map((item) => item.text),
    [privateNote],
  );
  await chooseOption(combo('Memory scope'), 'agent');
  await combo('Saved memory').filter({ hasText: privateNote }).waitFor();
  await search.fill('saved specialists');
  await combo('Saved specialists').filter({ hasText: name }).waitFor();
  assert.equal(await profile.getByLabel('Instructions', { exact: true }).inputValue(), instructions);
  await shot('specialist-phone', profile);
  await button('Forget profile').click();
  await button('Confirm removal').click();
  await profile.getByText('Profile forgotten', { exact: true }).waitFor();
  assert.deepEqual(
    specialistBookSchema.parse(await read('specialists')).items.map((p) => p.name),
    ['Launch adviser'],
  );
  assert.deepEqual(memorySchema.parse(await read('memory')).items, []);
  await search.fill('saved memories');
  await combo('Saved memory').filter({ hasText: 'No saved memories' }).waitFor();
  assert.equal(await content.inputValue(), '');
  assert.ok(await button('Export memories').isDisabled());
  await search.fill('dictionary');
  await combo('Dictionary entries').filter({ hasText: 'high five' }).waitFor();
  await shot('voice-phone', dictionary);
  await button('Delete spelling').click();
  await button('Confirm delete').click();
  await dictionary.getByText('Spelling deleted', { exact: true }).waitFor();
  assert.deepEqual(dictionarySchema.parse(await read('dictionary')).entries, []);
  await playback.uncheck();
  await close();
  await play.waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  console.log(
    'Personal settings passed · saved profiles, memory, model choices, dictation and local playback',
  );
} finally {
  await browser?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

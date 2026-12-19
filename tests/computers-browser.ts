import { coverPage, waitForChat } from '../apps/desktop/src/cover-content.ts';
import { startRequest, type StartRequest } from '../packages/contracts/src/placement.ts';
import {
  moveRequest,
  forgetMoveRequest,
  type MoveRequest,
  type MoveStep,
} from '../packages/contracts/src/moves.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ownerBrowser, openDialog, shot } from './owner-browser.ts';
import {
  computerRequest,
  type Computers,
  type ComputerRequest,
  type ComputerPhase,
} from '../packages/contracts/src/computers.ts';
import type { ProjectThread } from '../packages/contracts/src/projects.ts';
import type { ThreadCopy } from '../packages/contracts/src/library.ts';
import { projectRoute } from '../packages/contracts/src/host-projects.ts';

await ownerBrowser(async (page, origin, unlock) => {
  const id = 'c'.repeat(16),
    host = randomUUID(),
    thread = randomUUID(),
    project = 'a'.repeat(64),
    local = 'b'.repeat(64);
  const fingerprint = 'SHA256:' + 'A'.repeat(43);
  const row: ProjectThread = {
    id: thread,
    project,
    title: 'Review the palette',
    provider: 'demo',
    created: Date.now(),
    status: 'idle',
    settled: false,
    copy: { host, computer: 'Studio', seen: Date.now(), projectName: 'Atlas', repo: 'group/atlas' },
  };
  const member = randomUUID();
  const copy: ThreadCopy = {
    version: 1,
    epoch: 1,
    host,
    project: { id: project, name: 'Atlas' },
    at: Date.now() - 300000,
    family: [
      {
        ...row,
        children: [member],
        queue: [],
        updated: Date.now(),
        messages: [
          { role: 'user', text: 'Check the colour contrast.', id: randomUUID(), at: Date.now() },
          {
            role: 'assistant',
            text: 'The **amber** buttons are easy to read.',
            id: randomUUID(),
            at: Date.now(),
          },
        ],
      },
    ],
  };
  copy.family.push({
    ...copy.family[0],
    id: member,
    parent: thread,
    title: 'Contrast check',
    children: [],
    messages: [{ role: 'assistant', text: 'Checked both themes.', id: randomUUID(), at: Date.now() }],
  });
  const account = randomUUID();
  const starts: StartRequest[] = [];
  const moves: MoveRequest[] = [];
  await page.exposeFunction('recordStart', (r: unknown) => starts.push(startRequest.parse(r)));
  await page.exposeFunction('recordMove', (r: unknown) => {
    const request = (forgetMoveRequest.safeParse(r).success ? forgetMoveRequest : moveRequest).parse(r);
    assert.deepEqual(r, request, 'Trim the note before sending it to the desktop');
    moves.push(request);
  });
  const requests: ComputerRequest[] = [];
  await page.exposeFunction('recordComputer', (request: unknown) =>
    requests.push(computerRequest.parse(request)),
  );
  await page.addInitScript(
    ({ id, host, row, local, fingerprint }) => {
      const params = new URLSearchParams(location.search);
      if (params.has('browser')) return;
      const remote = params.has('project');
      const pc = {
        name: 'This PC',
        id: 'local',
        host: crypto.randomUUID(),
        phase: 'connected' as const,
        working: 0,
        waiting: 0,
        current: !remote,
      };
      const server = {
        name: 'Studio',
        id,
        host,
        phase: 'connected' as ComputerPhase,
        address: 'studio',
        working: 2,
        waiting: 1,
        current: remote,
        detail: '',
      };
      const list: Computers = {
        computers: remote ? [pc, server] : [pc],
        preferred: 'local',
        autoUpdate: true,
      };
      let update: (value: Computers) => void;
      const mock = window as unknown as {
        recordComputer: (r: ComputerRequest) => Promise<void>;
        phase: (phase: ComputerPhase, detail?: string) => void;
        pcCalls: number;
        recordStart(r: StartRequest): Promise<void>;
        recordMove(r: MoveRequest): Promise<void>;
        step(thread: string, step?: MoveStep, detail?: string): void;
        release?: () => void;
      };
      mock.phase = (phase, detail = '') => {
        server.phase = phase;
        server.detail = detail;
        update(structuredClone(list));
      };
      mock.step = (thread, step, detail) => {
        list.moves = step ? [{ thread, step, detail, title: 'Palette', from: id, to: 'local' }] : [];
        update(structuredClone(list));
      };
      mock.pcCalls = 0;
      const projects = [
        { id: local, name: 'Atlas', current: true, repo: 'GROUP/Atlas' },
        { id: 'scratch', name: 'Scratch', current: false },
      ];
      const guard = {
        pcOnly() {
          if (remote) mock.pcCalls++;
        },
      };
      window.hiveDesktop = {
        computer: remote ? id : 'local',
        async projects() {
          guard.pcOnly();
          return { saved: projects, recent: [], scratch: false };
        },
        async projectThreads() {
          guard.pcOnly();
          return { projects, threads: [row] };
        },
        async searchFolders() {
          guard.pcOnly();
          return [];
        },
        async suggestProject() {
          guard.pcOnly();
          return undefined;
        },
        async openProject() {
          guard.pcOnly();
          return undefined;
        },
        cancelSuggestion: guard.pcOnly,
        onOpenProject() {
          return () => {};
        },
        computers: {
          async list() {
            return structuredClone(list);
          },
          async projects() {
            return list.computers.map((c) => ({
              ...c,
              projects:
                c.id === 'local'
                  ? [
                      { id: local, name: 'Atlas', repo: 'GROUP/Atlas', open: true },
                      { id: 'scratch', name: 'Scratch', open: false },
                    ]
                  : [
                      {
                        id: crypto.randomUUID().replaceAll('-', '').repeat(2),
                        name: 'Atlas',
                        repo: 'group/atlas',
                      },
                    ],
            }));
          },
          onChange(f) {
            update = f;
            return () => {};
          },
          async start(r) {
            await mock.recordStart(r);
            if (r.command.kind === 'create' && r.command.prompt === 'Check colours.') {
              await new Promise<void>((resolve) => (mock.release = resolve));
              delete mock.release;
              return { ok: false, key: r.key, reason: 'Studio is busy.' };
            }
            if (r.command.kind === 'create' && r.command.prompt === 'Delayed reply.') {
              await new Promise<void>((resolve) => (mock.release = resolve));
              delete mock.release;
            }
            if (r.command.kind === 'create' && r.command.prompt === 'Lost reply.') throw Error('Lost');
            if (r.command.kind === 'create' && r.command.prompt === 'Wrong receipt.')
              return { ok: true, here: true, key: crypto.randomUUID(), why: 'Available' };
            return r.computer === id && !remote
              ? {
                  ok: true,
                  here: false,
                  key: r.key,
                  computer: id,
                  project: row.project,
                  thread: row.id,
                  why: 'Chosen',
                }
              : { ok: true, here: true, key: r.key, why: 'Available' };
          },
          async move(r) {
            await mock.recordMove(r);
            if (r.kind === 'forget-move') mock.step(r.thread);
            else if (r.from === id && r.thread === row.id && !r.fromCopy)
              return { ok: false, reason: 'Offline', copy: row.copy!.seen, confirmation: 'c'.repeat(64) };
            return { ok: true };
          },
          async act(r) {
            await mock.recordComputer(r);
            if (r.kind === 'open') document.body.dataset.opened = r.id;
            if (r.kind === 'sign-in' && !params.has('setup'))
              return { ok: false, reason: 'Could not open the terminal.' };
            if (r.kind === 'check') return { ok: true, fingerprint };
            if (r.kind === 'add') {
              list.computers.push(server);
              mock.phase('setup', 'Hive is not installed.');
            }
            if (r.kind === 'install') mock.phase('working', 'Installing Hive…');
            if (r.kind === 'prefer') list.preferred = r.id;
            if (r.kind === 'auto-update') list.autoUpdate = r.on;
            if (r.kind === 'rename') server.name = r.name;
            if (r.kind === 'remove') list.computers = [pc];
            update(structuredClone(list));
            return { ok: true };
          },
        },
      };
    },
    { id, host, row, local, fingerprint },
  );
  let shared = true;
  let status = 200;
  const paths: string[] = [];
  await page.route(
    (url) => url.pathname === '/' && url.searchParams.has('project'),
    (r) => r.continue({ url: origin + '/' }),
  );
  await page.route('**/api/**', async (r) => {
    const url = new URL(r.request().url());
    paths.push(url.pathname);
    if (url.pathname === '/api/library/copy/' + host + '/' + thread) return r.fulfill({ status, json: copy });
    if (url.pathname === '/api/host-projects')
      return r.fulfill({
        json: {
          machine: 'vmi-12345',
          folder: '~/Projects',
          projects: [
            {
              id: project,
              name: 'Atlas',
              repo: 'group/atlas',
              current: true,
              open: true,
              working: 2,
              waiting: 1,
            },
          ],
          threads: [],
        },
      });
    const route = projectRoute(url.pathname);
    if (route) url.pathname = route.path;
    if (route && url.pathname === '/api/accounts' && r.request().postDataJSON().kind === 'verify')
      return r.fulfill({ json: false });
    if (route && url.pathname === '/api/state') {
      const response = await r.fetch({ url: url.href });
      const base = await response.json();
      return r.fulfill({
        json: {
          ...base,
          hostProjectId: project,
          threads: [
            ...base.threads,
            {
              id: member,
              parent: thread,
              title: 'Contrast check',
              provider: 'demo',
              status: 'idle',
              created: 1,
              updated: 1,
              children: [],
              queue: [],
              messages: [],
              settled: false,
            },
          ],
          accounts: [
            { id: account, provider: 'codex', label: 'Demo account', connected: false, verified: false },
          ],
        },
      });
    }
    if (url.pathname === '/api/library/share') {
      if (r.request().method() === 'POST') shared = r.request().postDataJSON().shared;
      return r.fulfill({ json: { shared } });
    }
    return r.continue({ url: url.href });
  });
  // The desktop owns the crossfade. A second page fade would flash behind it.
  const switched = async (computer: string) => {
    await page.waitForFunction((id) => document.body.dataset.opened === id, computer);
    await page.evaluate(() => delete document.body.dataset.opened);
    assert.equal(await page.locator('.app,.account-screen').evaluate((el) => el.getAnimations().length), 0);
  };
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const phase = (p: ComputerPhase, detail = '') =>
    page.evaluate(
      ([p, d]) => (window as unknown as { phase: (p: string, d: string) => void }).phase(p, d),
      [p, detail],
    );
  const settle = async () => {
    await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  };
  await page.goto(origin);
  await unlock();
  const trigger = button('Switch computer · This PC');
  const runs = page.getByRole('combobox', { name: 'Runs on' });
  assert.equal(await runs.count(), 0);
  // The account screen also has a computer switcher during the initial handoff.
  await page.locator('.app').waitFor();
  await settle();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await button('Manage computers').waitFor();
  await page.keyboard.press('Escape');
  await button('Manage computers').waitFor({ state: 'hidden' });
  assert.ok(await trigger.evaluate((el) => document.activeElement === el));
  await trigger.click();
  await openDialog(page, button('Manage computers'), 'computers-midway');
  await settle();
  const address = page.getByLabel('SSH destination');
  await address.fill('studio');
  await address.press('Enter');
  await page.getByText(fingerprint).waitFor();
  await button('Add server').click();
  assert.deepEqual(requests, [{ kind: 'check', address: 'studio' }]);
  await page.getByLabel('The fingerprints match').check();
  await page.getByLabel('Computer name').fill('Studio');
  await settle();
  await shot(page, 'computers-confirm');
  await button('Add server').click();
  await button('Install Hive').waitFor();
  assert.deepEqual(requests.at(-1), { kind: 'add', name: 'Studio', address: 'studio', fingerprint });
  // On by default. The owner can keep servers on their version.
  const follow = (checked: boolean) =>
    page.getByRole('switch', { name: 'Update servers with this app', checked });
  await follow(true).click();
  await follow(false).waitFor();
  assert.deepEqual(requests.at(-1), { kind: 'auto-update', on: false });
  await follow(false).click();
  await follow(true).waitFor();
  await settle();
  await button('Install Hive').click();
  await page.getByText('Installing Hive…').waitFor();
  await phase('setup', 'Installation failed. Check disk space.');
  await page.getByText(/Installation failed/).waitFor();
  await phase('update');
  await button('Update Hive').waitFor();
  await phase('outdated');
  await page.getByText('App update needed').waitFor();
  await phase('connected');
  await page.locator('.computer-entry').filter({ hasText: 'Studio' }).getByText('Connected').waitFor();
  await settle();
  await button('Make preferred').click();
  await page.locator('.computer-entry').filter({ hasText: 'Studio' }).getByText('Preferred').waitFor();
  await settle();
  const keepHere = page.getByLabel('Keep on this PC');
  const saveSharing = () =>
    page.waitForResponse(
      (r) => r.url().endsWith('/library/share') && r.request().method() === 'POST' && r.ok(),
    );
  await keepHere.and(page.locator(':enabled')).waitFor();
  await keepHere.scrollIntoViewIfNeeded();
  await settle();
  await Promise.all([saveSharing(), keepHere.click()]);
  await keepHere.and(page.locator(':enabled:checked')).waitFor();
  assert.equal(shared, false);
  await button('Remove').click();
  await page.getByText(/Nothing on the server is deleted/).waitFor();
  // The row grows into the confirmation. A click mid-transition can miss the moving button.
  await settle();
  await button('Cancel').click();
  await button('Cancel').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  await trigger.click();
  await page.getByText('2 working · 1 waiting').waitFor();
  await settle();
  await shot(page, 'computers-switch');
  await page.keyboard.press('Escape');
  await button('Manage computers').waitFor({ state: 'hidden' });
  const draft = page.getByLabel('Message', { exact: true });
  await runs.waitFor();
  await settle();
  await shot(page, 'new-thread');
  // The date must fit alongside the mode even with a computer picker and a narrow chat.
  await button('Schedule').click();
  await button('Tomorrow').click();
  await button('Set schedule').click();
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const fits = await page.locator('.new-thread-options').evaluate(async (row) => {
      await Promise.allSettled(row.getAnimations().map((animation) => animation.finished));
      const bounds = row.getBoundingClientRect();
      const schedule = row.querySelector('.schedule-choice.lit')!;
      const date = schedule.getBoundingClientRect();
      const mode = row.querySelector('.permission')!.getBoundingClientRect();
      return (
        !!schedule.textContent?.trim() &&
        date.left >= mode.right &&
        date.right <= bounds.right &&
        date.bottom <= bounds.bottom &&
        schedule.scrollWidth <= schedule.clientWidth
      );
    });
    assert.ok(fits, 'Scheduled time fits at ' + width);
  }
  await button('Schedule').click();
  await button('Remove schedule').click();
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1100, height: 800 });
  await settle();
  await phase('offline', 'Check the connection.');
  await runs.click();
  await page.getByText(/Hive picks your preferred/).waitFor();
  assert.equal(
    await page.getByRole('option', { name: /Studio.*Check the connection/ }).getAttribute('aria-disabled'),
    'true',
  );
  await settle();
  await shot(page, 'moves-picker');
  await page.keyboard.press('Escape');
  await phase('connected');
  await runs.click();
  await page.getByRole('option', { name: /Studio.*Connected/ }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('hive.runsOn')), id);
  await draft.fill('Check colours.');
  await draft.press('Enter');
  await button('Starting chat').waitFor();
  await page.waitForFunction('!!window.release');
  await draft.press('Enter');
  assert.equal(starts.length, 1);
  assert.deepEqual(starts[0].project, { id: local, name: 'Atlas', repo: 'GROUP/Atlas' });
  assert.equal(starts[0].computer, id);
  assert.equal(starts[0].source, 'local');
  assert.deepEqual(starts[0].destinations, [{ computer: id, host }]);
  assert.deepEqual(starts[0].accounts, []);
  await shot(page, 'moves-starting');
  await page.evaluate('window.release()');
  await page.getByText('Studio is busy.').waitFor();
  assert.equal(await draft.inputValue(), 'Check colours.');
  const before = requests.length;
  await draft.fill('Delayed reply.');
  await draft.press('Enter');
  await page.waitForFunction('!!window.release');
  await draft.fill('A newer draft.');
  await page.evaluate('window.release()');
  await page.getByText(/Chat started on Studio/).waitFor();
  assert.equal(requests.length, before);
  assert.equal(await draft.inputValue(), 'A newer draft.');
  for (const prompt of ['Lost reply.', 'Wrong receipt.']) {
    const count: number = starts.length;
    await draft.fill(prompt);
    await draft.press('Enter');
    await button('Review complete').waitFor();
    assert.ok(await button('Send').isDisabled());
    await draft.press('Enter');
    assert.equal(starts.length, count + 1);
    assert.equal(await draft.inputValue(), prompt);
    assert.equal(requests.length, before);
    assert.ok(!paths.some((path) => path.endsWith('/command')));
    await button('Review complete').click();
    await button('Review complete').waitFor({ state: 'hidden' });
  }
  await draft.fill('Review contrast.');
  await draft.press('Enter');
  await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
  await switched(id);
  assert.deepEqual(requests.at(-1), { kind: 'open', id, project, thread });
  assert.equal(starts.length, 5);
  assert.equal(new Set(starts.map((s) => s.key)).size, starts.length);
  assert.equal(await page.locator('.timeline article').count(), 0);
  await draft.fill('Read this note.');
  await page
    .locator('.composer input[type=file]')
    .setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('Palette') });
  await button('Send').click();
  await page.getByText(/Attachments stay/).waitFor();
  await page.locator('.attachment-chip').waitFor();
  assert.equal(starts.length, 5);
  await runs.click();
  await page.getByRole('option', { name: /^Auto/ }).click();
  const collapse = page.waitForFunction(() => {
    const row = document.querySelector('.new-thread-options')!;
    const opacity = Number(getComputedStyle(row).opacity);
    return (
      row.hasAttribute('hidden') &&
      row.clientHeight > 0 &&
      row.clientHeight < 40 &&
      opacity > 0 &&
      opacity < 1
    );
  });
  await button('Send').click();
  await collapse;
  await page.locator('.timeline article.assistant').first().waitFor();
  assert.equal(starts.length, 5);
  assert.equal(await runs.count(), 0);
  const remote = page.locator('[data-thread-id="' + thread + '"]');
  await remote.getByText('Studio').waitFor();
  await remote.getByRole('button').click();
  await switched(id);
  assert.deepEqual(requests.at(-1), { kind: 'open', id, project, thread });
  await phase('offline');
  await trigger.click();
  await page.locator('.computer-list').getByText('Offline', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await remote.getByRole('button').click();
  await page.getByText(/amber/).waitFor();
  assert.equal(await page.getByLabel('Message', { exact: true }).count(), 0);
  await page.getByText(/Read-only copy · Studio · Saved 5 minutes ago/).waitFor();
  await settle();
  await shot(page, 'computers-copy');
  const handoff = page.getByRole('dialog', { name: 'Move to This PC' });
  const note = handoff.getByRole('textbox', { name: /Note for the agent on This PC/ });
  const start = handoff.getByRole('checkbox', { name: 'Start working right away' });
  const move = handoff.getByRole('button', { name: 'Move', exact: true });
  await openDialog(page, button('Continue here'), 'moves-handoff-midway');
  assert.ok(await note.evaluate((el) => document.activeElement === el));
  assert.equal(await note.getAttribute('maxlength'), '4000');
  assert.ok(await start.isChecked());
  await note.fill('Discard this note.');
  await page.keyboard.press('Escape');
  await handoff.waitFor({ state: 'detached' });
  assert.equal(moves.length, 0);
  await button('Continue here').evaluate((el: HTMLButtonElement) => {
    el.click();
    el.click();
  });
  assert.equal(await note.inputValue(), '');
  const copyHandoff = { note: 'Check the amber buttons first.', start: false };
  await note.fill('  ' + copyHandoff.note + '  ');
  await start.uncheck();
  await handoff.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished));
  });
  await shot(page, 'moves-handoff');
  // The same opacity transition runs in reverse while the dialog is inert.
  await openDialog(page, move, 'moves-handoff-exit');
  const dialog = page.getByRole('dialog', { name: 'Continue from a copy?' });
  await dialog.getByText(/separate chat/).waitFor();
  await shot(page, 'moves-confirm');
  await dialog.getByRole('button', { name: 'Continue here' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.deepEqual(moves, [
    { kind: 'move', thread, from: id, to: 'local', handoff: copyHandoff },
    { kind: 'move', thread, from: id, to: 'local', handoff: copyHandoff, fromCopy: 'c'.repeat(64) },
  ]);
  await phase('connected');
  await button('Open on Studio').click();
  await settle();
  assert.deepEqual(requests.at(-1), { kind: 'open', id, project, thread });
  await phase('offline');
  await page.getByLabel('Team member').click();
  await page.getByText('Contrast check', { exact: true }).click();
  await page.getByText('Checked both themes.').waitFor();
  await button('Close copy').click();
  await button('Close copy').waitFor({ state: 'detached' });
  status = 404;
  await remote.getByRole('button').click();
  await page.getByText(/no longer available/).waitFor();
  status = 500;
  await button('Retry').click();
  await page.getByText(/Could not load this copy/).waitFor();
  status = 200;
  await button('Retry').click();
  await page.getByText(/amber/).waitFor();
  await button('Switch to light mode').click();
  await settle();
  await phase('connected');
  await button('Open on Studio').waitFor();
  await settle();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 800 });
  await shot(page, 'computers-copy-narrow');
  await shot(page, 'moves-copy-narrow');
  await button('Threads').click();
  await trigger.click();
  await button('Manage computers').click();
  await address.waitFor();
  assert.ok(await page.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot(page, 'computers-narrow');
  await page.goto(origin + '/?project=' + project);
  await button('Open project').click();
  await page.getByLabel('Folder path, repository or project name').waitFor();
  // The desktop's name for the computer, and This PC's projects beside its own.
  await page.locator('.host-name').getByText('Studio').waitFor();
  await page.getByText('Current · 2 working · 1 waiting · Also on This PC').waitFor();
  await page.getByText('Running · Also on Studio').waitFor();
  await button('GROUP/Atlas on This PC').click();
  assert.deepEqual(
    { ...requests.at(-1), thread: undefined },
    { kind: 'open', id: 'local', project: local, thread: undefined },
  );
  // Every computer has its own scratch. Only this one's is listed.
  assert.equal(await button('Scratch on This PC').count(), 0);
  await page.keyboard.press('Escape');
  const message = page.getByLabel('Message', { exact: true });
  await runs.waitFor();
  assert.ok(
    await runs.evaluate(
      (el) =>
        el.getBoundingClientRect().top >= document.querySelector('.composer')!.getBoundingClientRect().bottom,
    ),
  );
  await shot(page, 'moves-narrow');
  await message.fill('Review the colour palette.');
  await message.press('Enter');
  await page.locator('.timeline article.assistant').first().waitFor();
  assert.equal(starts.at(-1)?.computer, 'auto');
  assert.equal(starts.at(-1)?.project.id, project);
  const lead = page.locator('.thread-row:has(.chosen)');
  const active = (await lead.getAttribute('data-thread-id'))!;
  const step = (step?: MoveStep, detail?: string) =>
    page.evaluate(
      ([id, s, d]) =>
        (window as unknown as { step: (id: string, s?: string, d?: string) => void }).step(id!, s, d),
      [active, step, detail],
    );
  const moveRequestToPC = { kind: 'move', thread: active, from: id, to: 'local' };
  const destination = async (text: string) => {
    const before = moves.length;
    await page.getByRole('menuitem', { name: 'Continue on…' }).click();
    await page.getByRole('menuitem', { name: 'This PC' }).click();
    await page.getByRole('menu').first().waitFor({ state: 'hidden' });
    await note.waitFor();
    assert.equal(moves.length, before);
    assert.equal(await handoff.evaluate((el) => el.getAnimations().length), 0);
    assert.ok(await start.isChecked());
    await note.fill(text);
    if (!text.trim()) await shot(page, 'moves-handoff-narrow');
    await move.click();
    await handoff.waitFor({ state: 'detached' });
    assert.deepEqual(moves.slice(before), [
      { ...moveRequestToPC, handoff: { ...(text.trim() && { note: text.trim() }), start: true } },
    ]);
  };
  await button('Thread actions').click();
  await destination('   ');
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.locator('[data-thread-id="' + member + '"]').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Thread actions' }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: 'Continue on…' }).count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  await lead.click({ button: 'right' });
  const instructions = 'Check both themes.';
  await destination(instructions);
  await message.fill('Keep this draft.');
  for (const [value, label] of [
    ['stopping', 'Stopping safely'],
    ['copying', 'Copying the chat and files'],
    ['starting', 'Starting on This PC'],
    ['waiting', 'Waiting for This PC'],
  ] as const) {
    await step(value, value === 'waiting' ? 'Reconnect to finish.' : undefined);
    await lead.getByText(label).waitFor();
    await page.locator('.chat-alerts').getByText(label).waitFor();
    assert.ok(await button('Send').isDisabled());
  }
  await message.press('Enter');
  assert.equal(await message.inputValue(), 'Keep this draft.');
  await page.getByText('Reconnect to finish.').waitFor();
  await shot(page, 'moves-waiting');
  await step('failed', 'No space left.');
  await page.getByText(/No space left/).waitFor();
  assert.ok(await button('Send').isEnabled());
  await shot(page, 'moves-failed');
  await button('Try again').click();
  await page.getByText(/Send or clear unsent work/).waitFor();
  assert.equal(moves.length, 4);
  assert.equal(await message.inputValue(), 'Keep this draft.');
  await message.fill('');
  await button('Try again').click();
  assert.deepEqual(moves.at(-1), { ...moveRequestToPC, handoff: { note: instructions, start: true } });
  await button('Dismiss').click();
  await lead.getByText("Couldn't move").waitFor({ state: 'hidden' });
  assert.deepEqual(moves.at(-1), { kind: 'forget-move', thread: active });
  assert.equal(moves.length, 6);
  await message.fill('');
  await page.setViewportSize({ width: 390, height: 800 });
  await phase('reconnecting');
  await button('Go to This PC').waitFor();
  assert.ok(await page.locator('.timeline article.assistant').first().isVisible());
  await shot(page, 'computers-loss');
  await button('Go to This PC').click();
  assert.equal(await page.locator('.app').evaluate((el) => el.getAnimations().length), 0);
  await page.setViewportSize({ width: 1100, height: 800 });
  await button('Settings').click();
  await button('Computers').click();
  await Promise.all([saveSharing(), page.getByLabel('Keep on this computer').click()]);
  await page.getByLabel('Keep on this computer').and(page.locator(':enabled:not(:checked)')).waitFor();
  assert.equal(shared, true);
  assert.ok(paths.includes('/api/p/' + project + '/library/share'));
  assert.equal(await page.evaluate('window.pcCalls'), 0);
  assert.deepEqual(requests.at(-1), { kind: 'open', id: 'local' });
  await phase('connected');
  await button('Providers').click();
  await page.getByText('Demo account').click();
  await button('Sign in').click();
  await page.getByText('Could not open the terminal.').waitFor();
  assert.deepEqual(requests.at(-1), { kind: 'sign-in', id, account });
  await shot(page, 'moves-account');

  // First run on each computer, with no saved demo choice or signed-in account.
  const setupShot = async (name: string) => {
    await settle();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot(page, 'account-computers-' + name);
  };
  await page.evaluate(() => localStorage.removeItem('hive.account'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin);
  await trigger.waitFor();
  await page.getByText('Connect your first account').waitFor();
  await setupShot('local-light');
  const add = button('Add a server');
  const computers = page.getByRole('dialog', { name: 'Computers' });
  await openDialog(page, add, 'account-computers-opening');
  await page.keyboard.press('Escape');
  await computers.waitFor({ state: 'detached' });
  await add.click();
  await address.fill('studio');
  await button('Check').click();
  await page.getByText(fingerprint).waitFor();
  await setupShot('confirm');
  await page.getByLabel('The fingerprints match').check();
  await page.getByLabel('Computer name').fill('Studio');
  await button('Add server').click();
  await button('Install Hive').waitFor();
  assert.deepEqual(requests.at(-1), { kind: 'add', name: 'Studio', address: 'studio', fingerprint });
  await setupShot('install');
  await button('Install Hive').click();
  await computers.getByText('Installing Hive…').waitFor();
  assert.deepEqual(requests.at(-1), { kind: 'install', id });
  await setupShot('installing');
  await phase('connected');
  await button('Open Studio').waitFor();
  await settle();
  await button('Open Studio').click();
  await computers.waitFor({ state: 'detached' });
  await switched(id);
  assert.deepEqual(requests.at(-1), { kind: 'open', id });
  assert.equal(await page.evaluate(() => localStorage.getItem('hive.account')), null);

  const serverSetup = origin + '/?project=' + project + '&setup';
  await page.goto(serverSetup);
  const studio = button('Switch computer · Studio');
  await studio.getByText('Connected').waitFor();
  await page.getByText('Accounts on').waitFor();
  await button('Switch to dark mode').click();
  await page.mouse.move(0, 0);
  await setupShot('server-dark');
  await studio.click();
  const home = page.locator('.computer-list').getByRole('button', { name: /This PC/ });
  await home.waitFor();
  await page.keyboard.press('Escape');
  await home.waitFor({ state: 'detached' });
  await studio.click();
  await home.waitFor();
  await setupShot('switch');
  await home.click();
  await switched('local');
  assert.deepEqual(requests.at(-1), { kind: 'open', id: 'local' });

  // Finish measuring the desktop switch before changing both the emulated
  // viewport and motion preference for the separate phone-sized check.
  await home.waitFor({ state: 'detached' });
  await settle();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto(serverSetup);
  await page.getByText('Demo account').click();
  await button('Sign in').click();
  await page.getByText(/Follow the terminal/).waitFor();
  assert.deepEqual(requests.at(-1), { kind: 'sign-in', id, account });
  await setupShot('sign-in');
  await phase('reconnecting');
  await studio.getByText('Reconnecting…').waitFor();
  await page.getByText(/Reconnecting to Studio/).waitFor();
  await phase('connected');
  await button('Go to This PC').waitFor({ state: 'detached' });
  await phase('offline');
  await studio.getByText('Offline').waitFor();
  await button('Go to This PC').waitFor();
  assert.ok(await button('Sign in').isDisabled());
  assert.ok(
    await page
      .locator('.chat-notice')
      .evaluate(
        (notice) =>
          notice.getBoundingClientRect().top >=
            document.querySelector('.setup-bar')!.getBoundingClientRect().bottom &&
          notice.getBoundingClientRect().bottom <=
            document.querySelector('.previous')!.getBoundingClientRect().top,
      ),
  );
  await setupShot('lost');
  await button('Go to This PC').click();
  assert.deepEqual(requests.at(-1), { kind: 'open', id: 'local' });
  assert.equal(await page.locator('.account-screen').evaluate((el) => el.getAnimations().length), 0);
  assert.equal(await page.evaluate('window.pcCalls'), 0);
  await page.goto(origin);
  await trigger.waitFor();
  assert.ok(
    await trigger
      .locator('strong, small')
      .evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth)),
  );
  await setupShot('local-narrow');
  await add.click();
  await address.waitFor();
  assert.equal(await computers.evaluate((el) => el.getAnimations().length), 0);
  await setupShot('add-narrow');
  await page.goto(origin + '/?browser');
  await button('Try the local demo').waitFor();
  assert.equal(await page.locator('.account-computers').count(), 0);

  // Exercise the desktop's isolated cover over a simulated workspace.
  const jpeg = (await page.screenshot({ type: 'jpeg' })).toString('base64');
  const cover = await page.context().browser()!.newPage();
  await cover.goto('data:text/html;charset=utf-8,' + encodeURIComponent(coverPage));
  await cover.evaluate(`window.showStill('${jpeg}')`);
  assert.ok(await cover.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth > 0));
  await cover.emulateMedia({ reducedMotion: 'no-preference' });
  const midway = await cover.evaluate(async () => {
    const faded = (window as unknown as { fade(): Promise<void> }).fade();
    const [animation] = document.body.getAnimations();
    animation.pause();
    const duration = Number(animation.effect!.getTiming().duration);
    animation.currentTime = duration / 2;
    const opacity = Number(getComputedStyle(document.body).opacity);
    animation.play();
    await faded;
    return { duration, opacity, end: getComputedStyle(document.body).opacity };
  });
  assert.ok(midway.duration <= 100 && midway.opacity > 0 && midway.opacity < 1);
  assert.equal(midway.end, '0');
  await cover.reload();
  await cover.emulateMedia({ reducedMotion: 'reduce' });
  await cover.evaluate('window.fade()');
  assert.equal(await cover.evaluate(() => document.getAnimations().length), 0);
  await cover.close();

  const targetPage = await page.context().browser()!.newPage();
  await targetPage.setContent('<div id="root"><main class="hive-loading"></main></div>');
  await targetPage.evaluate(`void ${waitForChat(3000)}.then(() => document.body.dataset.ready = 'yes')`);
  await targetPage.locator('#root').evaluate((root) => {
    root.innerHTML = '<main class="conversation" aria-busy="true"></main>';
  });
  await targetPage.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  assert.equal(await targetPage.getAttribute('body', 'data-ready'), null);
  await targetPage.locator('main').evaluate((el) => el.setAttribute('aria-busy', 'false'));
  await targetPage.locator('body[data-ready]').waitFor({ state: 'attached', timeout: 1000 });
  await targetPage.close();
});

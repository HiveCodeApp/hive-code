import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ownerBrowser, shot } from './owner-browser.ts';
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
  const requests: ComputerRequest[] = [];
  await page.exposeFunction('recordComputer', (request: unknown) =>
    requests.push(computerRequest.parse(request)),
  );
  await page.addInitScript(
    ({ id, host, row, local, fingerprint }) => {
      const remote = location.search.includes('project=');
      const pc = {
        name: 'This PC',
        id: 'local',
        host: 'pc',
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
      const list: Computers = { computers: remote ? [pc, server] : [pc], preferred: 'local' };
      let update: (value: Computers) => void;
      const mock = window as unknown as {
        recordComputer: (r: ComputerRequest) => Promise<void>;
        phase: (phase: ComputerPhase, detail?: string) => void;
        pcCalls: number;
      };
      mock.phase = (phase, detail = '') => {
        server.phase = phase;
        server.detail = detail;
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
          onChange(f) {
            update = f;
            return () => {};
          },
          async act(r) {
            await mock.recordComputer(r);
            if (r.kind === 'check') return { ok: true, fingerprint };
            if (r.kind === 'add') {
              list.computers.push(server);
              mock.phase('setup', 'Hive is not installed.');
            }
            if (r.kind === 'install') mock.phase('working', 'Installing Hive…');
            if (r.kind === 'prefer') list.preferred = r.id;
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
          machine: 'Studio',
          folder: '~/Projects',
          projects: [{ id: project, name: 'Atlas', current: true, open: true, working: 2, waiting: 1 }],
          threads: [],
        },
      });
    const route = projectRoute(url.pathname);
    if (route) url.pathname = route.path;
    if (url.pathname === '/api/library/share') {
      if (r.request().method() === 'POST') shared = r.request().postDataJSON().shared;
      return r.fulfill({ json: { shared } });
    }
    return r.continue({ url: url.href });
  });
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
  await trigger.focus();
  await page.keyboard.press('Enter');
  await button('Manage computers').waitFor();
  await page.keyboard.press('Escape');
  await button('Manage computers').waitFor({ state: 'hidden' });
  assert.ok(await trigger.evaluate((el) => document.activeElement === el));
  await trigger.click();
  await button('Manage computers').click();
  await shot(page, 'computers-midway', true);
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
  await button('Install Hive').click();
  await page.getByText('Installing Hive…').waitFor();
  await phase('setup', 'Installation failed. Check disk space.');
  await page.getByText(/Installation failed/).waitFor();
  await phase('update');
  await button('Update Hive').waitFor();
  await phase('outdated');
  await page.getByText('App update needed').waitFor();
  await phase('connected');
  await button('Make preferred').click();
  await page.locator('.computer-entry').filter({ hasText: 'Studio' }).getByText('Preferred').waitFor();
  await page.getByLabel('Keep on this PC').click();
  await page.getByLabel('Keep on this PC').and(page.locator(':checked')).waitFor();
  assert.equal(shared, false);
  await button('Remove').click();
  await page.getByText(/Nothing on the server is deleted/).waitFor();
  await button('Cancel').click();
  await page.keyboard.press('Escape');
  await trigger.click();
  await page.getByText('2 working · 1 waiting').waitFor();
  await settle();
  await shot(page, 'computers-switch');
  await page.keyboard.press('Escape');
  const remote = page.locator('[data-thread-id="' + thread + '"]');
  await remote.getByText('Studio').waitFor();
  await remote.getByRole('button').click();
  await page.waitForFunction(() => document.querySelector('.app')!.getAnimations().length > 0);
  assert.deepEqual(requests.at(-1), { kind: 'open', id, project, thread });
  await phase('offline');
  await trigger.click();
  await page.getByText('Offline', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await remote.getByRole('button').click();
  await page.getByText(/amber/).waitFor();
  assert.equal(await page.getByLabel('Message', { exact: true }).count(), 0);
  await page.getByText(/Read-only copy · Studio · Saved 5 minutes ago/).waitFor();
  await settle();
  await shot(page, 'computers-copy');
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
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 375, height: 800 });
  await shot(page, 'computers-copy-narrow');
  await button('Threads').click();
  await trigger.click();
  await button('Manage computers').click();
  await address.waitFor();
  assert.ok(await page.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot(page, 'computers-narrow');
  await page.goto(origin + '/?project=' + project);
  await button('Open project').click();
  await page.getByLabel('Folder path, repository or project name').waitFor();
  await page.keyboard.press('Escape');
  const message = page.getByLabel('Message', { exact: true });
  await message.fill('Review the colour palette.');
  await message.press('Enter');
  await page.locator('.timeline article.assistant').first().waitFor();
  await phase('reconnecting');
  await button('Go to This PC').waitFor();
  assert.ok(await page.locator('.timeline article.assistant').first().isVisible());
  await shot(page, 'computers-loss');
  await button('Go to This PC').click();
  assert.equal(await page.locator('.app').evaluate((el) => el.getAnimations().length), 0);
  await page.setViewportSize({ width: 1100, height: 800 });
  await button('Settings').click();
  await button('Computers').click();
  await page.getByLabel('Keep on this computer').click();
  await page.getByLabel('Keep on this computer').and(page.locator(':enabled:not(:checked)')).waitFor();
  assert.equal(shared, true);
  assert.ok(paths.includes('/api/p/' + project + '/library/share'));
  assert.equal(await page.evaluate('window.pcCalls'), 0);
  assert.deepEqual(requests.at(-1), { kind: 'open', id: 'local' });
});

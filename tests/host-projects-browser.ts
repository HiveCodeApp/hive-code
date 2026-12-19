import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDialog, ownerBrowser, shot } from './owner-browser.ts';
import {
  hostProjectRequest,
  projectRoute,
  type HostProjectRequest,
} from '../packages/contracts/src/host-projects.ts';
await ownerBrowser(async (page, origin, unlock) => {
  const atlas = 'a'.repeat(64),
    studio = 'b'.repeat(64);
  const thread = randomUUID();
  const compact = [
    { id: randomUUID(), title: 'Choose colours', settled: true },
    { id: randomUUID(), title: 'Check spacing', snoozedUntil: Date.now() + 60_000 },
  ];
  const requests: HostProjectRequest[] = [];
  const paths: string[] = [];
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  let supported = true;
  let open = true;
  let waiting = 2;
  let finish!: () => void;
  const clone = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(
    (url) => url.pathname === '/' && url.searchParams.has('project'),
    (route) => route.continue({ url: origin + '/' }),
  );
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    paths.push(url.pathname);
    if (url.pathname === '/api/host-projects') {
      if (!supported) return route.fulfill({ status: 404 });
      if (route.request().method() === 'POST') {
        const action = hostProjectRequest.parse(route.request().postDataJSON());
        requests.push(action);
        if (action.kind === 'close') {
          if (!action.force) return route.fulfill({ status: 409 });
          open = false;
        } else if (action.kind === 'clone') await clone;
        else open = true;
        return route.fulfill({ json: { id: studio } });
      }
      const current = url.searchParams.get('project') || atlas;
      return route.fulfill({
        json: {
          machine: 'vmi-12345',
          label: 'Workbench',
          elsewhere: [
            {
              host: randomUUID(),
              name: 'Tower',
              seen: Date.now() - 2 * 3600000,
              projects: [
                { id: 'c'.repeat(64), name: 'atlas', repo: 'Team/Atlas' },
                { id: 'd'.repeat(64), name: 'web', repo: 'team/web' },
                { id: 'e'.repeat(64), name: 'notes' },
              ],
            },
          ],
          folder: '~/Projects',
          projects: [
            {
              name: 'Atlas',
              repo: 'team/atlas',
              id: atlas,
              open: true,
              current: current === atlas,
              working: 0,
              waiting: 0,
            },
            { name: 'Studio', id: studio, open, current: current === studio, working: 1, waiting },
            { name: 'Scratch', id: 'scratch', current: false, open: false, working: 0, waiting: 0 },
          ],
          threads:
            current === atlas
              ? [
                  {
                    project: studio,
                    id: thread,
                    title: 'Review the palette',
                    status: 'approval',
                    provider: 'demo',
                    created: Date.now(),
                  },
                  ...compact.map((row) => ({
                    ...row,
                    project: studio,
                    status: 'idle',
                    provider: 'demo',
                    created: Date.now(),
                    waiting: true,
                  })),
                ]
              : [],
        },
      });
    }
    const project = projectRoute(url.pathname);
    if (project) {
      if (project.project === 'scratch') return route.fulfill({ status: 404, json: 'Closed' });
      url.pathname = project.path;
      return route.continue({ url: url.href });
    }
    return route.continue();
  });
  await page.goto(origin + '/?project=' + atlas);
  await unlock();
  assert.equal(await page.getByRole('button', { name: /Snoozed/ }).count(), 0);
  for (const { id } of compact)
    await page.locator(`[data-thread-id="${id}"]`).getByRole('img', { name: 'Needs approval' }).waitFor();
  assert.equal(await page.locator('[data-remote]').getByRole('img', { name: 'Needs approval' }).count(), 2);
  await openDialog(page, button('Projects'), 'projects-midway');
  await page.getByText('Running · 1 working · 2 waiting').waitFor();
  // The owner's name for this computer, and what the desktop last saw on the others.
  await page.locator('.host-name').getByText('Workbench').waitFor();
  await page.getByText('Saved projects on Workbench').waitFor();
  await page.getByText('Current · 0 working · 0 waiting · Also on Tower').waitFor();
  await page.locator('.other-computer h3').getByText('As of 2 hours ago').waitFor();
  await page.getByText('Open here · Also on Workbench').waitFor();
  assert.ok(await button('team/web on Tower').isEnabled());
  assert.ok(await button('notes on Tower').isDisabled());
  await page.getByText('Only on Tower').waitFor();
  // Scratch has its own button below the list, as in the desktop picker.
  await button('Start a chat without a project').waitFor();
  assert.equal(await page.locator('.host-row b').getByText('Scratch', { exact: true }).count(), 0);
  await shot(page, 'projects');
  waiting = 3;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('Running · 1 working · 3 waiting').waitFor();
  page.once('dialog', (d) => d.accept());
  await button('Close Studio').click();
  await button('Close Studio').waitFor({ state: 'detached' });
  assert.deepEqual(requests.slice(-2), [
    { kind: 'close', id: studio },
    { kind: 'close', id: studio, force: true },
  ]);
  const field = page.getByLabel('Folder path, repository or project name');
  await field.fill('New project');
  await button('Create').waitFor();
  await field.fill('~/Projects/Studio');
  assert.ok(await button('Open').isEnabled());
  await field.fill('team/web');
  await page.getByText('Clone team/web into ~/Projects on Workbench. Also on Tower.').waitFor();
  await button('notes on Tower').waitFor({ state: 'hidden' });
  await field.fill('team/studio');
  await button('Clone').click();
  await page.getByText(/Cloning team/).waitFor();
  await page.keyboard.press('Escape');
  await field.waitFor({ state: 'detached' });
  finish();
  await page.getByText('Review the palette', { exact: true }).click();
  await page.waitForURL(origin + '/?project=' + studio + '#' + thread);
  await button('Projects').waitFor();
  await page.locator('.thread-tools').getByRole('button', { name: 'New thread' }).click();
  await button('Start a chat without a project').waitFor();
  await page.locator('.host-row b').getByText('Studio').click();
  await field.waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).searchParams.get('project'), studio);
  assert.ok(paths.includes('/api/p/' + atlas + '/events') && paths.includes('/api/p/' + studio + '/state'));
  assert.deepEqual(
    paths.filter((p) => !p.startsWith('/api/p/') && !['/api/unlock', '/api/host-projects'].includes(p)),
    [],
  );
  // Finish the new-thread transition before switching the viewport and
  // motion preference for the independent narrow layout check.
  await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => (document.documentElement.dataset.theme = 'light'));
  await button('Open project').click();
  await field.waitFor();
  await shot(page, 'projects-mobile');
  assert.ok(await page.locator('dialog[open]').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.goto(origin + '/?project=scratch');
  await button('Return to workspace').waitFor();
  supported = false;
  await button('Return to workspace').click();
  await page.getByLabel('Message', { exact: true }).waitFor();
  assert.equal(await button('Projects').count(), 0);
});

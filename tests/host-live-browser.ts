// The browser against a real host with several projects. Nothing is mocked
// except the agents, GitHub and machine readings.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { openProjectCatalog } from '../apps/server/src/project-catalog.ts';
import { browserAccess, openHome } from '../apps/server/src/runtime.ts';
import { serve } from '../apps/server/src/server.ts';
import type { SavedSecrets } from '../packages/contracts/src/secrets.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { reviewShots } from './review-shot.ts';

const shot = reviewShots(process.env.HIVE_HOST_SHOTS);
await using dir = await mkdtempDisposable(join(await realpath(tmpdir()), 'hive-host-live-'));
const at = (...parts: string[]) => join(dir.path, ...parts);
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    stdio: 'pipe',
  });
await mkdir(at('home'), { mode: 0o700 });
for (const name of ['Garden', 'Kitchen']) {
  await mkdir(at(name));
  git(at(name), 'init', '--quiet');
  await writeFile(at(name, 'README.md'), name);
  git(at(name), 'add', '.');
  git(at(name), 'commit', '--quiet', '-m', 'Start');
}
// A local repository stands in for GitHub.
await mkdir(at('source', 'team'), { recursive: true });
execFileSync('git', ['clone', '--quiet', '--bare', at('Kitchen'), at('source', 'team', 'Orchard.git')]);

async function start() {
  const home = openHome(at('home'));
  const catalog = openProjectCatalog(home, { folder: at('projects'), source: at('source') + '/' });
  const { project } = await catalog.resolve({ kind: 'folder', path: at('Garden') });
  const app = await serve({
    ...project,
    catalog,
    port,
    limit: 4,
    secret: browserAccess(home.root).secret,
    available: ['demo'],
    accountRoot: home.root,
    sampleHost: () => syntheticSample({ cpuPercent: 12 }),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  port = Number(new URL(app.origin).port);
  return {
    app,
    secret: browserAccess(home.root).secret,
    async stop(suspend = false) {
      await (suspend ? app.suspend() : app.close());
      catalog.close();
      home.close();
    },
  };
}
let port = 0;
let host = await start();
const { origin } = host.app;
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const project = () => new URL(page.url()).searchParams.get('project');
  const path = page.getByLabel('Folder path, repository or project name');
  async function unlock() {
    await page.getByLabel('Access key').evaluate((field: HTMLInputElement, value) => {
      field.value = value;
    }, host.secret);
    await button('Unlock workspace').click();
  }
  await page.goto(origin);
  await unlock();
  await button('Try the local demo').click();
  await message.fill('/approval');
  await message.press('Enter');
  await page.getByText('Allow a simulated edit in the demo workspace?').first().waitFor();
  const garden = (await (await page.request.get(origin + '/api/state')).json()).hostProjectId;
  assert.match(garden, /^[a-f0-9]{64}$/);
  const savedDraft = 'Follow up on the garden layout';
  const checkpoint = 'hive.composer.v1.' + garden;
  await page.waitForFunction((key) => !sessionStorage.getItem(key), checkpoint);
  await message.fill(savedDraft);
  await page.waitForFunction((key) => !!sessionStorage.getItem(key), checkpoint);
  const leaveWithDraft = () =>
    page.once('dialog', async (dialog) => {
      assert.match(dialog.message(), /unsent/);
      await dialog.accept();
    });

  // Open a second project by path, while the first one waits for a decision.
  await button('Projects').click();
  await path.fill(at('missing'));
  leaveWithDraft();
  await button('Open').click();
  await page.getByText(/cannot find or read that folder/).waitFor();
  await path.fill(at('Kitchen'));
  leaveWithDraft();
  await button('Open').click();
  await page.waitForURL(/project=[a-f0-9]{64}/);
  const kitchen = project();
  await message.waitFor();
  assert.equal(await message.inputValue(), '');
  assert.ok(!(await page.locator('body').innerText()).includes(savedDraft));
  await page.getByText(/1 waiting elsewhere/).waitFor();
  await button('Settings').click();
  await button('Machines').click();
  await page.getByText(/Phone pairing and transcription are available only/).waitFor();
  assert.equal(await button('Pair phone').count(), 0);
  await button('Close settings').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await button('Projects').click();
  await page.getByText('Running · 1 working · 1 waiting').waitFor();
  await shot('live-projects', page.locator('.host-picker .project-results'));
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });

  // A key goes to the project that asked, and nowhere else.
  const marker = randomUUID();
  const key = page.locator('dialog input[data-private]').first();
  const ask = async (text: string) => {
    // The page ignores typing until the last window has closed.
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
    await message.fill(text);
    await message.press('Enter');
    await button('Review keys').click();
    await button('Decline').waitFor();
  };
  const saved = async () => {
    const response = await page.request.get(origin + '/api/p/' + kitchen + '/secrets');
    return ((await response.json()) as SavedSecrets).saved.length;
  };
  await ask('/key');
  await shot('live-key', page.locator('.key-window'));
  await key.fill(marker);
  await page.getByLabel('Save for this project').first().check();
  await page.getByRole('button', { name: /^Run with key/ }).click();
  await page.getByText('Key received. This was a simulation, so nothing ran.').waitFor();
  assert.equal(await saved(), 1);
  const other = await page.request.get(origin + '/api/secrets');
  assert.deepEqual(((await other.json()) as SavedSecrets).saved, []);
  await ask('/key file');
  await page.locator('dialog .key-saved').waitFor();
  await button('Replace').click();
  assert.ok(await key.evaluate((el) => document.activeElement === el));
  await button('Decline').click();
  await page.getByRole('paragraph').filter({ hasText: 'Key request declined.' }).waitFor();
  assert.ok(!(await page.content()).includes(marker));
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await button('Projects').click();

  // Clone, which opens the new project once it is ready.
  await path.fill('team/Orchard');
  await button('Clone').click();
  await page.waitForURL((url) => ![null, kitchen].includes(url.searchParams.get('project')));
  const orchard = project();
  execFileSync('git', ['-C', at('projects', 'Orchard'), 'rev-parse', 'HEAD']);

  // Back to the first project through its waiting thread, and answer it there.
  await page.locator('.threads, aside').getByText('/approval').first().click();
  await page.waitForURL((url) => ![kitchen, orchard].includes(url.searchParams.get('project')));
  await page.getByText('Allow a simulated edit in the demo workspace?').first().waitFor();
  assert.equal(project(), garden);
  assert.equal(await message.inputValue(), savedDraft, 'A project link must restore the root tab’s draft');
  await message.clear();
  await page.waitForFunction((key) => !sessionStorage.getItem(key), checkpoint);
  await shot('live-waiting', page.locator('details.approval'));

  // A planned restart brings every project back. The tab needs the key again.
  await host.stop(true);
  // The key is in no file as plain text: databases, logs, receipts or the saved key.
  for (const entry of await readdir(dir.path, { recursive: true, withFileTypes: true }))
    if (entry.isFile())
      assert.ok(!(await readFile(join(entry.parentPath, entry.name))).includes(marker), entry.name);
  host = await start();
  await page.getByLabel('Access key').waitFor({ timeout: 30000 });
  await unlock();
  await page.getByText('Allow a simulated edit in the demo workspace?').first().waitFor();
  await button('Projects').click();
  for (const name of ['Garden', 'Kitchen', 'team/Orchard'])
    await page
      .locator('.host-row', { hasText: name })
      .getByText(/Current|Running/)
      .waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });

  // A second tab can identify the exact waiting thread and see the decision clear.
  const observer = await context.newPage();
  await observer.goto(origin + '/?project=' + kitchen);
  const row = observer.locator('.thread-row[data-remote]', { hasText: '/approval' });
  const signal = row.getByRole('img', { name: 'Needs approval' });
  await signal.waitFor();
  await button('Approve once').click();
  await page.getByText('Approved once.', { exact: true }).first().waitFor();
  await observer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await signal.waitFor({ state: 'hidden' });
  assert.ok(await row.isVisible());
  await observer.close();

  // An explicit secondary project must stay selected across owner recovery.
  // Removing the stale thread fragment must not drop the project query.
  await page.goto(origin + '/?project=' + kitchen + '#' + randomUUID());
  const note = 'Unsent kitchen measurements';
  await message.fill(note);
  await page.waitForFunction((id) => !!sessionStorage.getItem('hive.composer.v1.' + id), kitchen);
  await host.stop(true);
  host = await start();
  await page.getByLabel('Access key').waitFor({ timeout: 30000 });
  assert.equal(await page.locator('textarea').count(), 0);
  await unlock();
  await page.getByRole('heading', { name: 'Hive restarted' }).waitFor();
  assert.equal(await page.getByLabel(/Unsent message 1/).inputValue(), note);
  assert.ok(await button('Send').isHidden());
  page.once('dialog', (dialog) => dialog.accept());
  await button('Reopen workspace').click();
  await message.waitFor();
  assert.equal(project(), kitchen);
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(await message.inputValue(), '');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await host.stop();
}
console.log('Live host browser check passed');

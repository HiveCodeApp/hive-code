import { chromium, type Locator } from 'playwright';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { ProjectSearch } from '../apps/desktop/src/project-search.ts';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-project-picker-'));
const secret = randomUUID();
const app = await serve({
  cwd,
  db: ':memory:',
  secret,
  port: 0,
  limit: 1,
  available: ['demo'],
  sampleHost: () => syntheticSample(),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 750 } });
  page.setDefaultTimeout(8000);
  const desktop = join(realpathSync(cwd), 'Desktop');
  mkdirSync(desktop);
  mkdirSync(join(desktop, 'Atlas'));
  const folders = new ProjectSearch(join(cwd, 'state'), [desktop]);
  await page.exposeFunction('searchLocal', (s: string) => folders.search(s));
  await page.addInitScript(`window.hiveDesktop = {
    customTitle:true, draftsChanged:value=>{window.dirty=value}, searchFolders: window.searchLocal,
    cancelSuggestion:()=>{window.cancelledSuggestion=true},
    suggestProject:async (query,account)=>{
      window.askedAccount=account;
      if(window.delaySuggestion) {
        window.delaySuggestion=false;
        window.cancelledSuggestion=false;
        await new Promise(resolve=>{window.releaseSuggestion=resolve});
        return {label:'Late suggestion',request:{kind:'create',name:'Late'}};
      }
      return {label:'Create Atlas Pro',request:{kind:'create',name:'Atlas Pro'}};
    },
    projects:async()=>{
      const choices=window.emptyProjects ? {scratch:true,saved:[],recent:[]} : {
        scratch:false,
        saved:[{id:'p1',name:'Studio',repo:'team/Studio',current:false},{id:'p2',name:'Here',current:true}],
        recent:[{repo:'team/Orbit',chats:3},{repo:'group/Editor',chats:1}]};
      if(window.delayCatalog) {
        window.delayCatalog=false;
        await new Promise(resolve=>{window.releaseCatalog=resolve});
      }
      return choices;
    },
    onFolderReady:listener=>{window.folderReady=listener;return ()=>{delete window.folderReady}},
    openProject:async request => {
      window.lastRequest=request;
      window.opens=(window.opens||0)+1;
        if(request.kind==='folder' && window.slowFolder) {
          return new Promise(resolve=>{window.finishFolder=resolve});
        }
      if(window.rejectOpen) {
        window.rejectOpen=false;
        throw Error('Desktop request failed');
      }
      return request.kind==='repository' ? 'Check your GitHub access.' : undefined;
    },
    onOpenProject:listener=>{window.showPicker=listener;return ()=>{delete window.showPicker}}
  }`);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const request = () => page.evaluate('window.lastRequest');
  await page.goto(app.origin);
  await page.getByLabel('Access key').fill(secret);
  await button('Unlock workspace').click();
  await button('Try the local demo').waitFor();
  await page.evaluate('window.showPicker()');
  await button('Try the local demo').click();
  const projects = page.getByRole('dialog', { name: 'Choose a project' });
  const creation = page.getByRole('dialog', { name: 'Create project' });
  const toolbar = page.locator('.thread-tools');
  const screenshot = async (name: string) => {
    await page.evaluate(async () => {
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      );
    });
    await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
    await page.screenshot({ path: join(tmpdir(), name) });
  };
  await toolbar.getByRole('button', { name: 'New thread' }).waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0, 'Ctrl+O ignored during setup');
  assert.equal(await toolbar.innerText(), '');
  assert.equal(await toolbar.getByRole('button').count(), 2);
  assert.ok(await toolbar.evaluate((el) => el.clientHeight < 42 && el.scrollWidth <= el.clientWidth));
  await screenshot('hive-compact-thread-tools.png');
  await page.evaluate('window.emptyProjects=true');
  await button('Projects').click();
  const chat = button('Start a chat without a project');
  await chat.waitFor();
  const chatBox = await chat.boundingBox();
  const searchBox = await projects.getByRole('textbox').boundingBox();
  assert.ok(chatBox && searchBox && chatBox.y + chatBox.height <= searchBox.y);
  await projects.getByRole('button', { name: 'Create project' }).click();
  await creation.waitFor();
  const opacity = await creation.locator('.project-scratch[data-start="true"]').evaluate((el) => {
    const fade = el
      .getAnimations()
      .find((a) => a instanceof CSSTransition && a.transitionProperty === 'opacity');
    if (!fade) return -1;
    fade.currentTime = 70;
    return Number(getComputedStyle(el).opacity);
  });
  assert.ok(opacity > 0 && opacity < 1, 'Chat fades while the create action expands');
  const partial = await creation.locator('.project-submit').evaluate((el) => {
    const transition = el
      .getAnimations()
      .find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-columns');
    if (!transition) return -1;
    transition.currentTime = 50;
    return el.clientWidth;
  });
  assert.ok(partial > 0 && partial < 123, 'Create action grows smoothly');
  const name = creation.getByRole('textbox', { name: 'Project name or GitHub URL' });
  const returnFromError = async (source: Locator, escape = false) => {
    const opens = await page.evaluate('window.opens');
    // The Windows shortcut must not replace the picker under its own Back button.
    await page.evaluate('window.showPicker()');
    if (escape) await page.keyboard.press('Escape');
    else await creation.getByRole('button', { name: 'Back', exact: true }).click();
    const input = source.getByRole('textbox', { name: 'Search or link a GitHub repository' });
    await input.and(page.locator(':focus')).waitFor();
    assert.equal(await input.inputValue(), '');
    assert.equal(await source.getByRole('alert').count(), 0);
    assert.equal(await page.evaluate('window.opens'), opens);
  };
  const rejectedOpen = async (source: Locator, escape = false) => {
    await source.getByRole('button', { name: 'Create project' }).click();
    await name.fill('team/Denied');
    await page.evaluate('window.rejectOpen=true');
    await name.press('Enter');
    await creation.getByRole('alert').getByText('Could not open this project. Try again.').waitFor();
    assert.deepEqual(await request(), { kind: 'repository', repo: 'team/Denied' });
    await returnFromError(source, escape);
  };
  assert.ok(await button('Create & open').isDisabled());
  await name.fill('New Studio');
  await creation.getByRole('button', { name: 'Back' }).waitFor();
  await creation.locator('[data-empty="true"]').waitFor({ state: 'attached' });
  await page.waitForFunction(() => document.querySelector('.project-results')?.clientHeight === 0);
  await screenshot('hive-create-project.png');
  await button('Create & open').click();
  assert.deepEqual(await request(), { kind: 'create', name: 'New Studio' });
  await name.fill('https://github.com/team/Studio');
  await name.press('Enter');
  await creation.getByRole('alert').getByText('Check your GitHub access.').waitFor();
  assert.deepEqual(await request(), { kind: 'repository', repo: 'team/Studio' });
  await returnFromError(projects);
  await page.keyboard.press('Escape');
  await projects.waitFor({ state: 'detached' });
  // A delayed empty catalog from a dismissed picker cannot replace a newer one.
  await page.evaluate('window.delayCatalog=true');
  await button('Projects').click();
  await page.waitForFunction('typeof window.releaseCatalog === "function"');
  await page.evaluate('window.emptyProjects=false');
  await page.keyboard.press('Escape');
  await projects.waitFor({ state: 'detached' });
  await button('Projects').click();
  await projects.getByText('team/Studio').waitFor();
  await page.evaluate('window.releaseCatalog()');
  await rejectedOpen(projects, true);
  await projects.getByText('team/Studio').click();
  assert.deepEqual(await request(), { kind: 'saved', id: 'p1' });
  await projects.getByText('Here').click();
  await projects.waitFor({ state: 'detached' });
  await button('Open project').click();
  const dialog = page.getByRole('dialog', { name: 'Open project' });
  await dialog.getByText('team/Orbit').waitFor();
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await button('Desktop/Atlas').waitFor();
  await page.evaluate(async () => {
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished),
    );
  });
  await page.screenshot({ path: join(tmpdir(), 'hive-repos-check.png') });
  const field = dialog.getByRole('textbox');
  const row = dialog.locator('.project-match').filter({ hasText: 'team/Studio' });
  const full = await row.evaluate((el) => el.clientHeight);
  await field.fill('orbit');
  const middle = await row.evaluate(async (el) => {
    const motion = el
      .getAnimations()
      .find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows');
    if (!motion) return -1;
    motion.pause();
    motion.currentTime = 65;
    const h = el.clientHeight;
    motion.play();
    await motion.finished;
    return h;
  });
  assert.ok(middle > 0 && middle < full, 'Rows collapse smoothly');
  await dialog.getByText('team/Orbit').click();
  await dialog.getByRole('alert').waitFor();
  assert.deepEqual(await request(), { kind: 'repository', repo: 'team/Orbit' });
  await field.fill('https://github.com/team/Other/tree/main');
  await dialog.getByText(/select Code then HTTPS/).waitFor();
  const clone = dialog.locator('button[aria-label="Clone & open"]');
  assert.ok(await clone.isDisabled());
  await field.fill('https://github.com/team/Other.git');
  await dialog.getByText(/Sign in to GitHub if prompted/).waitFor();
  assert.ok(await clone.isEnabled());
  const expanded = await clone.evaluate(async (button) => {
    const row = button.closest('.project-match')!;
    const animation = row
      .getAnimations()
      .find((a) => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows');
    if (!animation) return false;
    animation.pause();
    animation.currentTime = 65;
    const height = row.clientHeight;
    animation.play();
    await animation.finished;
    return height > 0 && height < row.clientHeight;
  });
  assert.ok(expanded, 'The clone action expands smoothly');
  await field.press('Enter');
  await dialog.getByRole('alert').waitFor();
  assert.deepEqual(await request(), { kind: 'repository', repo: 'team/Other' });
  await field.fill('https://example.org/org/repo');
  assert.ok(await clone.isDisabled());
  await field.fill('');
  await button('team/Studio').click();
  assert.deepEqual(await request(), { kind: 'saved', id: 'p1' });
  await field.fill('Atlas');
  await button('Desktop/Atlas').click();
  assert.equal(await page.evaluate('window.lastRequest.kind'), 'local');
  await field.fill('New Folder');
  await dialog.getByText('Create folder “New Folder”').click();
  assert.deepEqual(await request(), { kind: 'create', name: 'New Folder' });
  await page.evaluate('window.slowFolder=true');
  await button('Open folder').click();
  assert.deepEqual(await request(), { kind: 'folder' });
  await dialog.getByText(/Checking folder access/).waitFor();
  await page.evaluate("window.folderReady('Atlas')");
  await dialog.getByText(/Atlas.*Opening your workspace/).waitFor();
  assert.ok(await button('Open folder').isDisabled());
  await page.evaluate("window.finishFolder('That folder moved or was deleted.')");
  await dialog.getByText(/That folder moved/).waitFor();
  assert.ok(await button('Open folder').isEnabled());
  await button('Return to scratch').click();
  assert.deepEqual(await request(), { kind: 'scratch' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  // Cancelling the destination choice preserves the current editor.
  const message = page.getByLabel('Message', { exact: true });
  await message.fill('First conversation');
  await message.press('Enter');
  await page.locator('nav .chosen').getByText('First conversation').waitFor();
  await message.fill('Keep this reply');
  await button('New thread').click();
  await button('Start a chat without a project').click();
  assert.deepEqual(await request(), { kind: 'scratch' });
  await page.keyboard.press('Escape');
  await projects.waitFor({ state: 'detached' });
  assert.equal(await message.inputValue(), 'Keep this reply');
  await button('New thread').click();
  await projects.getByText('Here').click();
  await projects.waitFor({ state: 'detached' });
  await page.keyboard.type('Next task');
  const intro = page.locator('.intro h1');
  await intro.waitFor();
  assert.equal(await intro.textContent(), `What are we building in ${basename(cwd)}?`);
  assert.equal(await page.locator('.intro > p').count(), 0);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await message.inputValue(), 'Next task');
  await page.locator('nav').getByText('First conversation').click();
  await page.locator('nav .chosen').getByText('First conversation').waitFor();
  assert.equal(await message.inputValue(), 'Keep this reply');
  await button('New thread').click();
  await projects.getByText('Here').click();
  await projects.waitFor({ state: 'detached' });
  await intro.waitFor();
  assert.equal(await message.inputValue(), 'Next task');
  assert.deepEqual(await request(), { kind: 'scratch' });
  const first = { id: randomUUID(), provider: 'codex', label: 'Test', connected: true, verified: true };
  const replacement = { ...first, id: randomUUID(), label: 'Replacement' };
  let accounts = [{ ...first, mismatch: false }];
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      json: {
        ...(await response.json()),
        accounts,
      },
    });
  });
  await page.waitForFunction('window.dirty === true && !!sessionStorage.getItem("hive.composer.v1")');
  await page.reload();
  await button('New thread').click();
  await projects.getByText('Here').click();
  await projects.waitFor({ state: 'detached' });
  await intro.getByRole('button', { name: basename(cwd) }).click();
  // The reloaded owner still has both editor drafts. A current desktop
  // confirms project switches in its main process.
  assert.equal(await message.inputValue(), 'Next task');
  await field.fill('Atlas Pro');
  await button('Ask agent').click();
  await dialog.getByText('Create Atlas Pro', { exact: true }).click();
  assert.deepEqual(await request(), { kind: 'create', name: 'Atlas Pro' });
  await page.evaluate('window.delaySuggestion=true');
  await button('Ask agent').click();
  await page.waitForFunction('typeof window.releaseSuggestion === "function"');
  assert.equal(await page.evaluate('window.askedAccount'), first.id);
  accounts = [
    { ...first, mismatch: true },
    { ...replacement, mismatch: false },
  ];
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await button('Ask agent').and(page.locator(':disabled')).waitFor();
  assert.equal(await page.evaluate('window.cancelledSuggestion'), true);
  await page.evaluate('window.releaseSuggestion()');
  await dialog.getByRole('combobox', { name: 'Recent chats account' }).click();
  const option = dialog.getByRole('option').filter({ hasText: 'Replacement' });
  await option.waitFor();
  assert.equal(await dialog.getByText('Late suggestion').count(), 0);
  await option.click();
  await button('Ask agent').click();
  await dialog.getByText('Create Atlas Pro', { exact: true }).waitFor();
  assert.equal(await page.evaluate('window.askedAccount'), replacement.id);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 720, height: 540 });
  await page.evaluate('window.showPicker()');
  await dialog.getByText('team/Orbit').waitFor();
  await rejectedOpen(dialog);
  await field.fill('Orbit');
  assert.equal(await row.evaluate((el) => el.clientHeight), 0);
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  console.log('Project picker passed, intermediate height', middle, 'of', full);
} finally {
  await browser.close();
  await app.close();
  rmSync(cwd, { recursive: true, force: true });
}

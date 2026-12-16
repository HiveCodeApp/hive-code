import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { basicInventory } from '../packages/worker/src/inventory.ts';
import type { Command } from '../packages/contracts/src/index.ts';
import { chooseOption } from './dropdown.ts';

let finishTitle: (value: string) => void;
const app = await serve({
  cwd: tmpdir(),
  db: ':memory:',
  available: ['demo'],
  limit: 1,
  port: 0,
  sampleHost: () => syntheticSample(),
  discover: async () => basicInventory(),
  simulation: async ({ emit }) => emit({ type: 'text', text: 'Done' }),
  ask: () =>
    new Promise((resolve) => {
      finishTitle = resolve;
    }),
});
const browser = await chromium.launch({ args: ['--disable-gpu'] }).catch(async (e) => {
  await app.close();
  throw e;
});
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 820 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await page.addInitScript(() => localStorage.setItem('hive.account', 'demo'));
  async function command(command: Command) {
    const response = await page.request.post(app.origin + '/api/command', {
      headers: { origin: app.origin },
      data: { key: randomUUID(), command },
    });
    assert.equal(response.status(), 200);
    return (await response.json()) as string;
  }
  const create = (prompt: string) => command({ kind: 'create', provider: 'demo', prompt });
  const first = await create(
    'Review the new onboarding flow and update the release checklist for all platforms',
  );
  const second = await create('Prepare release notes');
  const row = (id: string) => page.locator('[data-thread-id="' + id + '"]');
  const link = (id: string) => row(id).locator('.thread-link');
  const show = (id = first) => link(id).click({ button: 'right' });
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
  const filter = page.getByRole('combobox', { name: 'Filter by project' });
  const press = (key: string) => page.keyboard.press(key);
  await page.goto(app.origin + '/#' + second);
  await row(second).getByRole('img', { name: 'Done' }).waitFor();
  await show();
  await item('Pin').waitFor();
  const hour = page.getByRole('menuitem', { name: /1 hour/ });
  const background = (button: typeof hour) => button.evaluate((el) => getComputedStyle(el).backgroundColor);
  const outside = () => page.mouse.move(900, 600);
  await outside();
  assert.equal(await background(item('Pin')), await background(item('Rename')));
  await press('ArrowDown');
  assert.notEqual(await background(item('Pin')), await background(item('Rename')));
  assert.equal(await item('Move to project').count(), 0);
  assert.equal(await filter.count(), 0);
  await press('Escape');
  assert.ok(await link(first).evaluate((el) => el === document.activeElement));
  await page.addInitScript(`window.hiveDesktop={
  customTitle:true,onOpenProject:()=>()=>{},draftsChanged:()=>{},
  projectThreads:async()=>({projects:[{id:'a',name:'Studio',current:true},{id:'b',name:'Atlas',current:false},{id:'c',name:'International product development and design systems',current:false},{id:'scratch',name:'Scratch',current:false}],
   threads:[{id:'remote',title:'Another release',provider:'demo',status:'idle',project:'c',created:1,settled:true},...JSON.parse(localStorage.getItem('moved')||'[]')]}),
  moveThread:async(id,project)=>{
    if(project==='c') return 'Commit the changes in this worktree first.';
    localStorage.setItem('moved',JSON.stringify([{id,project,title:'New release plan',provider:'demo',status:'idle',created:2}]));
    return null;
  },
  openProject:async request=>{localStorage.setItem('opened',JSON.stringify(request))}
 }`);
  await page.reload();
  await filter.waitFor();
  await show();
  const snooze = item('Snooze');
  await snooze.hover();
  await hour.waitFor();
  assert.equal(await background(hour), await background(item('Pick a time…')));
  const destination = await item('Pick a time…').boundingBox();
  assert.ok(destination);
  await page.mouse.move(destination.x + 12, destination.y + 15, { steps: 10 });
  await page.waitForTimeout(350);
  assert.ok(await hour.isVisible());
  await outside();
  await hour.waitFor({ state: 'hidden' });
  await snooze.hover();
  await hour.waitFor();
  await item('Move to project').hover();
  await item('Atlas').waitFor();
  await snooze.hover();
  await hour.waitFor();
  await snooze.click();
  await item('Rename').hover();
  await page.waitForTimeout(350);
  await outside();
  await page.waitForTimeout(350);
  assert.ok(await hour.isVisible());
  assert.equal(await background(item('Pin')), await background(item('Rename')));
  assert.notEqual(await background(snooze), await background(item('Rename')));
  await snooze.click();
  await hour.waitFor({ state: 'hidden' });
  await outside();
  assert.equal(await background(snooze), await background(item('Rename')));
  await press('ArrowUp');
  assert.ok(await item('Settle').evaluate((el) => el === document.activeElement));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // Watches every frame while one submenu replaces another. A string, so tsx leaves it alone.
  const swap = (from: string, to: string, delay: number) =>
    page.evaluate<{ together: number; from: boolean; to: boolean }>(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const panel = (name) => document.querySelector('[role=menu][aria-label="' + name + '"]');
      const click = (name) =>
        [...document.querySelectorAll('[role=menuitem]')]
          .find((b) => b.innerText.trim() === name)
          .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      const from = '${from}', to = '${to}', delay = ${delay};
      click(from);
      await wait(400);
      if (delay) {
        click(from);
        await wait(delay);
      }
      click(to);
      let together = 0;
      const end = performance.now() + 600;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        if (panel(from) && panel(to)) together++;
      }
      const result = { together, from: !!panel(from), to: !!panel(to) && !panel(to).inert };
      click(to);
      await wait(400);
      return result;
    })()`);
  for (const delay of [0, 40]) {
    const seen = await swap('Snooze', 'Move to project', delay);
    assert.ok(seen.together > 1, 'the replaced submenu fades out instead of vanishing');
    assert.deepEqual([seen.from, seen.to], [false, true]);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.brand').click();
  await item('Pin').waitFor({ state: 'hidden' });
  await show();
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await item('Pin').waitFor({ state: 'hidden' });
  await show();
  await page.getByRole('navigation', { name: 'Thread list' }).dispatchEvent('scroll');
  await item('Pin').waitFor({ state: 'hidden' });
  await show();
  await item('Pin').click();
  await row(first).getByLabel('Pinned').waitFor();
  assert.equal(
    await page.locator('#working-threads .thread-row').first().getAttribute('data-thread-id'),
    first,
  );
  await link(first).press('Shift+F10');
  assert.notEqual(await background(item('Unpin')), await background(item('Rename')));
  await press('End');
  assert.ok(await item('Settle').evaluate((el) => el === document.activeElement));
  await press('Home');
  await press('r');
  await press('Enter');
  const name = row(first).getByRole('textbox');
  await name.fill('Discard');
  await press('Escape');
  await name.waitFor({ state: 'detached' });
  assert.ok(await link(first).evaluate((el) => el === document.activeElement));
  await link(first).press('ContextMenu');
  await item('Rename').click();
  await name.fill('  Edited name  ');
  await press('Enter');
  await link(first).getByText('Edited name').waitFor();
  await show();
  await item('Write a new title').click();
  await row(first).getByRole('status', { name: 'Writing a new title' }).waitFor();
  await link(second).click();
  finishTitle!('New release plan');
  await link(first).getByText('New release plan').waitFor();
  await page.route('**/api/regenerate-title', (route) =>
    route.fulfill({ status: 409, json: 'Try another account.' }),
  );
  await show();
  await item('Write a new title').click();
  await page.getByText('Try another account.').waitFor();
  await page.getByRole('button', { name: 'Dismiss sidebar error' }).click();
  await page.locator('.sidebar-error').waitFor({ state: 'detached' });
  await page.evaluate(async () => {
    await (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition?.finished;
  });
  await link(first).press('Shift+F10');
  await press('s');
  await press('ArrowRight');
  await hour.waitFor();
  assert.notEqual(await background(hour), await background(item('Pick a time…')));
  await press('ArrowLeft');
  await hour.waitFor({ state: 'hidden' });
  await press('ArrowRight');
  await hour.click();
  const snoozed = page.locator('.snoozed-label button');
  await snoozed.waitFor();
  assert.equal(await snoozed.getAttribute('aria-expanded'), 'false');
  await snoozed.click();
  await row(first).locator('time').waitFor();
  await show();
  await item('Change time').click();
  await item('Pick a time…').click();
  await page.getByRole('dialog', { name: 'Snooze until' }).waitFor();
  await press('Escape');
  await show();
  await item('Wake now').click();
  await snoozed.waitFor({ state: 'detached' });
  await show();
  await item('Settle').click();
  await page.locator('#settled-threads').getByText('New release plan').waitFor();
  await show();
  await item('Move to Working').click();
  await page.locator('#working-threads').getByText('New release plan').waitFor();
  await show();
  await item('Move to project').click();
  await page.getByRole('menuitem', { name: /International/ }).click();
  await page.getByText('Commit the changes in this worktree first.').waitFor();
  await show();
  await item('Move to project').click();
  await item('Atlas').click();
  await link(first).getByText('Atlas').waitFor();
  assert.equal(await link(first).getAttribute('draggable'), 'false');
  await chooseOption(filter, 'a');
  await row(first).waitFor({ state: 'detached' });
  await chooseOption(filter, 'b');
  await row(second).waitFor({ state: 'detached' });
  await page.reload();
  await filter.getByText('Atlas').waitFor();
  const search = page.getByRole('textbox', { name: 'Find a thread' });
  await search.fill('notes');
  await page.getByText('No matching threads.').waitFor();
  await search.fill('plan');
  await show();
  assert.equal(await page.getByRole('menuitem').count(), 1);
  await item('Open in Atlas').click();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('opened')!)), {
    kind: 'saved',
    id: 'b',
    thread: first,
  });
  assert.deepEqual(errors, []);
  console.log('Thread menus, naming, snoozing, moves and project filters passed.');
} finally {
  await browser.close();
  await app.close();
}

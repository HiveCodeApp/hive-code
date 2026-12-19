import assert from 'node:assert/strict';
import { ownerBrowser, openDialog } from './owner-browser.ts';

await ownerBrowser(async (page, origin, unlock) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const requests: unknown[] = [];
  await page.exposeFunction('recordOpen', (...args: unknown[]) => {
    requests.push(args);
  });
  await page.addInitScript(`window.hiveDesktop = {
    projects: async () => ({scratch:true, saved:[], recent:[]}),
    openProject: (...args) => window.recordOpen(...args),
    draftsChanged: () => {}
  }`);
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ json: { ...(await response.json()), scratchWorkspace: true } });
  });
  await page.goto(origin);
  await unlock();
  const heading = page.getByRole('heading', { name: 'What would you like to ask or plan?' });
  await heading.waitFor();
  const message = page.getByLabel('Message', { exact: true });
  await message.fill('Plan a garden');
  await message.press('Enter');
  const thread = page.locator('nav .chosen').getByText('Plan a garden');
  await thread.waitFor();
  const id = await page.locator('nav [data-thread-id]').first().getAttribute('data-thread-id');
  assert.ok(id);
  await page.keyboard.press('ControlOrMeta+n');
  await button('Start a chat without a project').click();
  await heading.waitFor();
  assert.deepEqual(requests, []);
  await page.locator('nav').getByText('Plan a garden').click();
  await thread.waitFor();
  await message.fill('Keep this draft');
  await openDialog(page, button('Open project'), 'general-chat-project');
  await button('Create project').click();
  const name = page.getByLabel('Project name or GitHub URL');
  await name.fill('Garden');
  assert.ok(await button('Create & move chat').isDisabled());
  await page.keyboard.press('Escape');
  await button('Create project').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  await message.fill('');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('Open project').click();
  await button('Create project').click();
  await name.fill('Garden');
  await button('Create & move chat').click();
  assert.deepEqual(requests, [[{ kind: 'create', name: 'Garden' }, id]]);
});

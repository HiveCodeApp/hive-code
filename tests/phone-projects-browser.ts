// One signed phone session across multiple real, disposable project engines.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { openProjectCatalog } from '../apps/server/src/project-catalog.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';
import { reviewShots } from './review-shot.ts';

const root = mkdtempSync(join(tmpdir(), 'hive-phone-ui-'));
const home = openHome(join(root, 'home'));
const catalog = openProjectCatalog(home);
const capture = reviewShots(process.env.HIVE_PHONE_SHOTS);
const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
let browser: Browser | undefined;
let app: Awaited<ReturnType<typeof serve>> | undefined;

async function fits(section: Locator) {
  assert.ok(await section.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Horizontal overflow');
}
async function settle(page: Page) {
  await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
}
async function screen(page: Page, name: string, area = page.locator('main')) {
  await settle(page);
  await fits(area);
  await capture(name, area);
}

// Pause between the endpoints, then reverse before the opening completes.
async function reverse(page: Page, trigger: Locator, panel: Locator, shot?: string) {
  const sample = await panel.evaluateHandle((el) => {
    const result = { height: -1, opacity: -1 };
    el.addEventListener(
      'transitionrun',
      () => {
        for (const a of el.getAnimations()) {
          a.pause();
          a.currentTime = Number(a.effect!.getTiming().duration) / 2;
        }
        result.height = el.getBoundingClientRect().height;
        result.opacity = Number(getComputedStyle(el).opacity);
      },
      { once: true },
    );
    return result;
  });
  await trigger.click();
  await page.waitForFunction((value) => value.height >= 0, sample);
  const mid = await sample.jsonValue();
  assert.ok(mid.opacity > 0 && mid.opacity < 1 && mid.height > 0);
  if (shot) await capture(shot, page, true);
  await trigger.click();
  await panel.evaluate((el) => el.getAnimations().forEach((a) => a.play()));
  await page.waitForFunction((el) => el.getBoundingClientRect().height === 0, await panel.elementHandle());
  await trigger.click();
  await page.waitForFunction(({ el, height }) => el.getBoundingClientRect().height > height, {
    el: await panel.elementHandle(),
    height: mid.height,
  });
}

try {
  const ids = new Map<string, string>();
  for (const name of ['Garden', 'Studio', 'Archive']) {
    const path = join(root, name);
    mkdirSync(path);
    ids.set(name, (await catalog.resolve({ kind: 'folder', path })).id);
  }
  app = await serve({
    ...home.project(),
    accountRoot: home.root,
    catalog,
    port: 0,
    available: ['demo'],
    limit: 3,
    discover: async () => {
      throw Error('Offline fixture');
    },
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    simulation: async ({ prompt, approve, emit }) => {
      if (prompt === 'Update the planting plan') await approve('Save the new plan?');
      emit({ type: 'text', text: 'Done.' });
    },
  });
  const { origin } = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const owner = await browser.newPage({ viewport: { width: 1240, height: 940 }, reducedMotion: 'reduce' });
  const phone = await browser.newPage({
    viewport: { width: 360, height: 780 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  });
  const errors: string[] = [];
  for (const page of [owner, phone]) {
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    // Keep the machine's actual name out of every image. Show an older
    // project-only device alongside the service's real pairing.
    await page.route(/\/api\/(phones|phone\/join)$/, async (route) => {
      if (route.request().postData()?.includes('rejected.example.test'))
        return route.fulfill({ status: 400 });
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const data = await response.json();
      data.machine = 'Workshop';
      if (data.devices)
        data.devices.push({
          id: 'legacy',
          name: 'Tablet',
          project: 'Garden',
          role: 'watch',
          createdAt: 1,
          fingerprint: '123456abcdef',
        });
      await route.fulfill({ response, json: data });
    });
  }
  await owner.context().addCookies([{ name: 'hive', value: app.createSession(), url: origin }]);
  await owner.goto(origin);
  await button(owner, 'Try the local demo').click();
  await button(owner, 'Settings').click();
  await button(owner, 'Machines').click();
  const access = owner.getByRole('group', { name: 'Phone access', exact: true });
  await access.getByText(/Read chats.*every project on this computer/).waitFor();
  await access.getByText('Only Garden').waitFor();
  const setAddress = button(access, 'Set private address');
  const address = access.getByLabel('Private HTTPS address');
  await owner.emulateMedia({ reducedMotion: 'no-preference' });
  await reverse(owner, setAddress, access.locator('.phone-address-editor'));
  await owner.emulateMedia({ reducedMotion: 'reduce' });
  await access.getByText('tailscale serve --bg --https=8443 ' + origin).waitFor();
  await address.fill('http://studio.example.test');
  await button(access, 'Save address').click();
  await access.getByRole('alert').waitFor();
  await screen(owner, 'owner-address', access);
  await address.fill('rejected.example.test');
  await access.getByRole('alert').waitFor({ state: 'hidden' });
  await button(access, 'Save address').click();
  await access.getByRole('alert').waitFor();
  await address.fill('studio.example.test:8443/phone');
  await access.getByRole('alert').waitFor({ state: 'hidden' });
  await button(access, 'Save address').click();
  await access.getByText('https://studio.example.test:8443/phone', { exact: true }).waitFor();
  await button(access, 'Change private address').click();
  assert.equal(await address.inputValue(), 'https://studio.example.test:8443');
  await address.fill('https://desk.example.test');
  await button(access, 'Save address').click();
  await access.getByText('https://desk.example.test/phone', { exact: true }).waitFor();
  await button(access, 'Control').click();
  await access.getByText(/Open and work in every project/).waitFor();
  await screen(owner, 'owner-control', access);
  await button(access, 'Change private address').click();
  await button(access, 'Remove address').click();
  await access.getByText(origin + '/phone', { exact: true }).waitFor();
  await button(access, 'Pair phone').click();
  await phone.goto(origin + '/phone');
  await phone.getByLabel('Device name').fill('Pocket');
  await phone.getByLabel('Pairing code').fill(await access.getByLabel('Phone pairing code').inputValue());
  await button(phone, 'Request access').tap();
  await phone.getByText('Control access to every project on this computer').waitFor();
  await button(access, 'Approve phone').waitFor();
  await access.getByText(/Open and work in every project/).waitFor();
  await access.getByLabel('Fingerprints match').check();
  await button(access, 'Approve phone').click();
  const trigger = phone.locator('.project-filter > button');
  const panel = phone.locator('.project-options');
  const choose = async (project: string) => {
    await trigger.tap();
    await panel.getByRole('button', { name: new RegExp('^' + project) }).tap();
  };
  await trigger.waitFor();
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  await choose('Garden');
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  const open = button(phone, 'Open project');
  await open.waitFor();
  await screen(phone, 'closed');
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let rejectOpen = true;
  const created: string[] = [];
  await phone.route('**/api/phone/request', async (route) => {
    const action = JSON.parse(route.request().postDataJSON().body);
    if (action.kind === 'open' && rejectOpen) {
      rejectOpen = false;
      await hold;
      return route.fulfill({ status: 409 });
    }
    if (action.command?.kind === 'create') created.push(action.command.project);
    await route.continue();
  });
  await open.tap();
  await button(phone, 'Opening…').waitFor();
  assert.ok(await button(phone, 'Opening…').isDisabled());
  release();
  await phone.getByRole('alert').waitFor();
  await open.tap();
  await phone.getByText('No threads yet').waitFor();
  const start = button(phone, 'New thread');
  const project = phone.getByRole('combobox', { name: 'Project' });
  const message = phone.getByLabel('Message', { exact: true });
  await start.tap();
  assert.equal(await project.inputValue(), ids.get('Garden'));
  await message.fill('Update the planting plan');
  await button(phone, 'Start thread').tap();
  await button(phone, 'Allow once').waitFor();
  assert.equal(await phone.locator('.chat-project').innerText(), 'Garden');
  await screen(phone, 'question');
  await button(phone, 'Threads').tap();
  await choose('All projects');
  await start.tap();
  await project.selectOption(ids.get('Studio')!);
  await open.waitFor();
  assert.ok(await message.evaluate((el) => (el as HTMLTextAreaElement).readOnly));
  await open.tap();
  await open.waitFor({ state: 'hidden' });
  await message.fill('Sketch the entrance');
  await project.selectOption(ids.get('Garden')!);
  await button(phone, 'Use current settings').waitFor();
  assert.ok(await button(phone, 'Start thread').isDisabled());
  await project.selectOption(ids.get('Studio')!);
  await screen(phone, 'new-thread');
  await button(phone, 'Start thread').tap();
  await phone.locator('.chat-project').filter({ hasText: 'Studio' }).waitFor();
  assert.deepEqual(created, [ids.get('Garden'), ids.get('Studio')]);
  await button(phone, 'Threads').tap();
  const labels = phone.locator('.thread-project');
  await labels.nth(1).waitFor();
  assert.deepEqual(await labels.allTextContents(), ['Garden', 'Studio']);
  await screen(phone, 'inbox');
  await phone.emulateMedia({ reducedMotion: 'no-preference' });
  await reverse(phone, trigger, panel, 'project-motion');
  await panel.getByRole('button', { name: /^Garden .*1 waiting$/ }).waitFor();
  await screen(phone, 'filter');
  await panel.getByRole('button', { name: 'Studio' }).tap();
  await phone.getByText('1 waiting elsewhere').waitFor();
  assert.deepEqual(await labels.allTextContents(), ['Studio']);
  await phone.setViewportSize({ width: 320, height: 640 });
  await phone.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await screen(phone, 'filtered-light');
  await choose('All projects');
  await screen(phone, 'inbox-light');
  await phone.reload();
  await start.tap();
  assert.equal(await project.inputValue(), ids.get('Studio'));
  await button(phone, 'Threads').tap();
  await button(phone, 'Computers').tap();
  assert.equal(await phone.locator('.device b').innerText(), 'Workshop');
  await screen(phone, 'computers');

  // A second, read-only pairing sees both open projects but never Archive.
  await button(phone, 'Add a connection').tap();
  await button(access, 'Watch').click();
  await button(access, 'Pair phone').click();
  await phone.getByLabel('Device name').fill('Reader');
  await phone.getByLabel('Pairing code').fill(await access.getByLabel('Phone pairing code').inputValue());
  await button(phone, 'Request access').tap();
  await phone.getByText('Watch access to every project on this computer').waitFor();
  await button(access, 'Approve phone').waitFor();
  await access.getByText(/Read chats.*every project on this computer/).waitFor();
  await access.getByLabel('Fingerprints match').check();
  await button(access, 'Approve phone').click();
  await trigger.tap();
  assert.deepEqual(await labels.allTextContents(), ['Garden', 'Studio']);
  assert.equal(await panel.getByText('Archive').count(), 0);
  assert.equal(await start.count(), 0);
  await screen(phone, 'watch');

  // A failed new thread has no detail yet. Keep the draft available and
  // bind it to the failed project even when another destination is healthy.
  await button(phone, 'Computers').tap();
  await phone.locator('.device').filter({ hasText: 'Control' }).tap();
  await start.tap();
  assert.equal(await project.inputValue(), ids.get('Studio'));
  const draft = 'Keep the original room plan';
  await message.fill(draft);
  const disk = new DatabaseSync(home.project(join(root, 'Studio')).db);
  try {
    disk.exec(`CREATE TRIGGER no_space BEFORE INSERT ON receipts
      BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`);
    await button(phone, 'Start thread').tap();
    await phone.getByRole('alert').filter({ hasText: 'Hive couldn’t save' }).waitFor();
  } finally {
    disk.close();
  }
  await button(phone, 'Drafts').tap();
  assert.equal(await phone.getByLabel('Studio · New thread').inputValue(), draft);
  await button(phone, 'Back from drafts').tap();
  await phone.getByText(/Delivery unconfirmed/).waitFor();
  await button(phone, 'Dismiss message').tap();
  await project.selectOption(ids.get('Garden')!);
  await button(phone, 'Use current settings').waitFor();
  assert.ok(await button(phone, 'Start thread').isDisabled());
  assert.equal(await message.inputValue(), draft);
  assert.equal(await phone.getByText(/Hive couldn’t save/).count(), 0);

  // A refused Open may be the last response this phone receives.
  await project.selectOption(ids.get('Archive')!);
  let revoked = false;
  await phone.route('**/api/phone/**', async (route) => {
    if (revoked) return route.abort();
    const request = route.request();
    if (!request.url().endsWith('/request') || JSON.parse(request.postDataJSON().body).kind !== 'open')
      return route.continue();
    revoked = true;
    const response = await owner.request.post(origin + '/api/phones', {
      headers: { origin },
      data: { kind: 'revoke', id: request.postDataJSON().id },
    });
    assert.ok(response.ok());
    const refusal = await route.fetch();
    assert.equal(refusal.status(), 403);
    await route.fulfill({ response: refusal });
  });
  await open.tap();
  await phone.getByText('Access revoked', { exact: true }).waitFor();
  assert.ok(revoked && (await message.isHidden()));
  assert.deepEqual(
    await phone.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('hive.phone.'))),
    [],
  );
  assert.deepEqual(errors, []);
  console.log(
    'Phone projects passed · address, access, opening, draft destination, filtering, reload, motion and both themes.',
  );
} finally {
  await browser?.close();
  await app?.close();
  catalog.close();
  home.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

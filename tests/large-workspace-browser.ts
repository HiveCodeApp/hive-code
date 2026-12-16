// Hold a real response across two navigations. Only delivery is delayed.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as settle, setTimeout as pause } from 'node:timers/promises';
import { chromium, type Browser, type Page, type Request } from 'playwright';
import { restoreThread } from '../apps/desktop/src/updateWindow.ts';
import { serve } from '../apps/server/src/server.ts';
import { historyHeaders, type HistorySnapshot } from '../packages/contracts/src/thread-history.ts';
import { demo } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-history-browser-'));
const db = join(cwd, 'project.sqlite');
const title = (i: number) => 'Notebook ' + String(i).padStart(2, '0');
const answer = (i: number) => 'Finished reviewing ' + title(i) + '.';

async function seed() {
  const entries = Array.from({ length: 48 }, (_, i) => 'Observation ' + i + ' from the latest check.');
  const engine = new Engine({
    db,
    cwd,
    available: ['demo'],
    blocked: (active) => (active >= 3 ? 'At capacity' : null),
    run: async ({ prompt, emit }) => {
      emit({ type: 'text', text: [...entries, 'Finished reviewing ' + prompt + '.'].join('\n\n') });
    },
  });
  try {
    const ids = Array.from({ length: 18 }, (_, i) =>
      engine.command(randomUUID(), { kind: 'create', provider: 'demo', prompt: title(i) }),
    );
    for (let i = 0; i < ids.length; i += 3) {
      engine.tick();
      await settle();
    }
    assert.ok(engine.list.every((t) => t.status === 'idle'));
    return ids;
  } finally {
    await engine.close();
  }
}

async function until(ready: () => boolean) {
  const signal = AbortSignal.timeout(12000);
  while (!ready()) await pause(20, undefined, { signal });
}

let browser: Browser | undefined;
let app: Awaited<ReturnType<typeof serve>> | undefined;
let release!: () => void;
const hold = new Promise<void>((resume) => {
  release = resume;
});
try {
  const ids = await seed();
  const [a, b] = ids;
  app = await serve({
    db,
    cwd,
    port: 0,
    limit: 2,
    available: ['demo'],
    simulation: demo(1),
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });
  const { origin, createSession, threads } = app;
  const cookie = () => ({ name: 'hive', value: createSession(), url: origin });
  const headers = { origin, 'content-type': 'application/json', cookie: 'hive=' + createSession() };
  const command = async (body: unknown) => {
    const r = await fetch(origin + '/api/command', {
      method: 'POST',
      headers,
      body: JSON.stringify({ key: randomUUID(), command: body }),
    });
    assert.equal(r.status, 200);
    return (await r.json()) as string;
  };
  const lead = await command({
    kind: 'create',
    provider: 'demo',
    prompt: '/approval',
    chatMode: 'swarm',
    reviewers: ['Tables', 'Labels'].map((focus) => ({ provider: 'demo', focus })),
  });
  await until(() => threads().filter((t) => t.parent === lead && t.approval).length === 2);
  const [first, second] = threads().filter((t) => t.parent === lead);
  await command({ kind: 'decide', id: second.id, approval: second.approval!.id, accept: false });
  await until(() => second.status === 'idle');
  const family = [lead, first.id, second.id];
  const pending = first.approval!.id;

  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  context.setDefaultTimeout(15000);
  const errors: string[] = [];
  context.on('page', (tab) => tab.on('pageerror', (err) => errors.push(err.message)));
  await context.addCookies([cookie()]);
  const page = await context.newPage();
  const matches = (request: Request, id: string) => {
    const headers = request.headers();
    const expected = historyHeaders(undefined, id)['x-hive-focus'];
    return request.url() === origin + '/api/state' && !!expected && headers['x-hive-focus'] === expected;
  };
  const focused = async (tab: Page, id: string) => {
    const r = await tab.waitForResponse((r) => matches(r.request(), id));
    assert.equal(r.status(), 200);
    const data: HistorySnapshot = await r.json();
    assert.equal(data.history?.focus, id);
    assert.equal(data.threads.length, ids.length + family.length);
    for (const t of data.threads) {
      if (t.id === id || family.includes(t.id)) {
        assert.ok(!t.historyDeferred);
        assert.ok(t.messages.length || t.reuseMessages);
      } else {
        assert.equal(t.historyDeferred, true);
        assert.equal(t.messages.length, 0);
      }
    }
    return data;
  };
  const nav = page.getByRole('navigation', { name: 'Thread list' });
  const row = (id: string) => nav.locator('[data-thread-id="' + id + '"] .thread-link');
  const message = page.getByLabel('Message', { exact: true });
  const shown = (tab: Page, i: number) =>
    tab.locator('.timeline article.assistant').filter({ hasText: answer(i) });
  const [home] = await Promise.all([focused(page, ''), page.goto(origin)]);
  assert.equal(home.threads.find((t) => t.id === first.id)!.approval?.id, pending);
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  await nav.waitFor();
  const rows = await nav
    .locator('[data-thread-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-thread-id')));
  assert.deepEqual(new Set(rows), new Set([...ids, ...family]));
  await Promise.all([focused(page, a), row(a).press('Enter')]);
  await shown(page, 0).waitFor();
  const draft = 'Keep the first draft';
  await message.pressSequentially(draft);

  // B is already on its way from the service. Go straight back to A. Clients
  // may cancel B or ignore its late reply, but it cannot replace A's draft.
  let delayed = false;
  let returned = false;
  await page.route(origin + '/api/state', async (route) => {
    if (delayed || !matches(route.request(), b)) return route.continue();
    const response = await route.fetch();
    delayed = true;
    await hold;
    try {
      await route.fulfill({ response });
    } catch (error) {
      if (!route.request().failure()) throw error;
    } finally {
      returned = true;
    }
  });
  await row(b).press('Enter');
  await until(() => delayed);
  assert.equal(new URL(page.url()).hash, '#' + b);
  await page.locator('.conversation[aria-busy="true"] .bottom[inert]').waitFor();
  assert.equal(await shown(page, 0).count(), 0, 'no stale reply while the other conversation loads');
  const returning = focused(page, a);
  await row(a).press('Enter');
  release();
  await until(() => returned);
  await returning;
  await shown(page, 0).waitFor();
  assert.equal(await shown(page, 1).count(), 0);
  assert.equal(await message.inputValue(), draft);
  assert.equal(new URL(page.url()).hash, '#' + a);
  await Promise.all([focused(page, b), row(b).click()]);
  await shown(page, 1).waitFor();
  assert.equal(await message.inputValue(), '');
  await message.fill('A separate draft');
  await row(lead).click();
  await page.getByRole('region', { name: 'Team decisions' }).getByText('1 decision needed').waitFor();
  await row(a).click();
  await shown(page, 0).waitFor();
  assert.equal(await message.inputValue(), draft);
  await row(b).click();
  await shown(page, 1).waitFor();
  assert.equal(await message.inputValue(), 'A separate draft');
  assert.equal(first.approval?.id, pending);
  await page.close();

  // Reopen a different old chat in a fresh owner session. The one-time
  // desktop reading position must apply after its deferred history arrives.
  await context.addCookies([cookie()]);
  const fresh = await context.newPage();
  const top = 280;
  const [restored] = await Promise.all([
    focused(fresh, ids[2]),
    fresh.goto(origin + restoreThread(ids[2], top)),
  ]);
  assert.equal(restored.history?.base, undefined);
  await shown(fresh, 2).waitFor();
  await fresh.evaluate(() => document.fonts.ready);
  assert.equal(new URL(fresh.url()).hash, '#' + ids[2]);
  assert.equal(await fresh.locator('.log').evaluate((el) => el.scrollTop), top);
  assert.equal(await fresh.getByLabel('Message', { exact: true }).inputValue(), '');
  assert.deepEqual(errors, []);
  console.log(
    'Focused history passed · complete sidebar, team approval, late reply, drafts and reading position',
  );
} finally {
  release();
  await browser?.close();
  await app?.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}

// One large transcript stays readable and editable while another turn streams.
// Report timings and storage for comparison on the same host. Avoid a wall-time
// threshold on shared or headless machines.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as settle, setTimeout as pause } from 'node:timers/promises';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-volume-'));
const db = join(cwd, 'hive.sqlite');
const size = () =>
  ['', '-wal', '-shm'].reduce((n, k) => n + (statSync(db + k, { throwIfNoEntry: false })?.size || 0), 0);
const groups = 160;
const details = Array.from(
  { length: 64 },
  (_, i) => 'Row ' + i + ' for analysis. Sort by date, keep equal keys in order and omit empty groups.',
).join('\n');
const answer = (i: number) => 'Activity summary Group ' + i + '\n' + details + '\nEnd of result ' + i + '.';
async function seed() {
  const engine = new Engine({
    db,
    cwd,
    available: ['demo'],
    blocked: () => null,
    run: async ({ emit }) => {
      for (let i = 0; i < groups; i++) {
        emit({ type: 'status', text: 'Group ' + i + ' prepared.' });
        emit({ type: 'text', newBlock: i > 0, text: answer(i) });
      }
    },
  });
  try {
    const id = engine.command(randomUUID(), { kind: 'create', provider: 'demo', prompt: 'Activity summary' });
    engine.tick();
    await settle();
    assert.equal(engine.list[0].status, 'idle');
    assert.equal(engine.list[0].messages.length, groups * 2 + 1);
    return id;
  } finally {
    await engine.close();
  }
}

let browser: Browser | undefined;
let app: Awaited<ReturnType<typeof serve>> | undefined;
try {
  const target = await seed();
  const savedBytes = size();
  let updates = 0;
  app = await serve({
    db,
    cwd,
    port: 0,
    limit: 2,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
    simulation: async ({ signal, emit }) => {
      while (!signal.aborted && updates < 300) {
        emit({ type: 'text', text: 'Update ' + ++updates + '\n\n' });
        await pause(170, undefined, { signal });
      }
    },
  });
  const { origin } = app;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: origin }]);
  await page.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(origin + '/')
      ? r.continue()
      : r.abort(),
  );
  const response = await page.request.post(origin + '/api/command', {
    headers: { origin },
    data: { key: randomUUID(), command: { kind: 'create', provider: 'demo', prompt: 'Concurrent progress' } },
  });
  assert.equal(response.status(), 200);
  await page.goto(origin);
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  const row = page.locator('nav [data-thread-id="' + target + '"] .thread-link');
  await row.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const opened = await page.evaluate(() => performance.now());
  await row.press('Enter');
  const replies = page.locator('.timeline article.assistant');
  await replies
    .last()
    .filter({ hasText: 'End of result ' + (groups - 1) + '.' })
    .waitFor();
  const openMs = Math.round(
    await page.evaluate(
      (start) =>
        new Promise<number>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start))),
        ),
      opened,
    ),
  );
  const message = page.getByLabel('Message', { exact: true });
  const text = 'The final paragraph is correct. Start reviewing the next file and keep the original layout.';
  const before = updates;
  await message.pressSequentially(text, { delay: 7 });
  assert.ok(updates > before);
  assert.equal(await message.inputValue(), text);
  assert.deepEqual(
    await replies.locator('p').allTextContents(),
    Array.from({ length: groups }, (_, i) => answer(i)),
  );
  const [request] = await Promise.all([
    page.waitForRequest(origin + '/api/command'),
    page.getByRole('button', { name: 'Send', exact: true }).click(),
  ]);
  const { command } = request.postDataJSON();
  assert.equal(command.kind, 'send');
  assert.equal(command.id, target);
  assert.equal(command.prompt, text);
  assert.deepEqual(errors, []);
  console.log('Long chat passed', { groups, savedBytes, activeBytes: size(), openMs, updates });
} finally {
  await browser?.close();
  await app?.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}

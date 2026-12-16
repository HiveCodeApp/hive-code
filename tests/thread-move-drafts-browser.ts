import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-move-drafts-'));
let app: Awaited<ReturnType<typeof serve>> | undefined;
let browser: Browser | undefined;
let finish!: () => void;
const held = new Promise<void>((resolve) => {
  finish = resolve;
});
try {
  const service = await serve({
    cwd,
    db: ':memory:',
    available: ['demo'],
    port: 0,
    limit: 1,
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
    simulation: async ({ emit, signal }) => {
      await held;
      signal.throwIfAborted();
      emit({ type: 'text', text: 'Finished the assignment.' });
    },
  });
  app = service;
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1180, height: 850 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  await page.context().addCookies([{ name: 'hive', value: service.createSession(), url: service.origin }]);
  await page.addInitScript(() => {
    localStorage.setItem('hive.account', 'demo');
    const moves: { id: string; project: string }[] = [];
    Object.assign(window, {
      moves,
      hiveDesktop: {
        async projectThreads() {
          return {
            projects: [
              { id: 'a', name: 'Studio', current: true },
              { id: 'b', name: 'Atlas', current: false },
            ],
            threads: moves.map((move) => ({
              ...move,
              title: 'Import pipeline',
              provider: 'demo',
              status: 'idle',
              created: 1,
            })),
          };
        },
        async moveThread(id: string, project: string) {
          moves.push({ id, project });
          return null;
        },
      },
    });
  });
  const created = await page.request.post(service.origin + '/api/command', {
    headers: { origin: service.origin },
    data: {
      key: randomUUID(),
      command: {
        kind: 'create',
        provider: 'demo',
        prompt: 'Import pipeline',
        chatMode: 'swarm',
        reviewers: [{ provider: 'demo', focus: 'Parser' }],
      },
    },
  });
  assert.equal(created.status(), 200);
  const lead: string = await created.json();
  const commands: string[] = [];
  page.on('request', (request) => {
    if (request.url() === service.origin + '/api/command') commands.push(request.postDataJSON().command.kind);
  });
  const row = page.locator('[data-thread-id="' + lead + '"]');
  const link = row.locator('.thread-link');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
  const message = page.getByLabel('Message', { exact: true });
  const board = page.getByRole('region', { name: 'Swarm agents' });
  const team = board.getByLabel('Message agents', { exact: true });
  const worker = button('Open agent 1 · Parser');
  const moves = () => page.evaluate(() => Reflect.get(window, 'moves'));
  async function move() {
    await link.click({ button: 'right' });
    await item('Move to project').click();
    await item('Atlas').click();
  }
  async function blocked() {
    const before = page.url();
    await move();
    const warning = page.getByRole('alert').filter({ hasText: /unsent/i });
    await warning.waitFor();
    assert.deepEqual(await moves(), [], 'Refuse the move before calling the desktop');
    assert.equal(page.url(), before);
    await button('Dismiss sidebar error').click();
    await warning.waitFor({ state: 'hidden' });
  }
  async function park() {
    await button('New thread').click();
    await button('See a streamed reply').waitFor();
  }
  await page.goto(service.origin + '/#' + lead);
  await page.getByRole('combobox', { name: 'Filter by project' }).waitFor();

  // Leave a team message behind, then finish the whole round. Every move
  // attempt below is on an idle chat, so live work cannot explain a refusal.
  const teamNote = 'Check the schema too';
  await team.fill(teamNote);
  finish();
  await row.getByRole('img', { name: 'Done', exact: true }).waitFor();
  // The round ending can invalidate its roster. Resolve that notice first
  // so only the unsent team message is holding the move.
  const review = button('Review complete');
  if (await review.isVisible()) {
    await review.click();
    await review.waitFor({ state: 'hidden' });
  }
  await park();
  await blocked();
  await link.click();
  assert.equal(await team.inputValue(), teamNote);
  await board.getByRole('button', { name: 'Clear', exact: true }).click();
  await team.waitFor({ state: 'detached' });

  // A worker's private draft belongs to the moving family even when the
  // lead's composer and the team field are both empty.
  const childNote = 'Handle empty input';
  await worker.click();
  await button('← Parent thread').waitFor();
  await message.fill(childNote);
  await button('← Parent thread').click();
  await board.waitFor();
  assert.equal(await message.inputValue(), '');
  await blocked();
  await worker.click();
  await button('← Parent thread').waitFor();
  assert.equal(await message.inputValue(), childNote);
  await message.clear();
  await button('← Parent thread').click();
  await board.waitFor();

  const leadNote = 'Keep the existing defaults';
  await message.fill(leadNote);
  await park();
  await blocked();
  await link.click();
  await board.waitFor();
  assert.equal(await message.inputValue(), leadNote);
  await message.clear();

  // The attachment alone must hold the move, with no accompanying prose.
  const remove = button('Remove sample.txt');
  await page.locator('.composer input[type=file]').setInputFiles({
    name: 'sample.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Synthetic fixture'),
  });
  await remove.waitFor();
  await park();
  await blocked();
  await link.click();
  await remove.click();
  await remove.waitFor({ state: 'detached' });
  assert.equal((await message.inputValue()).trim(), '');

  // Moving a clean family must leave an unrelated composer alone.
  await park();
  const unrelated = 'Separate task for this project';
  await message.fill(unrelated);
  await move();
  await link.getByText('Atlas', { exact: true }).waitFor();
  assert.deepEqual(await moves(), [{ id: lead, project: 'b' }]);
  assert.equal(await message.inputValue(), unrelated);
  assert.deepEqual(commands, [], 'Moving or clearing drafts must not send them');
  assert.deepEqual(errors, []);
  console.log('Thread moves preserve unsent team, worker, chat and file-only drafts.');
} finally {
  finish();
  await browser?.close();
  await app?.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}

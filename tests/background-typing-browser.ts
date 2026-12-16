// Another computer, an agent, or a phone can update the sidebar while its
// owner is typing. The value on screen and the sent prompt must both survive.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import { demo } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-draft-'));
const app = await serve({
  cwd,
  db: ':memory:',
  port: 0,
  limit: 2,
  available: ['demo'],
  simulation: demo(12),
  sampleGpu: async () => [],
  sampleHost: () => syntheticSample(),
  discover: async () => {
    throw Error('Offline fixture');
  },
});
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'no-preference',
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await page.goto(app.origin);
  await page.getByRole('button', { name: 'Try the local demo' }).click();
  const input = page.getByLabel('Message', { exact: true });
  await input.click();
  const typed = await input.evaluateHandle((field) => {
    const counts = { input: 0, during: 0, blur: 0 };
    field.addEventListener('input', () => {
      counts.input++;
      if (document.documentElement.matches(':active-view-transition')) counts.during++;
    });
    field.addEventListener('blur', () => counts.blur++);
    return counts;
  });
  const prompt = 'abcdefghijklmnopqrstuvwxyz'.repeat(6);
  async function independentWork() {
    for (let i = 0; i < 6; i++) {
      const command = { kind: 'create', prompt: 'Check fixture ' + i, provider: 'demo' };
      const response = await page.request.post(app.origin + '/api/command', {
        headers: { origin: app.origin },
        data: { command, key: randomUUID() },
      });
      assert.equal(response.status(), 200);
      await pause(170);
    }
  }
  // Deliberately overlap typing with document transitions. A test waiting
  // for all agents to settle would never exercise the lost-key regression.
  await Promise.all([independentWork(), input.pressSequentially(prompt, { delay: 6, timeout: 60000 })]);
  const counts = await typed.jsonValue();
  assert.equal(counts.input, prompt.length);
  assert.equal(counts.blur, 0);
  assert.ok(counts.during > 0, 'Expected typing during a sidebar transition');
  assert.equal(await input.inputValue(), prompt);
  await input.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(0, 0));
  await input.pressSequentially('prefix ');
  const expected = 'prefix ' + prompt;
  assert.equal(await input.inputValue(), expected);
  const [sent] = await Promise.all([
    page.waitForRequest(app.origin + '/api/command'),
    page.getByLabel('Send', { exact: true }).click(),
  ]);
  assert.equal(sent.postDataJSON().command.prompt, expected);
  await page.waitForFunction(
    () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.value === '',
  );
  // Switch to a new thread while the last chat is still on screen. A
  // view-transition capture can suppress React's delegated listener for
  // an entire paste. Stop this one event at the field to cover that window
  // deterministically. A later key must not be needed to enable Send.
  await page.locator('nav [data-thread-id] .chosen').first().waitFor();
  await page.getByRole('button', { name: 'New thread', exact: true }).click();
  const pasted = 'Independent new thread after a single paste';
  await input.evaluate((field) =>
    field.addEventListener('input', (event) => event.stopPropagation(), { once: true }),
  );
  await input.fill(pasted);
  await page.locator('nav .thread-draft.chosen').filter({ hasText: pasted }).waitFor();
  assert.equal(await input.inputValue(), pasted);
  const [created] = await Promise.all([
    page.waitForRequest(app.origin + '/api/command'),
    page.getByLabel('Send', { exact: true }).click(),
  ]);
  assert.equal(created.postDataJSON().command.kind, 'create');
  assert.equal(created.postDataJSON().command.prompt, pasted);
  assert.deepEqual(errors, []);
  console.log(
    'Draft survived concurrent work. Browser input and submitted text matched for ' +
      counts.input +
      ' characters, ' +
      counts.during +
      ' during transitions.',
  );
} finally {
  await browser?.close();
  await app.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
}

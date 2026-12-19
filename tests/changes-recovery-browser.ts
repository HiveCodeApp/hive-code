// A real shared Git checkout, a disposable project database and a scripted
// demo turn. Only this fixture may write files, and only inside its project.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { serve } from '../apps/server/src/server.ts';
import type { Adapter } from '../packages/core/src/demo.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-changes-recovery-')));
const cwd = join(root, 'review project');
const tracked = 'src/[draft] #2 + notes.md';
const sibling = 'src/d #2 + notes.md'; // Would also match a non-literal pathspec.
const added = 'src/owner & reviewer.json';
const hidden = 'src/credentials.json';
const synthetic = randomUUID();
const quoted = randomUUID();
const report = (state: string) => '# Field report\n\nStatus: ' + state + '\npassword=' + synthetic + '\n';
const notes = (state: string) => JSON.stringify({ state, password: quoted }, null, 2) + '\n';
const write = (file: string, body: string) => writeFileSync(join(cwd, file), body);
const git = (...args: string[]) =>
  execFileSync(
    'git',
    [
      '--literal-pathspecs',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.autocrlf=false',
      '-c',
      'user.name=Hive test',
      '-c',
      'user.email=hive@example.invalid',
      '-c',
      'commit.gpgSign=false',
      ...args,
    ],
    {
      cwd,
      timeout: 8000,
      windowsHide: true,
      encoding: 'utf8',
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
      },
    },
  );

const request = 'Review the field report';
const stopRequest = 'Wait before publishing the field report';
const approveInitial = 'Save the draft report?';
const approveFinal = 'Finalize the reviewed report?';
const attempts: string[] = [];
const writes: string[] = [];
const simulation: Adapter = async (input) => {
  if (input.prompt === 'Check commands') {
    for (const command of ['git status', 'git diff']) {
      if (!(await input.approve(command, undefined, undefined, () => true))) return;
    }
    input.emit({ type: 'text', text: 'Both checks finished.' });
    return;
  }
  attempts.push(input.prompt);
  assert.equal(input.cwd, cwd);
  if (input.prompt === stopRequest) {
    if (await input.approve('Publish the report?')) writes.push('published');
    input.emit({ type: 'text', text: 'Stale response from a stopped turn' });
    return;
  }
  assert.equal(input.prompt, request);
  if (attempts.length === 1) {
    input.emit({ type: 'session', text: 'demo-report-session' });
    if (!(await input.approve(approveInitial))) return;
    input.signal.throwIfAborted();
    write(tracked, report('draft'));
    write(added, notes('draft'));
    writes.push('draft');
    throw Error('Simulated interruption after the draft was written.');
  }
  // A retry can observe the earlier edit. Check it before any new action.
  assert.equal(input.sessionId, 'demo-report-session');
  assert.ok(readFileSync(join(cwd, tracked), 'utf8') === report('reviewed'), 'retry lost the owner’s edit');
  if (!(await input.approve(approveFinal))) return;
  input.signal.throwIfAborted();
  write(tracked, report('complete'));
  writes.push('complete');
  input.emit({ type: 'text', text: 'The reviewed report is complete.' });
};
const start = () =>
  serve({
    cwd,
    db: join(root, 'project.sqlite'),
    available: ['demo'],
    port: 0,
    limit: 1,
    simulation,
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
  });

let app: Awaited<ReturnType<typeof start>> | undefined;
let browser: Browser | undefined;
try {
  mkdirSync(join(cwd, 'src'), { recursive: true });
  git('init', '-q');
  write(tracked, '# Field report\n\nStatus: pending\n');
  write(sibling, 'Separate document\n');
  git('add', '--', tracked, sibling);
  git('commit', '-qm', 'Initial report');
  const head = git('rev-parse', 'HEAD');

  app = await start();
  assert.equal((await fetch(app.origin + '/api/changes')).status, 401);
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('Message', { exact: true });
  const status = (name: string) => page.locator('nav .chosen [aria-label="' + name + '"]').waitFor();
  const send = async (text: string) => {
    await input.fill(text);
    await button('Send').click();
  };
  const changes = page.getByRole('dialog', { name: 'Project changes' });
  const open = () => button('Project changes').click();
  const close = async () => {
    await button('Close changes').click();
    await changes.waitFor({ state: 'detached' });
  };
  const file = (path: string) => changes.getByRole('button', { name: path, exact: true });
  const preview = async (path: string, line: string) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === '/api/changes' && new URL(r.url()).searchParams.get('file') === path,
      ),
      file(path).click(),
    ]);
    assert.equal(response.status(), 200);
    const body = await response.text();
    assert.ok(!body.includes(quoted) && !body.includes(synthetic), 'redact the response before rendering');
    await changes.getByText(line, { exact: true }).waitFor();
    const patch = await changes.locator('pre').innerText();
    assert.ok(patch.includes('[redacted]'));
    assert.ok(!patch.includes('Unrelated staged text'));
  };
  const tryAgain = async () => {
    await button('Retry').click();
    await page.getByText('Check for partial changes before running this message again.').waitFor();
    await button('Retry turn').click();
    await page.locator('.bottom .approval').getByText(approveFinal).waitFor();
  };
  const staleDecision = async (id: string, approval: string) => {
    const result = await page.request.post(app!.origin + '/api/command', {
      headers: { origin: app!.origin },
      data: { key: randomUUID(), command: { kind: 'decide', id, approval, accept: true } },
    });
    assert.equal(result.status(), 409);
    assert.equal(await result.json(), 'Decision expired');
  };

  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await page.goto(app.origin);
  await button('Try the local demo').click();
  await open();
  await changes.getByText('No changes to preview.').waitFor();
  await close();
  await send(request);
  await page.getByText(approveInitial).waitFor();
  const id = app.threads()[0].id;
  const original = app.threads()[0].approval!.id;
  await page.reload();
  await page.getByText(approveInitial).waitFor();
  assert.equal(app.threads()[0].approval!.id, original);
  await button('Approve once').click();
  await status('Failed · retry needed');
  assert.deepEqual(writes, ['draft']);

  // The owner also has staged work. A preview must leave it alone.
  write(sibling, 'Unrelated staged text\n');
  git('add', '--', sibling);
  const index = git('ls-files', '--stage');
  write(hidden, 'Excluded fixture');
  await open();
  await file(sibling).waitFor();
  assert.equal(await file(hidden).count(), 0);
  const hiddenPreview = await page.request.get(
    app.origin + '/api/changes?file=' + encodeURIComponent(hidden),
  );
  assert.equal(hiddenPreview.status(), 404);
  await preview(tracked, '+Status: draft');
  await changes.getByText('-Status: pending', { exact: true }).waitFor();
  write(tracked, report('reviewed'));
  await button('Refresh changes').click();
  await changes.getByText('+Status: reviewed', { exact: true }).waitFor();
  assert.equal(await changes.getByText('+Status: draft', { exact: true }).count(), 0);
  await button('Back to files').click();
  await preview(added, '+  "state": "draft",');
  rmSync(join(cwd, added));
  await button('Refresh changes').click();
  await changes.getByText(/preview is unavailable/i).waitFor();
  assert.equal(await changes.locator('pre').count(), 0);
  write(added, notes('reviewed'));
  await button('Refresh changes').click();
  await changes.getByText('+  "state": "reviewed",', { exact: true }).waitFor();
  await close();
  const beforeRetry = await page.locator('.composer').boundingBox();
  await button('Retry').click();
  const cancel = page.locator('.chat-alerts').getByRole('button', { name: 'Cancel' });
  await cancel.waitFor();
  assert.deepEqual(await page.locator('.composer').boundingBox(), beforeRetry);
  await cancel.click();
  assert.ok(await button('Retry').evaluate((el) => el === document.activeElement));
  assert.deepEqual(attempts, [request]);
  await tryAgain();
  const expired = app.threads()[0].approval!.id;
  assert.notEqual(expired, original);

  // Closing the service during a decision expires the question, unlike reloading the page.
  await page.goto('about:blank');
  await app.close();
  app = undefined;
  app = await start();
  await page.context().addCookies([{ name: 'hive', value: app.createSession(), url: app.origin }]);
  await page.addInitScript(() => localStorage.setItem('hive.account', 'demo'));
  await page.goto(app.origin + '/#' + id);
  await status('Interrupted · retry needed');
  await page.getByText(/Expired approval request/).waitFor();
  assert.equal(await button('Approve once').count(), 0);
  await open();
  await preview(tracked, '+Status: reviewed');
  await close();
  assert.deepEqual(attempts, [request, request]);
  await tryAgain();
  const fresh = app.threads()[0].approval!.id;
  assert.notEqual(fresh, expired);
  await staleDecision(id, expired);
  assert.equal(app.threads()[0].approval!.id, fresh);
  await button('Approve once').click();
  await status('Done');
  await page.getByText('The reviewed report is complete.').waitFor();

  await send(stopRequest);
  await button('Approve once').waitFor();
  const stopped = app.threads()[0].approval!.id;
  await send('Discard this queued follow-up');
  await page.locator('.queued-text').waitFor();
  await button('Stop').click();
  await status('Stopped');
  await staleDecision(id, stopped);
  await page.reload();
  await status('Stopped');
  assert.equal(await button('Retry').count(), 0);
  assert.equal(await button('Resume').count(), 0);
  assert.equal(await page.locator('.queued-text').count(), 0);
  assert.equal(await page.getByText('Stale response from a stopped turn').count(), 0);
  await open();
  await preview(tracked, '+Status: complete');
  await close();
  assert.deepEqual(attempts, [request, request, request, stopRequest]);
  assert.deepEqual(writes, ['draft', 'complete']);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('ls-files', '--stage'), index);
  const allowCommands = button('Allow shell commands this turn');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const fading = (side: 'old' | 'new') =>
    page.waitForFunction((side) => {
      const pseudo = '::view-transition-' + side + '(command-decision)';
      const opacity = Number(getComputedStyle(document.documentElement, pseudo).opacity);
      return opacity > 0 && opacity < 1;
    }, side);
  await Promise.all([fading('new'), send('Check commands')]);
  await Promise.all([fading('old'), allowCommands.click()]);
  await page.getByText('Both checks finished.', { exact: true }).waitFor();
  await status('Done');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await send('Check commands');
  await allowCommands.waitFor();
  await button('Deny').click();
  assert.deepEqual(errors, []);
  console.log(
    'Git recovery passed · filtered previews, refresh, reload, failed and interrupted retries, Stop',
  );
} finally {
  await browser?.close();
  await app?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

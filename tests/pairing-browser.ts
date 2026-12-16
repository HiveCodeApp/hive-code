import { chooseOption } from './dropdown.ts';
import { chromium, type Browser, type Page } from 'playwright';
import { openRenderHistory } from '../packages/worker/src/render-history.ts';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';

// Two independent services and browser sessions, disjoint folders and a delayed sync client.
// Pairing material stays in memory, including on failures.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-link-browser-')));
const left = join(root, 'sender-sync'),
  right = join(root, 'receiver-sync');
mkdirSync(left);
mkdirSync(right);
const hosts: ReturnType<typeof fork>[] = [];
// Relay only the fixture's publications, never state or credentials. New files
// appear atomically and each direction can lag behind the other.
const origins = new Map<string, string>();
const delivered = new Map<string, Buffer>();
function relay(from: string, to: string) {
  for (const file of readdirSync(from)) {
    if (!/^hive-(?:v1-.*\.json|review-v1-.*\.packet)$/.test(file)) continue;
    if (origins.has(file) && origins.get(file) !== from) continue;
    const data = readFileSync(join(from, file));
    if (data.equals(delivered.get(file) ?? Buffer.alloc(0))) continue;
    assert.ok(!data.includes('confidential-sample'));
    origins.set(file, from);
    delivered.set(file, data);
    const temp = join(to, '.relay');
    writeFileSync(temp, data);
    renameSync(temp, join(to, file));
  }
}
const sync = setInterval(() => {
  try {
    relay(left, right);
    relay(right, left);
  } catch {
    issues.push('Sync error');
  }
}, 550);
let browser: Browser | undefined;
const issues: string[] = [];
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const timing = { codec: 'h264_nvenc', ms: [371, 358, 362], bytes: 524000 };
async function start(id: string) {
  const accountRoot = join(root, id);
  mkdirSync(accountRoot, { mode: 0o700 });
  if (id === 'worker') {
    const history = openRenderHistory(join(accountRoot, 'render-history.sqlite'));
    history.save({ v: 1, measuredAt: Date.now(), samples: [timing] });
    history.close();
  }
  const secret = randomUUID();
  const child = fork(new URL('./pairing-host.ts', import.meta.url), [], {
    execArgv: ['--import', 'tsx'],
    silent: true,
  });
  hosts.push(child);
  const started = once(child, 'message', { signal: AbortSignal.timeout(20000) });
  child.send({ accountRoot, secret });
  const [origin] = await started;
  const host = { origin };

  const denied = await fetch(host.origin + '/api/pairing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: host.origin },
    body: '{"kind":"state"}',
  });
  assert.equal(denied.status, 401);
  const deniedReview = await fetch(host.origin + '/api/snippet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: host.origin },
    body: '{"kind":"status"}',
  });
  assert.equal(deniedReview.status, 401);
  const p = await browser!.newPage({
    viewport: id === 'worker' ? { width: 390, height: 844 } : { width: 1152, height: 768 },
  });
  p.on('pageerror', (e) => issues.push(e.name));
  p.setDefaultTimeout(9000);
  await p.goto(host.origin);
  await p.getByLabel('Access key').fill(secret);
  await button(p, 'Unlock workspace').click();
  await button(p, 'Try the local demo').click();
  if (id === 'worker') await button(p, 'Threads').click();
  await button(p, 'Settings').click();
  if (id === 'worker') await chooseOption(p.getByLabel('Settings category'), 'Machines');
  else await button(p, 'Machines').click();
  await button(p, 'Machine pairing').click();
  return p;
}
async function save(p: Page, folder: string) {
  await p.getByLabel('Shared folder', { exact: true }).fill(folder);
  await button(p, 'Save folder').click();
  await button(p, 'Disable sync').waitFor();
}
try {
  browser = await chromium.launch({ args: ['--disable-gpu'] });
  const a = await start('coordinator'),
    b = await start('worker');
  await button(a, 'Create invitation').click();
  const invite = await a.getByLabel('Invitation code').inputValue();
  await button(b, 'Join with code').click();
  await b.getByLabel('Machine name').fill('Render PC');
  await b.getByLabel('Invitation code').fill(invite);
  await button(b, 'Create response').click();
  const response = await b.getByLabel('Response code').inputValue();
  const fingerprint = await b.locator('.link-fingerprint code').innerText();
  await button(b, 'Done').click();
  assert.ok(await b.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await a.getByLabel('Response code').fill(response);
  await button(a, 'Review response').click();
  await a.getByText('Awaiting approval').waitFor();
  assert.equal(await a.locator('.link-item code').innerText(), fingerprint);
  assert.ok(await button(a, 'Approve').isDisabled());
  await a.getByLabel('Fingerprints match').check();
  await button(a, 'Approve').click();
  await button(a, 'Revoke').waitFor();
  await save(b, right);
  await save(a, left);
  await a
    .locator('.machine-list')
    .getByRole('button', { name: /Render PC.*0 agents/ })
    .waitFor({ timeout: 22000 });
  const state = await a.evaluate(async () => JSON.stringify(await (await fetch('/api/state')).json()));
  assert.ok(
    state.includes('Fixture GPU') &&
      !state.includes(invite) &&
      !state.includes(response) &&
      !state.includes('device-link.sqlite'),
  );
  assert.deepEqual(JSON.parse(state).machines[0]?.capabilities?.render?.samples, [timing]);
  // A second, reciprocal approval pins the coordinator's device key.
  await button(b, 'Create invitation').click();
  const reverse = await b.getByLabel('Invitation code').inputValue();
  await button(a, 'Join with code').click();
  await a.getByLabel('Machine name').fill('Desk');
  await a.getByLabel('Invitation code').fill(reverse);
  await button(a, 'Create response').click();
  const answer = await a.getByLabel('Response code').inputValue();
  const pin = await a.locator('.link-fingerprint code').innerText();
  await button(a, 'Done').click();
  await b.getByLabel('Response code').fill(answer);
  await button(b, 'Review response').click();
  await b.getByText('Awaiting approval').waitFor();
  assert.equal(
    await b.locator('.link-item').filter({ hasText: 'Awaiting approval' }).locator('code').innerText(),
    pin,
  );
  await b.getByLabel('Fingerprints match').check();
  await button(b, 'Approve').click();
  await button(b, 'Receive snippet').click();
  await a
    .getByRole('textbox', { name: 'Snippet', exact: true })
    .fill('// TODO: confidential-sample\nconsole.log(1)');
  await button(a, 'Create check code').click();
  const check = await a.getByLabel('Check code').innerText();
  await b.getByLabel('Check code').fill(check);
  if (process.env.HIVE_CAPTURE_CHECK) {
    await b.screenshot({
      mask: [b.getByLabel('Check code')],
      path: join(tmpdir(), 'hive-check-receive.png'),
    });
  }
  await button(b, 'Accept one check').click();
  await a.getByText('Encrypted review verified.').waitFor({ timeout: 22000 });
  await b.getByText('Review delivered and confirmed.').waitFor({ timeout: 22000 });
  assert.ok((await a.locator('.snippet-results').innerText()).includes('Debug output left in place'));
  assert.equal(await b.getByText('confidential-sample', { exact: false }).count(), 0);
  for (const page of [a, b]) {
    assert.ok(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert.ok(
      !(await page.evaluate(async () =>
        JSON.stringify(await (await fetch('/api/state')).json()).includes('confidential-sample'),
      )),
    );
  }
  if (process.env.HIVE_CAPTURE_CHECK) {
    await a.locator('.snippet-results').scrollIntoViewIfNeeded();
    await a.screenshot({ path: join(tmpdir(), 'hive-check-results.png') });
  }
  await button(a, 'Revoke').click();
  await button(a, 'Confirm revocation').click();
  await a.locator('.machine-list').getByText('Render PC').waitFor({ state: 'detached' });
  await button(b, 'Disconnect').click();
  await button(b, 'Confirm disconnect').click();
  await button(b, 'Disable sync').click();
  await button(b, 'Disable sync').waitFor({ state: 'detached' });
  assert.equal([...origins.keys()].filter((f) => f.endsWith('.packet')).length, 9);
  assert.deepEqual(issues, []);
  console.log(
    'Two-service pairing passed · authenticated requests, fingerprint, live reports, encrypted snippet, revocation, mobile disconnect',
  );
} finally {
  clearInterval(sync);
  await browser?.close();
  for (const child of hosts) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const end = once(child, 'exit');
    if (child.connected) child.disconnect();
    const kill = setTimeout(() => child.kill('SIGKILL'), 4000);
    await end;
    clearTimeout(kill);
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}

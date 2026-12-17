// The real desktop app, the real OpenSSH and the real server package against a Linux
// server in a temporary folder. Only systemd is a stand-in there.
// Needs Linux, sshd and Electron: HIVE_ELECTRON=/path/to/electron.
// Run `pnpm build && node scripts/desktop.mjs` first. With HIVE_OLD_SERVER, the path of an
// older version's hive.mjs, that one runs on the server first and the app replaces it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { _electron, type Page } from 'playwright';
import type { Computer, ComputerRequest } from '../packages/contracts/src/computers.ts';
import { renderUnit } from '../scripts/service-manager.ts';
import { fakeServer, freePort } from './fake-server.ts';
import { privateSshd } from './fake-sshd.ts';
import { shot } from './owner-browser.ts';

const root = mkdtempSync(join(realpathSync(tmpdir()), 'hive-desktop-ssh-'));
const at = (...parts: string[]) => join(root, ...parts);
const cleanup: (() => unknown)[] = [() => rmSync(root, { recursive: true, force: true, maxRetries: 5 })];
const done = (text: string) => console.log('✓ ' + text);
async function until<T>(what: string, read: () => Promise<T | undefined | false | null>, ms = 60000) {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      // A page that is changing over can't answer.
      last = error;
    }
    await wait(100);
  }
  throw Error('Timed out: ' + what + (last ? '. ' + last : ''));
}

const server = fakeServer({ after: (run: () => unknown) => cleanup.unshift(run) } as unknown as TestContext);
// It had a Hive before, so the app looks at this port and never at the default one.
const port = await freePort();
mkdirSync(join(server.unit, '..'), { recursive: true });
writeFileSync(
  server.unit,
  renderUnit({
    node: process.execPath,
    script: process.env.HIVE_OLD_SERVER || join(server.home, 'gone/hive.mjs'),
    path: server.bin,
    settings: { HIVE_PORT: String(port) },
  }),
);
if (process.env.HIVE_OLD_SERVER) assert.equal(server.systemctl('start', 'hive.service').status, 0);
for (const name of ['pc', 'Garden']) mkdirSync(at(name), { mode: 0o700 });
execFileSync('git', ['-C', at('Garden'), 'init', '--quiet']);
const sshd = await privateSshd(at('ssh'), server.env);
cleanup.unshift(() => sshd.stop());

async function launch() {
  const app = await _electron.launch({
    executablePath: process.env.HIVE_ELECTRON,
    args: [
      '--no-sandbox',
      '--ozone-platform=headless',
      '--user-data-dir=' + at('profile'),
      'apps/desktop/dist',
    ],
    env: {
      ...(process.env as Record<string, string>),
      PATH: sshd.bin + delimiter + process.env.PATH,
      HIVE_HOME: at('pc'),
      HIVE_PROJECT: at('Garden'),
    },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  page.setDefaultTimeout(20000);
  return { app, page };
}
let { app, page } = await launch();
cleanup.unshift(() => app.close().catch(() => {}));

const ready = (p: Page) => p.waitForFunction(() => !!document.querySelector('.app,.account-screen'));
/** Nobody is signed in here, so the app starts with its account screen. */
const workspace = async () => {
  await ready(page);
  const demo = page.getByRole('button', { name: 'Try the local demo' });
  if (await demo.isVisible()) await demo.click();
  await page.locator('.app').waitFor();
};
const act = (request: ComputerRequest) =>
  page.evaluate((r) => window.hiveDesktop!.computers!.act(r), request);
const computers = () => page.evaluate(() => window.hiveDesktop!.computers!.list());
const studio = async () => (await computers()).computers.find((c) => c.address === 'studio');
const phase = (wanted: Computer['phase'], ms?: number) =>
  until('phase ' + wanted, async () => (await studio())?.phase === wanted, ms).catch(async (error) => {
    throw Error(`${error.message} ${JSON.stringify(await studio())}`);
  });
// Electron keeps This PC in the main document and the server in a child view.
const here = async () => {
  const url = await app.evaluate(({ BrowserWindow, WebContentsView }) => {
    const win = BrowserWindow.getAllWindows()[0];
    for (const view of win.contentView.children)
      if (
        view instanceof WebContentsView &&
        view.getVisible() &&
        view.webContents.getURL().startsWith('http://')
      )
        return view.webContents.getURL();
    return win.webContents.getURL();
  });
  const next = app
    .context()
    .pages()
    .find((candidate) => candidate.url() === url);
  if (!next) return;
  page = next;
  return page.evaluate(() => window.hiveDesktop!.computer);
};
/** A request of the page itself, so it goes the way the app's own requests go. */
const api = (path: string, body?: unknown) =>
  page.evaluate(
    async ([path, body]) => {
      const reply = await fetch('/api/' + path, {
        ...(body !== undefined && {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
      const text = await reply.text();
      try {
        return { status: reply.status, body: JSON.parse(text) };
      } catch {
        return { status: reply.status, body: text };
      }
    },
    [path, body] as const,
  );
const go = async (id: string, project?: string, thread?: string) => {
  const reply = await act({ kind: 'open', id, ...(project && { project }), ...(thread && { thread }) }).catch(
    // The page can be gone before it hears the answer.
    () => ({ ok: true as const }),
  );
  assert.ok(reply.ok, JSON.stringify(reply));
  await until('window on ' + id, async () => (await here()) === id);
  await workspace();
};

try {
  await ready(page);
  const refused = await act({ kind: 'check', address: 'studio' });
  assert.ok(!refused.ok && /refused the SSH connection/.test(refused.reason), JSON.stringify(refused));
  await sshd.start();
  const check = await act({ kind: 'check', address: 'studio' });
  assert.ok(check.ok && check.fingerprint === sshd.fingerprint, JSON.stringify(check));
  done('the key fingerprint is the server’s own');

  const added = await act({
    kind: 'add',
    address: 'studio',
    name: 'Studio',
    fingerprint: check.fingerprint,
  });
  assert.ok(added.ok && added.id, JSON.stringify(added));
  const id = added.id;
  // An older Hive that runs as the service is updated without asking.
  if (!process.env.HIVE_OLD_SERVER) {
    await phase('setup');
    await act({ kind: 'install', id });
  }
  await phase('connected', 120000);
  const unit = readFileSync(server.unit, 'utf8');
  assert.match(unit, /hive-app\/current\/hive\.mjs/);
  done('the app installed the real server package and connected');

  await workspace();
  const local = page;
  const localTime = await local.evaluate(() => performance.timeOrigin);
  const message = (p: Page) => p.getByLabel('Message', { exact: true });
  const primed = await until('background server', async () => {
    const candidate = app
      .context()
      .pages()
      .find((p) => p !== local && p.url().startsWith('http://'));
    if (candidate && (await candidate.locator('.app,.account-screen').count())) return candidate;
  });
  const primedTime = await primed.evaluate(() => performance.timeOrigin);
  await message(local).fill('Local only');
  await go(id);
  const remote = page;
  const remoteTime = await remote.evaluate(() => performance.timeOrigin);
  assert.equal(remoteTime, primedTime);
  assert.notEqual(local, remote);
  assert.equal(await message(remote).inputValue(), '');
  assert.equal(
    await local.evaluate(
      async () => (await window.hiveDesktop!.computers!.act({ kind: 'open', id: 'local' })).ok,
    ),
    false,
  );
  await message(remote).fill('Remote only');
  await remote.locator('.computer-toggle').click();
  await remote
    .locator('.computer-list')
    .getByRole('button', { name: /This PC/ })
    .click();
  await until('This PC from the switcher', async () => (await here()) === 'local');
  assert.equal(await page.evaluate(() => performance.timeOrigin), localTime);
  assert.equal(await message(page).inputValue(), 'Local only');
  await message(page).fill('');
  await local.locator('.computer-toggle').click();
  await local
    .locator('.computer-list')
    .getByRole('button', { name: /Studio/ })
    .click();
  await until('Studio from the switcher', async () => (await here()) === id);
  await remote.locator('.computer-list').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => performance.timeOrigin), remoteTime);
  assert.equal(await message(page).inputValue(), 'Remote only');
  await message(page).fill('');
  done('switches retain both documents and isolate their drafts and desktop commands');
  assert.equal((await api('host-info')).body.service, true);
  const access = readFileSync(join(server.home, '.local/share/hive/access'), 'utf8').trim();
  assert.ok(!(await page.content()).includes(access));
  await shot(page, 'ssh-server');
  done('the window works on the server through the tunnel');

  const command = async (value: object) => {
    const reply = await api('command', { key: crypto.randomUUID(), command: value });
    assert.equal(reply.status, 200, JSON.stringify(reply));
    return (reply.body.id ?? reply.body) as string;
  };
  const thread = async (wanted: string, project = 'scratch') =>
    ((await api(`p/${project}/state`)).body.threads as any[]).find((t) => t.id === wanted);
  const chat = await command({ kind: 'create', provider: 'demo', prompt: '/approval' });
  await until('approval', async () => (await thread(chat))?.approval);

  await remote.locator('[data-thread-id="' + chat + '"]').waitFor();
  await go('local');
  await go(id, 'scratch', chat);
  assert.equal(await page.evaluate(() => performance.timeOrigin), remoteTime);
  assert.equal(await page.evaluate(() => location.hash), '#' + chat);
  await page.locator('.conversation[aria-busy="false"]').waitFor();
  await go('local');
  await go(id);
  assert.equal(await page.evaluate(() => location.hash), '#' + chat);
  done('a chat opened in place stays selected on return');

  // The network goes away and comes back. The server never noticed.
  const calls = server.calls().length;
  await sshd.stop();
  await until('a lost connection', async () => ['reconnecting', 'offline'].includes((await studio())!.phase));
  assert.equal(server.systemctl('show', 'hive.service').stdout.includes('ActiveState=active'), true);
  await wait(1000);
  await shot(page, 'ssh-away');
  await sshd.start();
  await act({ kind: 'retry', id });
  await phase('connected');
  assert.ok((await thread(chat))?.approval, 'the turn still waits for its answer');
  assert.ok(
    !server
      .calls()
      .slice(calls)
      .some((line) => /start|stop/.test(line)),
  );
  done('a lost connection comes back and the turn went on');

  // A move in the middle of the turn, from the server to this PC.
  const moved = await page.evaluate(
    ([thread, from]) => window.hiveDesktop!.computers!.move!({ kind: 'move', thread, from, to: 'local' }),
    [chat, id] as const,
  );
  assert.ok(moved.ok, JSON.stringify(moved));
  await until('the chat on this PC', async () => {
    const failed = (await computers()).moves?.find((m) => m.step === 'failed');
    if (failed) assert.fail(JSON.stringify(failed));
    return (await here()) === 'local';
  });
  await workspace();
  const arrived = await until('the chat here', async () =>
    ((await api('state')).body.threads as any[]).find((t) => t.id === chat),
  );
  assert.ok(arrived.messages.some((m: { text: string }) => /Moved from Studio to This PC/.test(m.text)));
  await until('the turn here', async () =>
    ((await api('state')).body.threads as any[]).find((t) => t.id === chat && t.approval),
  );
  await wait(1000);
  await page.locator('aside').getByText('/approval').waitFor();
  await shot(page, 'ssh-moved');
  done('a chat moved to this PC in the middle of its turn');

  await act({ kind: 'install', id });
  await phase('connected', 120000);
  done('the server was updated in place');

  // The app remembers the server, and its key, after a restart.
  await app.close();
  ({ app, page } = await launch());
  await ready(page);
  await phase('connected');
  await until('preferred computer on restart', async () => (await here()) === id);
  done('the app reconnects by itself after a restart');
} catch (error) {
  await shot(page, 'ssh-failed').catch(() => {});
  console.error(readFileSync(join(server.home, '.fake/log'), 'utf8').slice(-2000));
  throw error;
} finally {
  for (const run of cleanup) await run();
}
console.log('Desktop over SSH check passed');

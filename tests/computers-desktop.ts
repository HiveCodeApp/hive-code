// The real desktop app against a real Hive service, over a stand-in for SSH.
// Needs Electron for this platform: HIVE_ELECTRON=/path/to/electron.
// Run `pnpm build && node scripts/desktop.mjs` first.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { _electron } from 'playwright';
import { shot } from './owner-browser.ts';

const root = mkdtempSync(join(realpathSync(tmpdir()), 'hive-desktop-live-'));
const at = (...parts: string[]) => join(root, ...parts);
const control = at('control.json');
const key = randomBytes(32).toString('base64');
const network = (down: boolean) => writeFileSync(control, JSON.stringify({ key, down, home: at('server') }));
network(false);
for (const name of ['bin', 'server', 'pc', 'Garden']) mkdirSync(at(name), { mode: 0o700 });
execFileSync('git', ['-C', at('Garden'), 'init', '--quiet']);
const tsx = createRequire(import.meta.url).resolve('tsx');
writeFileSync(
  at('bin', 'ssh'),
  `#!/bin/sh\nexec '${process.execPath}' --import '${tsx}' '${resolve(import.meta.dirname, 'fake-ssh.ts')}' '${control}' "$@"\n`,
  { mode: 0o755 },
);
async function start() {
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
      PATH: at('bin') + delimiter + process.env.PATH,
      HIVE_HOME: at('pc'),
      HIVE_PROJECT: at('Garden'),
    },
  });
  app.process().stderr?.on('data', (text) => /error/i.test(String(text)) && process.stderr.write(text));
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  return { app, page };
}
const { app, page } = await start();
try {
  await page.waitForFunction(() => !!document.querySelector('.app,.account-screen'));
  const list = await page.evaluate(() => window.hiveDesktop!.computers!.list());
  assert.equal(list.computers.length, 1);
  assert.equal(await page.evaluate(() => window.hiveDesktop!.computer), 'local');
  await shot(page, 'desktop-first');
  const check = await page.evaluate(() =>
    window.hiveDesktop!.computers!.act({ kind: 'check', address: 'owner@studio' }),
  );
  assert.ok(check.ok && check.fingerprint);
  console.log(list, check);
} finally {
  await app.close().catch(() => {});
  rmSync(root, { recursive: true, force: true });
}
console.log('Desktop computers check passed');

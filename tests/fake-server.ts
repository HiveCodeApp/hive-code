import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { TestContext } from 'node:test';
import type { Remote } from '../apps/desktop/src/remote.ts';
import { serverPackage } from '../apps/desktop/src/server-package.ts';
import { bundleServer, writeServerManifest } from '../scripts/server-files.ts';

// A Linux server in a temporary folder. Its only programs are the ones linked here, so
// nothing can reach the systemd, the services or the home of the computer running the tests.

export const checkout = resolve(import.meta.dirname, '..');
export const linux = process.platform === 'linux';

export function folder(ctx: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-server-')));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
export function program(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  // Never write through a link to a real program.
  rmSync(file, { force: true });
  writeFileSync(file, text);
  chmodSync(file, 0o755);
}

// Reads the unit as systemd would and runs its program. A program that ends by itself
// is reported as waiting for a restart.
const systemctl = String.raw`
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const home = process.env.HOME, box = path.join(home, '.fake');
fs.mkdirSync(box, { recursive: true });
const args = process.argv.slice(2);
fs.appendFileSync(path.join(box, 'calls'), args.join(' ') + '\n');
if (args.shift() !== '--user' || fs.existsSync(path.join(box, 'no-session'))) process.exit(1);
const unit = path.join(home, '.config/systemd/user/hive.service'), file = path.join(box, 'state');
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const alive = () => {
  try { return !!state.pid && !/^State:\s+Z/m.test(fs.readFileSync('/proc/' + state.pid + '/status', 'utf8')); } catch { return false; }
};
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const plain = (text) => text.replace(/\\(["\\])|%%/g, (_, c) => c ?? '%');
async function stop() {
  if (alive()) process.kill(state.pid, 'SIGTERM');
  for (let i = 0; alive() && i < 400; i++) await new Promise((done) => setTimeout(done, 25));
  if (alive()) process.kill(state.pid, 'SIGKILL');
  delete state.pid;
  save();
}
(async () => {
  const [command] = args;
  if (command === 'show') {
    if (args.includes('--property=Version')) return console.log('Version=255');
    const active = alive() ? 'active' : state.pid ? 'activating' : 'inactive';
    console.log('ActiveState=' + active + '\nSubState=' + (active === 'activating' ? 'auto-restart' : 'running') + '\nNRestarts=' + (active === 'activating' ? 1 : 0) + '\nMainPID=' + (state.pid ?? 0));
  } else if (command === 'stop' || command === 'disable') {
    if (!fs.existsSync(unit)) process.exit(5);
    await stop();
  } else if (command === 'start' || command === 'restart') {
    await stop();
    const text = fs.readFileSync(unit, 'utf8');
    const [node, script] = [.../^ExecStart=(.*)$/m.exec(text)[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => plain(m[1]));
    const env = Object.fromEntries([...text.matchAll(/^Environment="([A-Z_]+)=(.*)"$/gm)].map((m) => [m[1], plain(m[2])]));
    const log = fs.openSync(path.join(box, 'log'), 'a');
    const child = spawn(node, [script.replaceAll('$$', '$')], { cwd: home, env: { HOME: home, ...env }, detached: true, stdio: ['ignore', log, log] });
    state.pid = child.pid;
    save();
    child.unref();
  }
})();
`;

/** A stand-in for hive.mjs that answers like the service and records what it did to its home. */
const hive = (build: number, extra: string) => String.raw`
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const build = ${build};
const home = process.env.HIVE_HOME || join(homedir(), '.local/share/hive');
const service = process.env.HIVE_SERVICE === '1';
mkdirSync(home, { recursive: true, mode: 0o700 });
const access = join(home, 'access');
if (!existsSync(access)) writeFileSync(access, 'made-up-' + 'k'.repeat(24), { mode: 0o600 });
const secret = readFileSync(access, 'utf8');
appendFileSync(join(home, 'started'), build + '\n');
appendFileSync(join(homedir(), 'real-home-was-used'), service ? '' : 'check\n');
const db = new DatabaseSync(join(home, 'chats.sqlite'));
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS chats(text TEXT); PRAGMA user_version=' + build);
db.exec("INSERT INTO chats VALUES('written by " + build + "')");
${extra}
const http = createServer(async (req, res) => {
  const cookie = 'hive=' + 'a'.repeat(64);
  let body = '';
  for await (const part of req) body += part;
  const send = (status, value) => { res.writeHead(status); res.end(JSON.stringify(value)); };
  if (req.url === '/') return send(200, 'page');
  if (req.url === '/api/unlock' && JSON.parse(body) === secret) {
    res.setHeader('Set-Cookie', cookie + '; HttpOnly');
    return send(200, true);
  }
  if (req.headers.cookie !== cookie) return send(401, 'Unlock Hive');
  send(200, { host: 'x', name: 'x', api: 'api-' + build, build, service });
});
http.listen(Number(process.env.HIVE_PORT || 4317), '127.0.0.1');
process.on('SIGTERM', () => { db.close(); process.exit(0); });
`;
/** Versions that fail, and when. */
export const faults = {
  always: `console.error('Hive did not start. This build is broken.'); process.exit(1);`,
  // Only the real service fails, so the start check passes. It has changed the chats by then.
  service: `if (service) { console.error('Hive did not start. The chats are too old.'); db.close(); process.exit(1); }`,
};

let manager: Promise<string> | undefined;
/** The real service manager, bundled once for all tests of a file. */
const bundledManager = () =>
  (manager ??= (async () => {
    const out = mkdtempSync(join(tmpdir(), 'hive-manager-'));
    try {
      await bundleServer(checkout, out, 1, { service: 'scripts/service-package.ts' });
      return readFileSync(join(out, 'service.mjs'), 'utf8');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  })());

/** An app folder that carries one version. */
export async function appFolder(root: string, build: number, fault = '') {
  mkdirSync(join(root, 'web/assets'), { recursive: true });
  mkdirSync(join(root, 'server'), { recursive: true });
  writeFileSync(join(root, 'web/index.html'), '<p>' + build);
  writeFileSync(join(root, 'web/assets/empty-abcdefgh.css'), '');
  writeFileSync(join(root, 'web/assets/large-abcdefgh.js'), Buffer.alloc(300_000, 'hive ' + build));
  writeFileSync(join(root, 'server/hive.mjs'), hive(build, fault));
  writeFileSync(join(root, 'server/service.mjs'), await bundledManager());
  writeServerManifest(join(root, 'server'), join(root, 'web'), {
    api: 'api-' + build,
    build,
    version: '0.1.' + build,
  });
  return root;
}
export async function pack(ctx: TestContext, build: number, fault = '') {
  const result = await serverPackage(await appFolder(folder(ctx), build, fault));
  if (!result) throw Error('No package');
  return result;
}

export async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, 'close');
  return port;
}

const tools =
  'sh bash cat chmod cut date dirname env git gzip head id mkdir mktemp rm rmdir sed setsid sha256sum sleep tail tar timeout tr uname';

/** Set `node` to false for a server without one. */
export function fakeServer(
  ctx: TestContext,
  { node = true, base = tmpdir() }: { node?: boolean; base?: string } = {},
) {
  const home = realpathSync(mkdtempSync(join(base, 'hive-server-')));
  const bin = join(home, '.bin');
  mkdirSync(bin);
  for (const name of tools.split(' ')) {
    const found = ['/usr/bin', '/bin'].map((dir) => join(dir, name)).find((file) => existsSync(file));
    if (found) symlinkSync(found, join(bin, name));
  }
  program(join(bin, 'systemctl'), `#!${process.execPath}\n${systemctl}`);
  program(join(bin, 'loginctl'), '#!/bin/sh\ncat "$HOME/.fake/linger" 2>/dev/null || echo no\n');
  program(join(bin, 'journalctl'), '#!/bin/sh\ncat "$HOME/.fake/log"\n');
  mkdirSync(join(home, '.fake'));
  writeFileSync(join(home, '.fake/calls'), '');
  if (node) {
    mkdirSync(join(home, '.local/bin'), { recursive: true });
    symlinkSync(process.execPath, join(home, '.local/bin/node'));
  }
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: bin,
    SHELL: '/nowhere',
    XDG_RUNTIME_DIR: join(home, '.run'),
  };
  ctx.after(() => {
    spawnSync(join(bin, 'systemctl'), ['--user', 'stop', 'hive.service'], { env });
    rmSync(home, { recursive: true, force: true });
  });
  const scripts: string[] = [];
  // This computer can have its own Hive on the default port. Never ask that one anything.
  const defaultPort = freePort();
  const remote: Remote = {
    async run(script, { input, signal, timeoutMs = 30000 } = {}) {
      scripts.push(script);
      script = script.replace('|| 4317)', `|| ${await defaultPort})`);
      return new Promise((done, reject) => {
        if (signal?.aborted) return reject(Error('Stopped.'));
        const child = spawn('/bin/sh', input ? ['-c', script] : ['-s'], { env, cwd: home });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (part) => (stdout += part));
        child.stderr.on('data', (part) => (stderr += part));
        child.stdin.on('error', () => {});
        // Like a dropped connection: the server's side only sees its input end.
        const drop = () => {
          child.stdin.destroy();
          child.stdout.destroy();
          child.stderr.destroy();
          reject(Error('Stopped.'));
        };
        signal?.addEventListener('abort', drop, { once: true });
        const timer = setTimeout(drop, timeoutMs);
        child.once('close', (code) => {
          clearTimeout(timer);
          done({ ok: code === 0, code, stdout, stderr });
        });
        if (input && !Buffer.isBuffer(input)) {
          input.once('error', drop);
          input.pipe(child.stdin);
        } else child.stdin.end(input ?? script);
      });
    },
  };
  const root = join(home, '.local/share/hive-app');
  return {
    home,
    bin,
    env,
    remote,
    defaultPort,
    scripts,
    root,
    unit: join(home, '.config/systemd/user/hive.service'),
    calls: () => readFileSync(join(home, '.fake/calls'), 'utf8').split('\n'),
    systemctl: (...args: string[]) =>
      spawnSync(join(bin, 'systemctl'), ['--user', ...args], { env, encoding: 'utf8' }),
  };
}

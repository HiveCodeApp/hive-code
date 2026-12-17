import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openHome } from '../apps/server/src/runtime.ts';
import {
  chooseSettings,
  manage,
  readPath,
  readSettings,
  renderUnit,
  servicePath,
  ServiceError,
  unitWord,
  type Machine,
} from '../scripts/service.ts';

const posix = process.platform !== 'win32';
function folder(ctx: TestContext, parent = tmpdir()) {
  const root = realpathSync(mkdtempSync(join(parent, 'hive-service-')));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function program(file: string) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, 0o755);
}

test('unit words escape quotes, backslashes and specifiers, and dollars only in arguments', () => {
  assert.equal(unitWord('/plain/path'), '"/plain/path"');
  assert.equal(unitWord('/with space/50%/a"b\\c'), '"/with space/50%%/a\\"b\\\\c"');
  assert.equal(unitWord('/cost$5'), '"/cost$5"');
  assert.equal(unitWord('/cost$5/$HOME', true), '"/cost$$5/$$HOME"');
  for (const bad of ['/a\nExecStart=/bin/false', '/a\0', '/a\r', '/a\x7f'])
    assert.throws(() => unitWord(bad), ServiceError);
  for (const node of ['/a"b/node', "/a'b/node", '/a\\b/node'])
    assert.throws(() => renderUnit({ node, script: '/x', path: '/bin', settings: {} }), ServiceError);
});

test('the unit runs one program, keeps its settings and reads them back', () => {
  const settings = {
    HIVE_HOME: '/data/hive home/100%',
    HIVE_PORT: '4400',
    HIVE_PROJECT: '/work/a "quoted" \\ name',
    HIVE_PROJECTS: '/work/$all %% \\"',
  };
  const unit = renderUnit({
    node: '/opt/node 24/bin/node',
    script: '/src/$x/hive.mjs',
    path: '/a:/b %',
    settings,
  });
  assert.equal(readPath(unit), '/a:/b %');
  const lines = unit.split('\n');
  assert.ok(lines.includes('ExecStart="/opt/node 24/bin/node" "/src/$$x/hive.mjs"'));
  assert.ok(lines.includes('Environment="HIVE_SERVICE=1"'));
  assert.ok(lines.includes('Environment="PATH=/a:/b %%"'));
  assert.ok(lines.includes('Environment="HIVE_HOME=/data/hive home/100%%"'));
  assert.ok(!unit.includes('HIVE_LIMIT'));
  for (const line of [
    'Restart=always',
    'KillMode=mixed',
    'StartLimitIntervalSec=0',
    'WantedBy=default.target',
  ])
    assert.ok(lines.includes(line), line);
  assert.ok(Number(/^TimeoutStopSec=(\d+)$/m.exec(unit)![1]) >= 60);
  assert.deepEqual(readSettings(unit), settings);
});

test('systemd accepts a unit with awkward paths', (ctx) => {
  if (!posix || spawnSync('systemd-analyze', ['--version']).status !== 0)
    return ctx.skip('systemd-analyze is not available');
  const root = folder(ctx);
  // The check fails unless systemd decodes this to the program that exists.
  const node = join(root, 'nö de 50% $HOME', 'node');
  program(node);
  const verify = (text: string) => {
    const file = join(root, 'hive.service');
    writeFileSync(file, text);
    const result = spawnSync('systemd-analyze', ['--user', '--man=no', 'verify', file], {
      encoding: 'utf8',
      timeout: 30000,
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const unit = renderUnit({
    node,
    script: join(root, 'a "b" %h $x \\y/hive.mjs'),
    path: '/usr/bin:/odd %h "dir"',
    settings: { HIVE_HOME: join(root, 'st%ate'), HIVE_PORT: '4400' },
  });
  const good = verify(unit);
  if (/Failed to (?:initialize|connect|create)/i.test(good.output)) return ctx.skip('no user manager');
  assert.equal(good.status, 0, good.output);
  // Older versions warn about the two newer restart settings.
  assert.doesNotMatch(good.output.replace(/.*Restart(?:Steps|MaxDelaySec).*/g, ''), /hive\.service/);
  assert.notEqual(verify(unit.replace('50%%', '50')).status, 0);
});

test('settings are absolute, kept between installs and can be cleared', (ctx) => {
  const root = folder(ctx);
  const previous = { HIVE_HOME: '/kept', HIVE_PORT: '4400' };
  const env = { HIVE_PORT: '', HIVE_PROJECTS: '~/code', HIVE_PROJECT: root };
  if (posix)
    assert.deepEqual(chooseSettings(env, previous, '/home/owner'), {
      HIVE_HOME: '/kept',
      HIVE_PROJECTS: '/home/owner/code',
      HIVE_PROJECT: root,
    });
  for (const bad of [{ HIVE_PORT: '80' }, { HIVE_LIMIT: '99' }, { HIVE_PROJECT: join(root, 'gone') }])
    assert.throws(() => chooseSettings(bad, {}, root), ServiceError);
});

test('the service path keeps tool folders and drops temporary ones', { skip: !posix }, (ctx) => {
  // servicePath treats /tmp as temporary, wherever TMPDIR points.
  const root = folder(ctx, '/tmp');
  const checkout = join(root, 'checkout');
  const bin = join(root, '.local/bin');
  mkdirSync(join(checkout, 'node_modules/.bin'), { recursive: true });
  mkdirSync(bin, { recursive: true });
  const fnm = join(root, 'fnm_multishells/1_2/bin');
  mkdirSync(fnm, { recursive: true });
  const path = [
    fnm,
    join(checkout, 'node_modules/.bin'),
    '',
    'relative',
    root,
    '/usr/bin/',
    '/usr/bin',
    '/gone',
  ];
  const dirs = servicePath(path.join(':'), '/usr/bin/node', root, checkout).split(':');
  assert.equal(dirs[0], '/usr/bin');
  assert.ok(dirs.includes(bin));
  assert.equal(new Set(dirs).size, dirs.length);
  for (const dropped of ['', 'relative', '/gone', fnm, root, join(checkout, 'node_modules/.bin')])
    assert.ok(!dirs.includes(dropped), dropped);
});

/** A computer whose service manager only records what it was asked. */
function computer(ctx: TestContext, changes: Partial<Machine> = {}) {
  const home = folder(ctx);
  const checkout = join(home, 'check out');
  const web = join(checkout, 'apps/web/dist');
  mkdirSync(web, { recursive: true });
  for (const name of ['index', 'phone', 'arcade']) writeFileSync(join(web, name + '.html'), '');
  for (const name of ['claude', 'git']) program(join(home, '.local/bin', name));
  const calls: string[] = [];
  const said: string[] = [];
  const state = { active: 'inactive', linger: 'no', builds: 0 };
  const machine: Machine = {
    platform: 'linux',
    booted: true,
    home,
    user: 'owner',
    env: { PATH: '/usr/bin' },
    node: '/usr/bin/node',
    checkout,
    run(command, args) {
      const call = [command, ...args].join(' ');
      calls.push(call);
      if (/ restart /.test(call)) state.active = 'active';
      if (/ disable /.test(call)) state.active = 'inactive';
      if (command === 'loginctl') return { ok: true, output: state.linger };
      return { ok: true, output: `ActiveState=${state.active}\nNRestarts=0\nMainPID=7` };
    },
    build: async () => {
      state.builds++;
    },
    free: async () => true,
    answers: async () => true,
    wait: async () => {},
    print: (line) => said.push(line),
    warn: (line) => said.push(line),
    ...changes,
  };
  const unit = join(home, '.config/systemd/user/hive.service');
  return { machine, calls, said, state, unit, home };
}

test('install, update, status and uninstall touch only the unit', { skip: !posix }, async (ctx) => {
  const c = computer(ctx);
  const data = join(c.home, '.local/share/hive');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'access'), 'a-very-private-access-key');
  c.machine.env.HIVE_PORT = '4400';
  await manage(['install', '--dry-run'], c.machine);
  assert.match(
    c.said[0],
    /^ExecStart="\/usr\/bin\/node" ".*\/check out\/release\/service\/current\/hive\.mjs"$/m,
  );
  assert.deepEqual([c.calls.length, c.state.builds, existsSync(c.unit)], [0, 0, false]);
  await manage(['install'], c.machine);
  const changes = () => c.calls.splice(0).filter((call) => !/ show|loginctl/.test(call));
  assert.deepEqual(changes(), [
    'systemctl --user daemon-reload',
    'systemctl --user enable hive.service',
    'systemctl --user restart hive.service',
  ]);
  assert.ok(c.said.some((line) => line.includes('loginctl enable-linger')));
  // An update from a shell without the setting keeps the port.
  c.said.length = 0;
  c.state.linger = 'yes';
  delete c.machine.env.HIVE_PORT;
  c.machine.free = async () => false;
  await manage(['install'], c.machine);
  assert.match(readFileSync(c.unit, 'utf8'), /HIVE_PORT=4400/);
  await manage(['status'], c.machine);
  assert.ok(c.said.some((line) => line.includes('http://127.0.0.1:4400')));
  assert.ok(c.said.includes('Access key file: ' + join(data, 'access')));
  assert.ok(!c.said.some((line) => /enable-linger|very-private/.test(line)));
  changes();
  await manage(['uninstall'], c.machine);
  assert.deepEqual(changes(), [
    'systemctl --user disable --now hive.service',
    'systemctl --user daemon-reload',
  ]);
  assert.ok(!existsSync(c.unit));
  assert.ok(existsSync(join(data, 'access')));
  await manage(['uninstall'], c.machine);
  assert.deepEqual(changes(), []);
});

test('install refuses with a reason and changes nothing', { skip: !posix }, async (ctx) => {
  const refuses = async (changes: Partial<Machine>, pattern: RegExp, prepare?: (home: string) => void) => {
    const c = computer(ctx, changes);
    prepare?.(c.home);
    const before = existsSync(c.unit) && readFileSync(c.unit, 'utf8');
    await assert.rejects(manage(['install'], c.machine), (error: Error) => {
      assert.ok(error instanceof ServiceError, String(error));
      assert.match(error.message, pattern);
      return true;
    });
    assert.equal(existsSync(c.unit) && readFileSync(c.unit, 'utf8'), before);
    assert.equal(c.state.builds, 0);
    assert.ok(!c.calls.some((call) => /restart|enable|reload/.test(call)));
  };
  await refuses({ platform: 'darwin' }, /needs Linux/);
  await refuses({ booted: false }, /doesn’t run systemd/);
  await refuses({ run: () => ({ ok: false, output: '' }) }, /user session/);
  await refuses({ free: async () => false }, /4317 is already in use/);
  await refuses({}, /pnpm build/, (home) => rmSync(join(home, 'check out/apps/web/dist/index.html')));
  await refuses({}, /Recover.*before-update/, (home) => {
    mkdirSync(join(home, '.local/share/hive/before-update.restore'), { recursive: true });
  });
  await refuses({}, /won’t touch it/, (home) => {
    mkdirSync(join(home, '.config/systemd/user'), { recursive: true });
    writeFileSync(join(home, '.config/systemd/user/hive.service'), '[Service]\nExecStart=/bin/other\n');
  });
  // The desktop app is installing over SSH.
  const programs = (home: string) => join(home, '.local/share/hive-app');
  let other: DatabaseSync | undefined;
  await refuses({}, /already being installed/, (home) => {
    mkdirSync(programs(home), { recursive: true });
    other = new DatabaseSync(join(programs(home), 'lock.sqlite'));
    other.exec('BEGIN EXCLUSIVE');
  });
  other?.close();
  const c = computer(ctx, { answers: async () => false });
  await assert.rejects(manage(['install'], c.machine), /didn’t start.*journalctl/);
  await assert.rejects(manage(['install', '--now'], c.machine), ServiceError);
});

test('a host that cannot start says why in one line', async (ctx) => {
  const root = folder(ctx);
  const main = fileURLToPath(new URL('../apps/server/src/main.ts', import.meta.url));
  const start = (env: NodeJS.ProcessEnv) => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', main], {
      // No provider tools on this path, so startup only offers the demo.
      env: { SystemRoot: process.env.SystemRoot, HOME: root, USERPROFILE: root, PATH: root, ...env },
      encoding: 'utf8',
      timeout: 30000,
    });
    const said = result.stderr.split('\n').filter((line) => line && !/Warning|--trace-warnings/.test(line));
    assert.equal(result.status, 1, result.stderr);
    assert.equal(said.length, 1, result.stderr);
    return said[0];
  };
  const state = join(root, 'state');
  const busy = createServer().listen(0, '127.0.0.1');
  ctx.after(() => busy.close());
  await once(busy, 'listening');
  const address = busy.address();
  assert.ok(address && typeof address !== 'string');
  const env = { HIVE_HOME: state, HIVE_PORT: String(address.port), HIVE_SERVICE: '1' };
  assert.match(start(env), /Port \d+ is already in use/);
  assert.match(start({ ...env, HIVE_PORT: '80' }), /HIVE_PORT must be/);
  assert.match(start({ ...env, HIVE_PROJECT: join(root, 'gone') }), /cannot find or read/);
  const home = openHome(state);
  try {
    assert.match(start(env), /already has a running service/);
  } finally {
    home.close();
  }
});

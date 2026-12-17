import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import {
  inspectServer,
  installServer,
  shellWord,
  type SetupProgress,
  type SetupResult,
} from '../apps/desktop/src/server-setup.ts';
import { readPath, readSettings, renderUnit } from '../scripts/service-manager.ts';
import { appFolder, fakeServer, faults, freePort, linux, pack, program } from './fake-server.ts';

const options = { skip: !linux };
const key = 'made-up-' + 'k'.repeat(24);
type Server = ReturnType<typeof fakeServer>;

/** A unit as another Hive install left it, so each test has its own port. */
async function unitFor(server: Server, script = join(server.home, 'gone/hive.mjs'), settings = {}) {
  const port = await freePort();
  mkdirSync(join(server.unit, '..'), { recursive: true });
  writeFileSync(
    server.unit,
    renderUnit({
      node: process.execPath,
      script,
      path: '/usr/bin:/bin',
      settings: { HIVE_PORT: String(port), ...settings },
    }),
  );
  return port;
}
const versions = (server: Server) =>
  existsSync(server.root) ? readdirSync(server.root).filter((name) => !name.startsWith('lock.sqlite')) : [];
function good(result: SetupResult) {
  assert.ok(result.ok, JSON.stringify(result));
  return result;
}
function bad(result: SetupResult) {
  assert.ok(!result.ok);
  return result.reason;
}
const chats = (home: string, name = 'chats.sqlite') => {
  const db = new DatabaseSync(join(home, name));
  try {
    return {
      version: db.prepare('PRAGMA user_version').get()!.user_version,
      rows: db
        .prepare('SELECT text FROM chats')
        .all()
        .map((row) => row.text),
    };
  } finally {
    db.close();
  }
};
async function ready(server: Server) {
  const state = await inspectServer(server.remote);
  assert.ok(state.state === 'ready', JSON.stringify(state));
  return state;
}

test('shell words keep every character', options, async (ctx) => {
  const server = fakeServer(ctx);
  const odd = 'a\'b "c" $HOME `id` \\ \\n * ;\n&& #é';
  const { stdout } = await server.remote.run(`printf %s ${shellWord(odd)}`);
  assert.equal(stdout, odd);
  assert.throws(() => shellWord('a\0b'));
});

test('Hive is installed, updated and found again', options, async (ctx) => {
  const server = fakeServer(ctx);
  const port = await unitFor(server);
  const before = await inspectServer(server.remote);
  assert.ok(before.state === 'problem' && before.problem === 'stopped' && before.installable);

  const seen: SetupProgress[] = [];
  const result = good(await installServer(server.remote, await pack(ctx, 1), (step) => seen.push(step)));
  const home = join(server.home, '.local/share/hive');
  assert.deepEqual([result.port, result.home], [port, home]);
  assert.equal(result.linger?.command, 'loginctl enable-linger');
  assert.equal(result.warnings.length, 1, 'neither claude nor codex');
  assert.deepEqual(
    [...new Set(seen.map((step) => step.phase))],
    ['looking', 'uploading', 'testing', 'switching'],
  );
  assert.deepEqual(
    seen.filter((step) => !step.cancelable).map((step) => step.phase),
    ['switching'],
  );
  assert.deepEqual(await ready(server), { state: 'ready', port, access: key, home, managed: true });
  // The start check had a home of its own, which is gone.
  assert.equal(readFileSync(join(home, 'started'), 'utf8'), '1\n');
  assert.equal(readFileSync(join(server.home, 'real-home-was-used'), 'utf8'), '');

  writeFileSync(join(server.home, '.fake/linger'), 'yes');
  program(join(server.home, '.local/bin/claude'), '#!/bin/sh\n');
  const first = readlinkSync(join(server.root, 'current'));
  assert.match(first, /^0\.1\.1-[0-9a-f]{12}$/);
  for (const build of [2, 3]) {
    const updated = good(await installServer(server.remote, await pack(ctx, build)));
    assert.deepEqual([updated.linger, updated.warnings], [undefined, []]);
  }
  // Only this version, the one before and its copy of the chats are kept.
  const names = versions(server);
  assert.equal(names.length, 3, names.join());
  assert.ok(!names.includes(first));
  assert.match(readlinkSync(join(server.root, 'current')), /^0\.1\.3-/);
  assert.equal(chats(home).version, 3);
  assert.deepEqual(chats(join(home, 'before-update')), {
    version: 2,
    rows: ['written by 1', 'written by 2'],
  });
  assert.ok(!existsSync(join(home, 'before-update.next')));

  // The same version again changes nothing it would need to undo, and an older app can't go back.
  good(await installServer(server.remote, await pack(ctx, 3)));
  assert.equal(versions(server).length, 3);
  assert.match(
    bad(await installServer(server.remote, await pack(ctx, 2))),
    /already has a newer Hive \(build 3\)/,
  );
  await ready(server);
  // No script ever carries the access key.
  assert.ok(server.scripts.every((script) => !script.includes(key)));
});

test('it takes over from a checkout and keeps settings with odd characters', options, async (ctx) => {
  // Folders under /tmp are dropped from the service's path.
  const server = fakeServer(ctx, { base: '/var/tmp' });
  const app = await appFolder(join(server.home, 'check $out 50%'), 1);
  writeFileSync(join(app, 'server/manifest.json'), '');
  const home = join(server.home, 'st%ate "a" \\b $HOME é');
  const tools = join(server.home, 'old tools');
  mkdirSync(tools);
  const port = await unitFor(server, join(app, 'server/hive.mjs'), { HIVE_HOME: home, HIVE_LIMIT: '3' });
  const old = readFileSync(server.unit, 'utf8').replace('PATH=/usr/bin', `PATH=${tools}:/usr/bin`);
  writeFileSync(server.unit, old);
  server.systemctl('start', 'hive.service');
  assert.equal((await ready(server)).home, home);

  // A version that only fails as the service: the checkout runs again with its chats as they were.
  assert.match(
    bad(await installServer(server.remote, await pack(ctx, 2, faults.service))),
    /previous version is running again\. Hive did not start\. The chats are too old\.$/,
  );
  assert.equal(readFileSync(server.unit, 'utf8'), old);
  assert.deepEqual(versions(server), []);
  assert.deepEqual(await ready(server), { state: 'ready', port, access: key, home, managed: true });
  server.systemctl('stop', 'hive.service');
  assert.deepEqual(chats(home), { version: 1, rows: ['written by 1', 'written by 1'] });
  server.systemctl('start', 'hive.service');

  good(await installServer(server.remote, await pack(ctx, 2)));
  const unit = readFileSync(server.unit, 'utf8');
  assert.deepEqual(readSettings(unit), { HIVE_HOME: home, HIVE_PORT: String(port), HIVE_LIMIT: '3' });
  assert.ok(readPath(unit).split(':').includes(tools));
  assert.match(unit, /^ExecStart=.*\/hive-app\/current\/hive\.mjs"$/m);
  assert.equal((await ready(server)).home, home);
});

test('a version that fails leaves the running one alone', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  good(await installServer(server.remote, await pack(ctx, 1)));
  const current = readlinkSync(join(server.root, 'current'));
  const pid = () => /MainPID=(\d+)/.exec(server.systemctl('show', 'hive.service').stdout)![1];
  const running = pid();
  assert.match(
    bad(await installServer(server.remote, await pack(ctx, 2, faults.always))),
    /start check on the server, so nothing was changed\. Hive did not start\. This build is broken\.$/,
  );
  assert.equal(pid(), running);
  // This one passes the check and fails afterwards.
  assert.match(
    bad(await installServer(server.remote, await pack(ctx, 2, faults.service))),
    /previous version is running again/,
  );
  assert.equal(readlinkSync(join(server.root, 'current')), current);
  assert.deepEqual(versions(server).sort(), [current, 'current']);
  const { home } = await ready(server);
  assert.equal(chats(home).version, 1);
});

// Save a real SQLite pair when stopping, after the installer has estimated disk space.
// The last committed row is only in the WAL. No open connection owns the copied pair.
const ledger = 'workspaces/ownership.sqlite';
const saveOnStop = `
import { copyFileSync } from 'node:fs';
if (service) process.on('SIGTERM', () => {
  db.exec("PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO chats VALUES('saved on stop')");
  mkdirSync(join(home, 'workspaces'), { recursive: true });
  for (const suffix of ['', '-wal'])
    copyFileSync(join(home, 'chats.sqlite' + suffix), join(home, '${ledger}' + suffix));
});`;

const failedMigration = (fault: string) => `
import { renameSync } from 'node:fs';
if (service) {
  const file = join(home, '${ledger}');
  writeFileSync(file, 'new database');
  writeFileSync(file + '-wal', 'new log');
  writeFileSync(join(home, 'created.sqlite'), 'created during migration');
  ${fault}
}
${faults.service}`;

test('rollback restores a database created at shutdown with its final WAL commit', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  const { home } = good(await installServer(server.remote, await pack(ctx, 1, saveOnStop)));
  const next = await pack(ctx, 2, failedMigration("writeFileSync(file + '-shm', 'stale index')"));
  assert.match(bad(await installServer(server.remote, next)), /previous version is running again/);
  assert.ok(!existsSync(join(home, 'before-update.restore')));
  assert.ok(!existsSync(join(home, ledger + '-shm')));
  assert.ok(!existsSync(join(home, 'created.sqlite')));
  assert.equal(
    readFileSync(join(home, 'before-update/created/created.sqlite'), 'utf8'),
    'created during migration',
  );
  const expected = { version: 1, rows: ['written by 1', 'saved on stop'] };
  assert.deepEqual(chats(home, ledger), expected);
  assert.deepEqual(chats(join(home, 'before-update'), ledger), expected);
});

for (const [where, fault] of [
  ['staging a missing WAL', `renameSync(join(home, 'before-update', '${ledger}-wal'), file + '.saved')`],
  ['moving an invalid shared-memory index', "mkdirSync(file + '-shm')"],
]) {
  test(`rollback stops safely when ${where}`, options, async (ctx) => {
    const server = fakeServer(ctx);
    await unitFor(server);
    const { home } = good(await installServer(server.remote, await pack(ctx, 1, saveOnStop)));
    const next = await pack(ctx, 2, failedMigration(fault));
    const reason = bad(await installServer(server.remote, next));
    assert.match(reason, /stopped.*could not be put back.*before-update/);
    assert.deepEqual(chats(home), { version: 2, rows: ['written by 1', 'saved on stop', 'written by 2'] });
    assert.equal(readFileSync(join(home, ledger), 'utf8'), 'new database');
    assert.equal(readFileSync(join(home, ledger + '-wal'), 'utf8'), 'new log');
    assert.equal(readFileSync(join(home, 'created.sqlite'), 'utf8'), 'created during migration');
    assert.ok(existsSync(join(home, 'before-update.restore')));
    assert.equal(chats(join(home, 'before-update')).version, 1);
    assert.match(readlinkSync(join(server.root, 'current')), /^0\.1\.2-/);
    assert.ok(server.calls().includes('--user disable hive.service'));
    assert.match(bad(await installServer(server.remote, await pack(ctx, 3))), /Recover.*before-update/);
    assert.equal(readFileSync(join(home, 'started'), 'utf8'), '1\n2\n');
    assert.equal(chats(join(home, 'before-update')).version, 1);
  });
}

test('a failed backup keeps the prior copy and leaves the old release selected', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  const { home } = good(await installServer(server.remote, await pack(ctx, 1)));
  const current = readlinkSync(join(server.root, 'current'));
  const backup = join(home, 'before-update');
  mkdirSync(backup);
  writeFileSync(join(backup, 'chats.sqlite'), 'previous copy');
  writeFileSync(join(home, 'blocked.sqlite'), 'database');
  mkdirSync(join(home, 'blocked.sqlite-wal'));
  assert.match(bad(await installServer(server.remote, await pack(ctx, 2))), /could not be copied/);
  assert.equal(readFileSync(join(backup, 'chats.sqlite'), 'utf8'), 'previous copy');
  assert.equal(readlinkSync(join(server.root, 'current')), current);
  assert.ok(!existsSync(join(home, 'before-update.restore')));
  assert.ok(server.calls().includes('--user start hive.service'));
});

test('a switch never changes files or restarts after an unconfirmed stop', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  const { home } = good(await installServer(server.remote, await pack(ctx, 1)));
  const ctl = join(server.bin, 'systemctl');
  renameSync(ctl, ctl + '.cjs');
  program(
    ctl,
    `#!/bin/sh
if [ "$2" = stop ] && [ -f "$HOME/.fake/ignore" ]; then
  rm "$HOME/.fake/ignore"
  exit 0
fi
if [ "$2" = stop ] && [ -f "$HOME/.fake/refuse" ]; then
  rm "$HOME/.fake/refuse"
  exit 1
fi
exec "$0.cjs" "$@"
`,
  );
  // An acknowledged stop still leaves the original process running.
  writeFileSync(join(server.home, '.fake/ignore'), '');
  assert.match(bad(await installServer(server.remote, await pack(ctx, 2))), /systemd could not stop/);
  assert.match(readlinkSync(join(server.root, 'current')), /^0\.1\.1-/);
  assert.ok(!server.calls().includes('--user start hive.service'));
  // This time the original stops, but the failed replacement cannot be stopped.
  const fault = "if (service) writeFileSync(join(homedir(), '.fake/refuse'), '');" + faults.service;
  const reason = bad(await installServer(server.remote, await pack(ctx, 2, fault)));
  assert.match(reason, /could not be stopped safely.*No rollback.*before-update/);
  assert.match(readlinkSync(join(server.root, 'current')), /^0\.1\.2-/);
  assert.equal(chats(home).version, 2);
  assert.equal(chats(join(home, 'before-update')).version, 1);
  assert.equal(readFileSync(join(home, 'started'), 'utf8'), '1\n2\n');
  assert.ok(!server.calls().includes('--user disable hive.service'));
});

test('a failed first install leaves nothing running', options, async (ctx) => {
  const server = fakeServer(ctx);
  const port = await server.defaultPort;
  const { run } = server.remote;
  const other: typeof server.remote = {
    run: (script, rest) => run(script.replace('HIVE_TOOL_PATH=', `HIVE_PORT=${port} HIVE_TOOL_PATH=`), rest),
  };
  const before = await inspectServer(server.remote);
  assert.ok(before.state === 'problem' && before.problem === 'not-installed');
  assert.match(
    bad(await installServer(other, await pack(ctx, 1, faults.service))),
    /Nothing was left running\. Hive did not start\./,
  );
  assert.ok(!existsSync(server.unit));
  assert.deepEqual(versions(server), []);
  assert.equal(good(await installServer(other, await pack(ctx, 2))).port, port);
  assert.equal((await ready(server)).port, port);
});

test('a Hive that runs without the service can be used but not updated', options, async (ctx) => {
  const server = fakeServer(ctx);
  const app = await appFolder(join(server.home, 'app'), 1);
  const port = await server.defaultPort;
  const env = { HOME: server.home, HIVE_PORT: String(port) };
  const hive = spawn(process.execPath, [join(app, 'server/hive.mjs')], { env, stdio: 'ignore' });
  ctx.after(() => hive.kill('SIGKILL'));
  for (let i = 0; i < 100; i++) {
    if ((await inspectServer(server.remote)).state === 'ready') break;
    await new Promise((done) => setTimeout(done, 50));
  }
  const state = await ready(server);
  assert.deepEqual([state.managed, state.port], [false, port]);
  assert.match(bad(await installServer(server.remote, await pack(ctx, 2))), /not as a service/);
  // Another home's key doesn't open it, so this home has no Hive yet.
  writeFileSync(join(state.home, 'access'), 'another-key-' + 'x'.repeat(24));
  const other = await inspectServer(server.remote);
  assert.ok(other.state === 'problem' && other.problem === 'not-installed');
});

test('the manager works from its own folder without the app', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  const { home } = good(await installServer(server.remote, await pack(ctx, 1)));
  const port = await freePort();
  const run = async (command: string) => {
    const script = `${command.replace('service', `node "$HOME/.local/share/hive-app/current/service.mjs"`)} 2>&1`;
    const result = await server.remote.run(`PATH=$HOME/.local/bin:$PATH\n${script}`);
    assert.ok(!result.stdout.includes(key));
    return result;
  };
  assert.match(
    (await run(`HIVE_PORT=${port} service install`)).stdout,
    new RegExp(`127\\.0\\.0\\.1:${port}\n`),
  );
  assert.equal((await ready(server)).port, port);
  assert.equal(versions(server).length, 2);
  assert.match((await run('service status')).stdout, /Hive is running since/);
  const wrong = await run('HIVE_PORT=80 service install');
  assert.deepEqual([wrong.ok, wrong.stdout.split('\n').length], [false, 2]);
  assert.match((await run('service uninstall')).stdout, /Removed the Hive service/);
  assert.deepEqual([existsSync(server.unit), existsSync(server.root)], [false, false]);
  assert.ok(existsSync(join(home, 'chats.sqlite')));
});

test('damaged and interrupted uploads are removed', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  const whole = await pack(ctx, 1);
  const parts: Buffer[] = [];
  for await (const part of whole.open()) parts.push(part as Buffer);
  const archive = Buffer.concat(parts);
  const cut = { ...whole, open: () => Readable.from([archive.subarray(0, archive.length / 2)]) };
  assert.match(bad(await installServer(server.remote, cut)), /didn’t arrive complete/);
  assert.deepEqual(versions(server), []);
  assert.match(
    bad(await installServer(server.remote, { ...whole, manager: '0'.repeat(64) })),
    /didn’t arrive complete/,
  );
  assert.deepEqual(versions(server), []);

  // Any other changed file is found by the manager, before the version is started.
  const { run } = server.remote;
  const changed: typeof server.remote = {
    async run(script, rest) {
      const result = await run(script, rest);
      const stage = versions(server).find((name) => name.startsWith('incoming-'));
      if (rest?.input && stage) writeFileSync(join(server.root, stage, 'web/index.html'), 'changed');
      return result;
    },
  };
  assert.match(bad(await installServer(changed, whole)), /incomplete or damaged/);
  assert.deepEqual(versions(server), []);
  assert.ok(!existsSync(join(server.home, '.local/share/hive')));
});

test('an install can be stopped until the switch, and not after it', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  const next = await pack(ctx, 1);
  for (const phase of ['looking', 'uploading', 'testing'] as const) {
    const stop = new AbortController();
    const result = await installServer(
      server.remote,
      next,
      (step) => step.phase === phase && setTimeout(() => stop.abort(), 30),
      stop.signal,
    );
    assert.deepEqual(result, {
      ok: false,
      reason: 'Stopped. Nothing was changed on the server.',
      canceled: true,
    });
    assert.ok(!server.calls().some((call) => /start|stop|enable|reload/.test(call)), phase);
  }
  const stop = new AbortController();
  good(
    await installServer(
      server.remote,
      next,
      (step) => step.phase === 'switching' && stop.abort(),
      stop.signal,
    ),
  );
  await ready(server);
});

test('a switch finishes when the connection drops', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  good(await installServer(server.remote, await pack(ctx, 1)));
  const { run } = server.remote;
  const dropped: typeof server.remote = {
    run: (script, rest) =>
      run(script, script.includes('--checked') ? { signal: AbortSignal.timeout(400) } : rest),
  };
  const reason = bad(await installServer(dropped, await pack(ctx, 2)));
  assert.match(reason, /lost while Hive was being replaced/);
  for (let i = 0; i < 100 && server.calls().filter((call) => / restart /.test(call)).length < 2; i++)
    await new Promise((done) => setTimeout(done, 100));
  await ready(server);
  assert.match(readlinkSync(join(server.root, 'current')), /^0\.1\.2-/);
});

test('only one of two installs at once switches', options, async (ctx) => {
  const server = fakeServer(ctx);
  await unitFor(server);
  const next = await pack(ctx, 1);
  // Another computer's install, stopped right at its switch.
  mkdirSync(server.root, { recursive: true });
  const other = new DatabaseSync(join(server.root, 'lock.sqlite'));
  other.exec('BEGIN EXCLUSIVE');
  assert.match(bad(await installServer(server.remote, next)), /already being installed or updated/);
  assert.deepEqual(versions(server), []);
  other.close();
  const both = await Promise.all([installServer(server.remote, next), installServer(server.remote, next)]);
  assert.ok(
    both.some((result) => result.ok),
    JSON.stringify(both),
  );
  for (const result of both) if (!result.ok) assert.match(result.reason, /already being installed/);
  await ready(server);
  assert.equal(versions(server).length, 2, versions(server).join());
});

test('a noisy login shell finds the tools and can’t break the answer', options, async (ctx) => {
  const server = fakeServer(ctx, { node: false, base: '/var/tmp' });
  const nvm = join(server.home, '.nvm/versions/node/v24.99.0/bin');
  const late = join(server.home, 'set by bashrc');
  mkdirSync(nvm, { recursive: true });
  symlinkSync(process.execPath, join(nvm, 'node'));
  for (const name of ['claude', 'codex']) program(join(late, name), '#!/bin/sh\n');
  // It prints, reads input, leaves a program behind that keeps the output open, and fails.
  writeFileSync(
    join(server.home, '.bash_profile'),
    `echo 'Welcome! {"port":1}'; printf 'hive-path:/wrong\\nno newline'
read -r answer; sleep 60 &
export PATH="${late}:$PATH"; PS1='> '; false\n`,
  );
  server.env.SHELL = '/bin/bash';
  const port = await unitFor(server);
  const { run } = server.remote;
  const noisy: typeof server.remote = {
    async run(script, rest) {
      const result = await run(script, rest);
      return { ...result, stdout: 'Last login\nhive-0:{}\n' + result.stdout + 'bye', code: 1, ok: false };
    },
  };
  const result = good(await installServer(noisy, await pack(ctx, 1)));
  assert.deepEqual(result.warnings, []);
  assert.equal(readPath(readFileSync(server.unit, 'utf8')).split(':')[0], late);
  const state = await inspectServer(noisy);
  assert.ok(state.state === 'ready' && state.port === port);
});

test('each problem has its own reason', options, async (ctx) => {
  const reasonOf = async (server: Server) => {
    const state = await inspectServer(server.remote);
    assert.ok(state.state === 'problem', JSON.stringify(state));
    assert.ok(state.reason.length > 20);
    return state;
  };
  const server = fakeServer(ctx, { node: false });
  const none = await reasonOf(server);
  assert.deepEqual([none.problem, none.version, none.installable], ['no-node', undefined, false]);
  for (const version of ['v18.19.1', 'v24.3.0']) {
    program(join(server.home, '.volta/bin/node'), `#!/bin/sh\necho ${version}\n`);
    const old = await reasonOf(server);
    assert.deepEqual([old.problem, old.version], ['no-node', version.slice(1)]);
    assert.match(old.reason, /24\.15 or newer.*has (?:18\.19\.1|24\.3\.0)/);
  }
  assert.match(bad(await installServer(server.remote, await pack(ctx, 1))), /Node 24\.15 or newer/);
  assert.ok(!existsSync(server.root));

  symlinkSync(process.execPath, join(server.bin, 'node'));
  renameSync(join(server.bin, 'git'), join(server.bin, 'git-away'));
  assert.equal((await reasonOf(server)).problem, 'no-git');
  mkdirSync(join(server.unit, '..'), { recursive: true });
  writeFileSync(server.unit, '[Service]\nExecStart=/bin/other\n');
  assert.equal((await reasonOf(server)).problem, 'other-unit');
  writeFileSync(join(server.home, '.fake/no-session'), '');
  assert.equal((await reasonOf(server)).problem, 'no-systemd');
  program(join(server.bin, 'uname'), '#!/bin/sh\necho Darwin\n');
  assert.equal((await reasonOf(server)).problem, 'not-linux');
});

test('an unreadable answer never shows what the server sent', async () => {
  const answers = [
    '',
    key,
    'x'.repeat(300_000),
    (mark: string) => `\n${mark}{"port":1,"access":"${key}"}\n`,
    (mark: string) => `\n${mark}{"port":4317,"access":"${key}`,
    (mark: string) => `\n${mark}${JSON.stringify({ problem: key })}\n`,
    (mark: string) => `\n${mark}"${'x'.repeat(70_000)}"\n`,
  ];
  for (const answer of answers) {
    const state = await inspectServer({
      async run(script) {
        const mark = /mark='(hive-[0-9a-f]{32}:)'/.exec(script)![1];
        return { ok: true, code: 0, stdout: typeof answer === 'string' ? answer : answer(mark), stderr: key };
      },
    });
    assert.ok(state.state === 'problem' && state.problem === 'unreadable');
    assert.ok(!JSON.stringify(state).includes(key));
  }
  const failing = {
    run: async () => {
      throw Error(key);
    },
  };
  assert.ok(!JSON.stringify(await installServer(failing, {} as never)).includes(key));
});

test('a service that doesn’t answer, or keeps stopping, is not ready', options, async (ctx) => {
  const server = fakeServer(ctx);
  const app = join(server.home, 'app.mjs');
  const port = await unitFor(server, app);
  writeFileSync(app, 'setInterval(() => {}, 1000)');
  server.systemctl('start', 'hive.service');
  const silent = await inspectServer(server.remote);
  assert.ok(silent.state === 'problem' && silent.problem === 'not-answering');
  writeFileSync(app, 'process.exit(1)');
  server.systemctl('restart', 'hive.service');
  await new Promise((done) => setTimeout(done, 500));
  const failing = await inspectServer(server.remote);
  assert.ok(failing.state === 'problem' && failing.problem === 'failing');
  server.systemctl('stop', 'hive.service');
  // Something else took the port while Hive was stopped.
  const busy = createServer().listen(port, '127.0.0.1');
  ctx.after(() => busy.close());
  await once(busy, 'listening');
  assert.match(bad(await installServer(server.remote, await pack(ctx, 1))), /isn’t the Hive service/);
});

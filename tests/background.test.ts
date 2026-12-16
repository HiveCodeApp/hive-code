import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { background } from '../apps/desktop/src/background.ts';
import type { Thread } from '../packages/contracts/src/index.ts';

const off = { keepRunning: false, notifications: false };
const alerts = { keepRunning: false, notifications: true };

function fixture(ctx: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-background-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  const messages: string[] = [];
  let clock = 0;
  const open = () =>
    background(
      root,
      (message) => messages.push(message),
      () => clock,
    );
  return {
    root,
    file: join(root, 'background.json'),
    messages,
    open,
    app: open(),
    advance(ms = 30_000) {
      clock += ms;
    },
  };
}

function thread(status: Thread['status'], id = 'private-id'): Thread {
  return {
    id,
    status,
    title: 'private title',
    accountId: 'private account',
    provider: 'demo',
    created: 0,
    updated: 0,
    messages: [{ id: 'message', at: 0, role: 'user', text: 'private prompt' }],
    queue: [],
    children: [],
    reason: 'private reason',
    approval: status === 'approval' ? { id: 'private request', text: 'private command' } : undefined,
  };
}

test('background choices opt in independently and survive reopening the desktop', (ctx) => {
  const { root, file, open, app } = fixture(ctx);
  assert.deepEqual(app.settings(), off);
  assert.deepEqual(readdirSync(root), []);
  const tray = { ...off, keepRunning: true };
  const saved = app.save(tray);
  saved.notifications = true;
  tray.keepRunning = false;
  app.settings().keepRunning = false;
  assert.deepEqual(app.settings(), { ...off, keepRunning: true });
  assert.deepEqual(open().settings(), app.settings());
  app.save(alerts);
  assert.deepEqual(open().settings(), alerts);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), alerts);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  app.save(off);
  assert.deepEqual(open().settings(), off);
  assert.deepEqual(readdirSync(root), ['background.json']);
});

test('invalid files keep opt-ins off and failed saves preserve active choices', (ctx) => {
  const { root, file, app, open } = fixture(ctx);
  app.save(alerts);
  for (const bad of [null, true, {}, { ...off, extra: true }, { ...off, keepRunning: 'yes' }]) {
    assert.throws(() => app.save(bad), /Invalid background settings/);
    assert.deepEqual(app.settings(), alerts);
    assert.deepEqual(open().settings(), alerts);
  }
  for (const raw of ['{', '{"notifications":true}', JSON.stringify(alerts).padEnd(512, ' ')]) {
    writeFileSync(file, raw);
    assert.deepEqual(open().settings(), off);
  }
  if (process.platform !== 'win32') {
    writeFileSync(file, JSON.stringify(alerts));
    chmodSync(file, 0o644);
    assert.deepEqual(open().settings(), off);
  }
  rmSync(file);
  mkdirSync(file);
  assert.deepEqual(open().settings(), off);
  assert.throws(() => app.save(off), /Could not save background settings/);
  assert.deepEqual(app.settings(), alerts);
  assert.deepEqual(readdirSync(root), ['background.json']);
});

test('startup, project switches, focused and disabled observations never replay old requests', (ctx) => {
  const { app, messages } = fixture(ctx);
  const waiting = [thread('approval')];
  app.save(alerts);
  app.observe(waiting, false);
  app.observe(waiting, false);
  app.observe([thread('failed')], true);
  app.observe([thread('failed')], false);
  app.save({ ...off, keepRunning: true });
  app.observe([thread('interrupted')], false);
  app.save(alerts);
  app.observe([thread('interrupted')], false);
  app.reset();
  app.observe([thread('blocked', 'another-project')], false);
  assert.deepEqual(messages, []);
  app.observe(waiting, false);
  assert.deepEqual(messages, ['A thread needs your approval.']);
});

test('only new attention states notify and messages contain no project, account or command text', (ctx) => {
  const { app, messages, advance } = fixture(ctx);
  app.save(alerts);
  app.observe([], false);
  const job = thread('approval');
  app.observe([job], false);
  advance();
  job.updated++;
  job.approval!.text = 'different private text';
  app.observe([job], false);
  job.approval!.id = 'new private request';
  app.observe([job], false);
  for (const status of ['blocked', 'failed', 'interrupted'] as const) {
    advance();
    job.status = status;
    app.observe([job], false);
    advance();
    app.observe([job], false);
  }
  assert.deepEqual(messages, [
    'A thread needs your approval.',
    'A thread needs your approval.',
    'A thread paused at a usage limit.',
    'A thread failed. Open Hive to review it.',
    'A thread was interrupted. Open Hive to review it.',
  ]);
});

test('successful scheduled work, stops, retired jobs and missing approvals are quiet', (ctx) => {
  const { app, messages } = fixture(ctx);
  app.save(alerts);
  app.observe([], false);
  for (const status of ['sleeping', 'queued', 'running', 'waiting', 'idle', 'stopped'] as const) {
    app.observe([{ ...thread(status), schedule: { at: 400, prompt: 'private scheduled job' } }], false);
  }
  app.observe(
    [
      { ...thread('approval'), approval: undefined },
      { ...thread('failed', 'b'), retired: true },
    ],
    false,
  );
  assert.deepEqual(messages, []);
});

test('bursts produce one alert and only unresolved, unseen changes survive the quiet period', (ctx) => {
  const { app, messages, advance } = fixture(ctx);
  const burst = Array.from({ length: 32 }, (_, index) => thread('approval', String(index)));
  app.save(alerts);
  app.observe([], false);
  app.observe(burst, false);
  app.observe([...burst, thread('failed')], false);
  advance(29_999);
  app.observe([...burst, thread('blocked', 'new')], false);
  assert.deepEqual(messages, ['Several threads need your attention.']);
  advance(1);
  app.observe([...burst, thread('blocked', 'new')], false);
  assert.equal(messages[1], 'A thread paused at a usage limit.');
  app.observe([thread('approval')], false);
  app.observe([thread('approval')], true);
  advance();
  app.observe([thread('approval')], false);
  assert.equal(messages.length, 2);
});

test('a throwing notification callback is contained and never retried for an unchanged issue', (ctx) => {
  const { root } = fixture(ctx);
  let calls = 0;
  let clock = 0;
  const app = background(
    root,
    () => {
      calls++;
      throw Error('Notifications unavailable');
    },
    () => clock,
  );
  app.save(alerts);
  app.observe([], false);
  app.observe([thread('failed')], false);
  app.observe([thread('approval')], false);
  app.save(off);
  app.save(alerts);
  clock += 30_000;
  app.observe([thread('approval')], false);
  assert.equal(calls, 1);
  app.observe([thread('failed')], false);
  assert.equal(calls, 2);
});

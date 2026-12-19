import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { serve } from '../apps/server/src/server.ts';
import type { Command } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';

const minute = 60_000;

function project(ctx: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-settle-'));
  const settings = { since: null as number | null, minutes: 5 };
  let now = minute;
  const open = () =>
    new Engine({
      cwd,
      db: join(cwd, 'project.sqlite'),
      available: ['demo'],
      now: () => now,
      autoSettle: () => settings,
      blocked: () => null,
      run: async ({ emit, prompt, approve }) => {
        if (prompt === 'approval') await approve('Continue?');
        if (prompt === 'error') throw Error('Simulated failure');
        emit({
          type: 'text',
          text: prompt.startsWith('HIVE_GOAL') ? 'HIVE_GOAL: BLOCKED Needs input' : 'Done',
        });
      },
    });
  let engine = open();
  ctx.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const send = (command: Command) => engine.command(randomUUID(), command);
  return {
    settings,
    send,
    create: (prompt: string) => send({ kind: 'create', provider: 'demo', prompt }),
    thread: (id: string) => engine.list.find((t) => t.id === id)!,
    async tick(elapsed = 0) {
      now += elapsed;
      engine.tick();
      await flush();
    },
    async restart() {
      await engine.close();
      engine = open();
    },
  };
}

test('auto-settle starts at the final reply and keeps its deadline across rename and restart', async (ctx) => {
  const p = project(ctx);
  const old = p.create('Before opt-in');
  await p.tick();
  p.settings.since = minute;
  const id = p.create('First request');
  p.send({ kind: 'send', id, prompt: 'Follow-up', mode: 'queue' });
  await p.tick();
  assert.equal(p.thread(id).status, 'queued');
  await p.tick(6 * minute);
  assert.equal(p.thread(id).status, 'idle');
  assert.ok(!p.thread(id).settled);
  await p.tick(4 * minute);
  p.send({ kind: 'rename', id, title: 'Renamed' });
  const messages = structuredClone(p.thread(id).messages);
  await p.restart();
  await p.tick(minute - 1);
  assert.ok(!p.thread(id).settled);
  await p.tick(1);
  assert.equal(p.thread(id).settled, true);
  assert.deepEqual(p.thread(id).messages, messages);
  assert.ok(!p.thread(old).settled);
  await p.restart();
  assert.equal(p.thread(id).settled, true);
  p.send({ kind: 'settle', id, settled: false });
  await p.tick(10 * minute);
  assert.equal(p.thread(id).settled, false);
  p.send({ kind: 'send', id, mode: 'queue', prompt: 'Again' });
  await p.tick();
  await p.tick(5 * minute);
  assert.equal(p.thread(id).settled, true);
});

test('a follow-up resets the delay and an explicit return cancels it', async (ctx) => {
  const p = project(ctx);
  p.settings.since = minute;
  const id = p.create('First');
  const kept = p.create('Keep working');
  await p.tick();
  await p.tick(4 * minute);
  p.send({ kind: 'send', id, mode: 'queue', prompt: 'Next' });
  p.send({ kind: 'settle', id: kept, settled: true });
  p.send({ kind: 'settle', id: kept, settled: false });
  await p.tick();
  await p.tick(minute);
  assert.ok(!p.thread(id).settled);
  assert.equal(p.thread(kept).settled, false);
  // A shorter delay applies to the time already spent waiting.
  p.settings.minutes = 1;
  await p.tick();
  assert.equal(p.thread(id).settled, true);
  assert.equal(p.thread(kept).settled, false);
});

test('switching off cancels timers even if the project was closed when the setting changed', async (ctx) => {
  const p = project(ctx);
  p.settings.since = minute;
  const id = p.create('Disable');
  await p.tick();
  p.settings.since = null;
  await p.tick(5 * minute);
  assert.ok(!p.thread(id).settled);
  p.settings.since = 6 * minute;
  p.settings.minutes = 1;
  await p.restart();
  await p.tick(10 * minute);
  assert.ok(!p.thread(id).settled);
  p.send({ kind: 'send', id, mode: 'queue', prompt: 'Finish' });
  await p.tick();
  await p.tick(minute);
  assert.equal(p.thread(id).settled, true);
});

test('the lead stays in Working until it has its review verdict', async (ctx) => {
  const p = project(ctx);
  p.settings.since = minute;
  p.settings.minutes = 0;
  const id = p.send({
    kind: 'create',
    provider: 'demo',
    prompt: 'Review this',
    chatMode: 'review',
    reviewers: [{ provider: 'demo', focus: 'Check it' }],
  });
  await p.tick();
  assert.equal(p.thread(id).status, 'waiting');
  await p.tick();
  assert.ok(!p.thread(id).settled);
  await p.tick();
  assert.ok(p.thread(id).messages.at(-1)?.verdict);
  assert.equal(p.thread(id).settled, true);
});

test('immediate settling only moves successful finishes, including the last queued reply', async (ctx) => {
  const p = project(ctx);
  p.settings.since = minute;
  p.settings.minutes = 0;
  const done = p.create('Ready');
  const queued = p.create('Queued');
  p.send({ kind: 'send', id: queued, mode: 'queue', prompt: 'Last' });
  const approval = p.create('approval');
  const failed = p.create('error');
  const goal = p.send({ kind: 'create', provider: 'demo', prompt: 'Goal', chatMode: 'persistent' });
  const scheduled = p.send({
    kind: 'create',
    provider: 'demo',
    prompt: 'Later',
    at: minute * 2,
    interval: 'hourly',
  });
  const cancelled = p.create('Cancelled');
  p.send({ kind: 'deleteQueued', id: cancelled, item: p.thread(cancelled).queue[0].id });
  await p.tick();
  assert.equal(p.thread(done).settled, true);
  assert.ok(!p.thread(queued).settled);
  p.send({ kind: 'send', id: done, mode: 'queue', prompt: 'approval' });
  assert.ok(!p.thread(done).settled);
  await p.tick(2 * minute);
  assert.equal(p.thread(queued).settled, true);
  assert.equal(p.thread(approval).status, 'approval');
  assert.equal(p.thread(failed).status, 'failed');
  assert.equal(p.thread(goal).goalPaused, true);
  assert.ok(p.thread(scheduled).schedule);
  for (const id of [done, approval, failed, goal, scheduled, cancelled]) assert.ok(!p.thread(id).settled);
});

test('auto-settle is an authenticated, validated machine preference that defaults to off', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-settle-api-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  async function open() {
    const app = await serve({
      cwd: root,
      accountRoot: root,
      db: ':memory:',
      available: ['demo'],
      port: 0,
      limit: 1,
      discover: async () => {
        throw Error('Offline fixture');
      },
    });
    const origin = app.origin;
    const cookie = 'hive=' + app.createSession();
    return {
      close: app.close,
      read: async () =>
        (await (await fetch(origin + '/api/state', { headers: { cookie } })).json()).autoSettle,
      save: async (body: unknown, auth = true) =>
        (
          await fetch(origin + '/api/auto-settle', {
            method: 'POST',
            headers: { origin, cookie: auth ? cookie : '', 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status,
    };
  }
  const initial = await open();
  const next = { enabled: true, minutes: 0 };
  try {
    assert.deepEqual(await initial.read(), { enabled: false, minutes: 5 });
    assert.equal(await initial.save(next, false), 401);
    assert.equal(await initial.save(next), 200);
    assert.equal(await initial.save({ ...next, minutes: -1 }), 400);
    assert.equal(await initial.save({ ...next, enabled: 'yes' }), 400);
    assert.equal(await initial.save({ ...next, since: 0 }), 400);
    assert.deepEqual(await initial.read(), next);
  } finally {
    await initial.close();
  }
  const reopened = await open();
  try {
    assert.deepEqual(await reopened.read(), next);
  } finally {
    await reopened.close();
  }
  writeFileSync(join(root, 'auto-settle.json'), 'broken');
  const invalid = await open();
  try {
    assert.deepEqual(await invalid.read(), { enabled: false, minutes: 5 });
  } finally {
    await invalid.close();
  }
});

test('a chat returned to Working during its turn settles when that turn finishes', async (ctx) => {
  const p = project(ctx);
  p.settings.since = minute;
  p.settings.minutes = 0;
  const id = p.create('approval');
  await p.tick();
  const approval = p.thread(id).approval!.id;
  p.send({ kind: 'settle', id, settled: true });
  p.send({ kind: 'settle', id, settled: false });
  assert.equal(p.thread(id).settled, false);
  p.send({ kind: 'decide', id, approval, accept: true });
  await p.tick();
  await p.tick();
  assert.equal(p.thread(id).status, 'idle');
  // The explicit return lasts until the next activity, which is this finished turn.
  assert.equal(p.thread(id).settled, true);
});

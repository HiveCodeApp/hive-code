import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { command, type Command } from '../packages/contracts/src/index.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

async function team(ctx: TestContext, scheduled = false) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-worker-permissions-'));
  const calls: AdapterInput[] = [];
  const steers: string[] = [];
  let ask = true;
  const open = () =>
    new Engine({
      db: join(dir, 'project.sqlite'),
      cwd: dir,
      available: ['codex', 'claude'],
      blocked: () => null,
      now: () => 1000,
      autoTitles: () => false,
      permission: () => (ask ? 'ask' : 'auto'),
      run: async (input) => {
        calls.push(input);
        if (calls.length === 1) {
          input.onSteer(async (prompt) => {
            steers.push(prompt);
          });
          await input.approve('Edit the parser?');
          if (input.signal.aborted) return;
        }
        input.emit({ type: 'text', text: 'Checked.' });
      },
    });
  let engine = open();
  ctx.after(async () => {
    await engine.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const send = (body: Command) => engine.command(randomUUID(), command.parse(body));
  const tick = async () => {
    engine.tick();
    await settle();
  };
  const lead = send({
    kind: 'create',
    provider: 'codex',
    prompt: 'Check the parser.',
    chatMode: scheduled ? 'swarm' : 'zerg',
    reviewers: [{ provider: 'claude', focus: 'Parser' }],
    ...(scheduled && { at: 1000 }),
  });
  // Scheduled work was saved under Ask before the machine changed to Auto.
  // Unscheduled work starts in Ask, then the machine changes during approval.
  if (scheduled) ask = false;
  await tick();
  ask = false;
  const worker = () => engine.list.find((t) => t.parent === lead)!;
  const id = worker().id;
  assert.equal(worker().status, 'approval');
  assert.equal(calls[0].permission, 'ask');
  const db = new DatabaseSync(join(dir, 'project.sqlite'), { readOnly: true });
  try {
    assert.ok(Number(db.prepare('PRAGMA user_version').get()!.user_version) >= 9);
  } finally {
    db.close();
  }
  return {
    send,
    tick,
    calls,
    steers,
    worker,
    id,
    broadcast: () => send({ kind: 'broadcast', id: lead, targets: [id], prompt: 'Check escapes.' }),
    permission: (mode: 'ask' | 'auto') => engine.setTurnPermission(id, worker().active!.id, mode),
    teamMode: (mode: 'ask' | 'auto') => engine.setThreadPermission(lead, mode),
    restart: async () => {
      await engine.close();
      engine = open();
    },
  };
}

test('a scheduled All agents round keeps Ask for queued messages through a restart', async (ctx) => {
  const h = await team(ctx, true);
  const approval = h.worker().approval!.id;
  h.broadcast();
  h.send({ kind: 'send', id: h.id, mode: 'queue', prompt: 'Check whitespace.' });
  assert.equal(h.worker().approval!.id, approval);
  h.send({ kind: 'decide', id: h.id, approval, accept: false });
  await settle();
  await h.restart();
  await h.tick();
  await h.tick();
  await h.tick();
  assert.match(h.calls[1].prompt, /Check escapes/);
  assert.match(h.calls[2].prompt, /Check whitespace/);
  assert.deepEqual(
    h.calls.map(({ provider, permission }) => [provider, permission]),
    [
      ['claude', 'ask'],
      ['claude', 'ask'],
      ['claude', 'ask'],
      ['codex', 'ask'],
    ],
  );
  // Changing the default leaves a running team in the mode it started in. Changing the team does not.
  h.send({ kind: 'send', id: h.id, mode: 'queue', prompt: 'A new task.' });
  await h.tick();
  assert.equal(h.calls[4].permission, 'ask');
  h.teamMode('auto');
  h.send({ kind: 'send', id: h.id, mode: 'queue', prompt: 'Another task.' });
  await h.tick();
  assert.equal(h.calls[5].permission, 'auto', 'the previous round has ended');
});

test('an interrupted worker keeps Ask on retry, team messages and direct follow-ups', async (ctx) => {
  const h = await team(ctx);
  const approval = h.worker().approval!.id;
  h.broadcast();
  h.send({ kind: 'send', id: h.id, mode: 'queue', prompt: 'One more example.' });
  await h.restart();
  await h.tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.worker().status, 'interrupted');
  assert.throws(() => h.send({ kind: 'decide', id: h.id, approval, accept: true }), /expired/);
  h.send({ kind: 'retry', id: h.id });
  await h.tick();
  await h.tick();
  await h.tick();
  assert.match(h.calls[2].prompt, /Check escapes/);
  assert.match(h.calls[3].prompt, /One more example/);
  assert.deepEqual(
    h.calls.map((call) => call.permission),
    ['ask', 'ask', 'ask', 'ask'],
  );
});

test('steering cannot bypass the queued team message’s Ask restriction', async (ctx) => {
  const h = await team(ctx);
  h.broadcast();
  const item = h.worker().queue[0].id;
  const turn = h.worker().active!.id;
  const steer = () => h.send({ kind: 'steerQueued', id: h.id, turn, item });
  await h.permission('auto');
  assert.throws(steer, /Ask/);
  assert.equal(h.worker().queue[0].id, item);
  assert.deepEqual(h.steers, []);
  await h.permission('ask');
  steer();
  await settle();
  assert.deepEqual(h.steers, ['Team message: Check escapes.']);
  assert.equal(h.worker().queue.length, 0);
  assert.equal(h.worker().status, 'approval');
});

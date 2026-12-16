import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { command } from '../packages/contracts/src/index.ts';
import type { Adapter } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { ProviderError } from '../packages/providers/src/types.ts';

const hour = 3_600_000;
const first = Date.UTC(2026, 11, 15, 22);
const prompt = 'Inspect the current build.';

function fixture(ctx: TestContext, ...actions: Adapter[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-quiet-'));
  const accountId = randomUUID();
  let now = first - hour;
  const calls: string[] = [];
  const open = () =>
    new Engine({
      db: join(cwd, 'project.sqlite'),
      cwd,
      available: ['codex'],
      connected: (_, id) => id === accountId,
      autoTitles: () => false,
      blocked: () => null,
      now: () => now,
      run: async (input) => {
        calls.push(input.prompt);
        // The default action succeeds without emitting anything.
        await actions.shift()?.(input);
      },
    });
  let engine = open();
  ctx.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const send = (body: unknown) => engine.command(randomUUID(), command.parse(body));
  const thread = () => engine.list[0];
  return {
    calls,
    send,
    thread,
    create: (settings: object = {}) =>
      send({ kind: 'create', provider: 'codex', accountId, prompt, at: first, ...settings }),
    async tick(hours = 0) {
      now = first + hours * hour;
      engine.tick();
      await flush();
    },
    async restart(update = false) {
      if (update) {
        engine.setDraining(true);
        await engine.closeForUpdate();
      } else await engine.close();
      engine = open();
    },
  };
}

test('empty scheduled checks settle without losing the schedule, prompt or provider session', async (t) => {
  const h = fixture(t, async ({ emit }) => {
    emit({ type: 'session', text: 'first-session' });
    emit({ type: 'text', text: ' \n\t ' });
  });
  const id = h.create({ interval: 'hourly', runs: 2, chatMode: 'normal' });
  await h.tick();
  assert.equal(h.thread().status, 'idle');
  assert.equal(h.thread().settled, true);
  assert.equal(h.thread().schedule?.at, first + hour);
  assert.equal(h.thread().schedule?.remaining, 1);
  const messages = structuredClone(h.thread().messages);
  await h.restart();
  assert.equal(h.thread().id, id);
  assert.equal(h.thread().settled, true);
  assert.equal(h.thread().session, 'first-session');
  assert.deepEqual(h.thread().messages, messages);
  await h.tick(5);
  assert.equal(h.thread().settled, true);
  assert.equal(h.thread().schedule, undefined);
  assert.deepEqual(
    h
      .thread()
      .messages.filter((m) => m.role === 'user')
      .map((m) => m.text),
    [prompt, prompt],
  );
  await h.tick(6);
  assert.equal(h.calls.length, 2);
  h.send({ kind: 'send', mode: 'queue', id, prompt: 'Check a second branch.' });
  await h.tick(6);
  assert.equal(h.thread().status, 'idle');
  assert.ok(!h.thread().settled, 'an empty manual follow-up still belongs in Working');
});

for (const type of ['text', 'status'] as const) {
  test('a scheduled ' + type + ' returns to Working and the next empty check cannot hide it', async (t) => {
    const text = type === 'text' ? 'No changes.' : 'Ran the test command.';
    const h = fixture(
      t,
      async () => {},
      async ({ emit }) => emit({ type, text }),
    );
    h.create({ interval: 'hourly' });
    await h.tick();
    assert.equal(h.thread().settled, true);
    await h.tick(1);
    assert.ok(!h.thread().settled);
    await h.restart();
    await h.tick(2);
    assert.equal(h.thread().status, 'idle');
    assert.ok(!h.thread().settled);
    assert.ok(h.thread().messages.some((m) => m.text === text));
    assert.equal(h.calls.length, 3);
  });
}

function hold() {
  let finish: () => void;
  const steers: string[] = [];
  const run: Adapter = async ({ signal, onSteer }) => {
    onSteer(async (text) => {
      steers.push(text);
    });
    await new Promise<void>((resolve) => {
      finish = resolve;
      signal.addEventListener('abort', () => resolve(), { once: true });
    });
  };
  return { run, steers, release: () => finish() };
}

for (const action of ['move to Working', 'steer', 'queue'] as const) {
  test(action + ' during a scheduled check keeps the thread visible', async (t) => {
    const turn = hold();
    const h = fixture(t, turn.run);
    const id = h.create();
    await h.tick();
    assert.equal(h.thread().status, 'running');
    if (action === 'move to Working') {
      h.send({ kind: 'settle', id, settled: true });
      h.send({ kind: 'settle', id, settled: false });
    } else {
      h.send({ kind: 'send', id, mode: action, prompt: 'Check dependencies too.' });
      await flush();
    }
    turn.release();
    await flush();
    assert.ok(!h.thread().settled);
    if (action === 'steer') assert.deepEqual(turn.steers, ['Check dependencies too.']);
    if (action === 'queue') {
      assert.equal(h.thread().status, 'queued');
      await h.tick();
      assert.equal(h.calls.length, 2);
    }
    assert.equal(h.thread().status, 'idle');
    assert.ok(!h.thread().settled);
  });
}

for (const cause of ['quota', 'failure'] as const) {
  test('empty success after ' + cause + ' recovery stays in Working', async (t) => {
    const h = fixture(t, async () => {
      if (cause === 'quota') throw new ProviderError('quota', 'Usage limit reached', 'codex');
      throw Error('Provider failed');
    });
    const id = h.create();
    await h.tick();
    assert.equal(h.thread().status, cause === 'quota' ? 'blocked' : 'failed');
    assert.ok(!h.thread().settled);
    await h.restart();
    h.send({ kind: cause === 'quota' ? 'resume' : 'retry', id });
    await h.tick();
    assert.equal(h.calls.length, 2);
    assert.equal(h.thread().status, 'idle');
    assert.ok(!h.thread().settled);
  });
}

test('an answered approval keeps an otherwise empty check visible', async (t) => {
  const h = fixture(t, async ({ approve }) => {
    await approve('Inspect the change?');
  });
  const id = h.create();
  await h.tick();
  assert.equal(h.thread().status, 'approval');
  h.send({ kind: 'decide', id, approval: h.thread().approval!.id, accept: false });
  await flush();
  assert.equal(h.thread().status, 'idle');
  assert.ok(!h.thread().settled);
});

test('an empty update continuation stays in Working', async (t) => {
  const turn = hold();
  const h = fixture(t, turn.run);
  h.create();
  await h.tick();
  assert.equal(h.thread().status, 'running');
  await h.restart(true);
  assert.ok(h.thread().queue[0].continuation);
  await h.tick();
  assert.equal(h.calls.length, 2);
  assert.equal(h.thread().status, 'idle');
  assert.ok(!h.thread().settled);
});

test('removing a queued follow-up does not erase the interaction with the live check', async (t) => {
  const turn = hold();
  const h = fixture(t, turn.run);
  const id = h.create();
  await h.tick();
  h.send({ kind: 'send', id, mode: 'queue', prompt: 'Check the dependencies too.' });
  h.send({ kind: 'deleteQueued', id, item: h.thread().queue[0].id });
  turn.release();
  await flush();
  assert.equal(h.thread().status, 'idle');
  assert.ok(!h.thread().settled);
  assert.equal(h.calls.length, 1);
});

test('a first empty one-time check settles but a first ordinary chat stays in Working', async (t) => {
  const manual = fixture(t);
  manual.create({ at: undefined });
  await manual.tick();
  assert.equal(manual.thread().status, 'idle');
  assert.ok(!manual.thread().settled);
  const scheduled = fixture(t);
  scheduled.create();
  await scheduled.tick();
  assert.equal(scheduled.thread().status, 'idle');
  assert.equal(scheduled.thread().settled, true);
  assert.equal(scheduled.thread().schedule, undefined);
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import type { Command, Provider } from '../packages/contracts/src/index.ts';
import type { Adapter, AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

const start = Date.UTC(2026, 10, 11, 12);
const day = 86400000;
function fixture(t: TestContext, run: Adapter) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-usage-'));
  let now = start;
  const open = () =>
    new Engine({
      db: join(cwd, 'project.sqlite'),
      cwd,
      available: ['codex', 'claude', 'demo'],
      blocked: () => null,
      run,
      now: () => now,
    });
  let engine = open();
  t.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  return {
    get engine() {
      return engine;
    },
    advance: (ms: number) => (now += ms),
    async restart() {
      await engine.close();
      engine = open();
    },
    async dispatch(command: Command, key: string = randomUUID()) {
      const id = engine.command(key, command);
      engine.tick();
      await settle();
      return id;
    },
  };
}
const create = (accountId: string, provider: Provider = 'codex'): Command => ({
  kind: 'create',
  prompt: 'Hello',
  accountId,
  provider,
});

test('usage accumulates cumulative turn deltas once, including across receipt replay and restart', async (t) => {
  let oldEmit: AdapterInput['emit'] | undefined;
  const h = fixture(t, async ({ emit }) => {
    oldEmit = emit;
    emit({ type: 'text', text: 'Hi' });
    emit({ type: 'usage', input: 40, output: 1, cached: 10 });
    emit({ type: 'usage', input: 40, output: 1, cached: 10 });
    emit({ type: 'usage', input: 36, output: 0, cached: 9 });
    emit({ type: 'usage', output: 6 });
    emit({ type: 'text', text: ' there' });
  });
  const account = randomUUID(),
    key = randomUUID();
  const id = await h.dispatch(create(account), key);
  oldEmit!({ type: 'usage', input: 2000 });
  const daily = { date: '2026-11-11', input: 40, output: 6, cached: 10, turns: 1 };
  assert.deepEqual(h.engine.usage, [{ accountId: account, provider: 'codex', days: [daily], windows: [] }]);
  assert.equal(h.engine.list[0].messages.at(-1)?.text, 'Hi there');
  await h.restart();
  assert.equal(await h.dispatch(create(account), key), id);
  assert.deepEqual(h.engine.usage[0].days, [daily]);
  await h.dispatch({ kind: 'send', mode: 'queue', prompt: 'more', id });
  assert.deepEqual(h.engine.usage[0].days, [{ ...daily, input: 80, output: 12, cached: 20, turns: 2 }]);
});

test('cache writes and their retention split survive cumulative readings, multiple turns and restart', async (t) => {
  const accountId = randomUUID();
  const model = 'claude-fable-5-2';
  const h = fixture(t, async ({ emit }) => {
    emit({ type: 'usage', input: 40, cached: 20, cacheWrite: 12, cacheWrite1h: 4 });
    emit({ type: 'usage', input: 40, cached: 20, cacheWrite: 12, cacheWrite1h: 4 });
    emit({ type: 'usage', input: 50, output: 5, cached: 25, cacheWrite: 15, cacheWrite1h: 6 });
    emit({ type: 'usage', input: 50, output: 5, cached: 25, cacheWrite: 40, cacheWrite1h: 39 });
  });
  for (let i = 0; i < 2; i++)
    await h.dispatch({ kind: 'create', provider: 'claude', accountId, model, prompt: 'Hi' });
  await h.restart();
  const totals = { input: 100, output: 10, cached: 50, cacheWrite: 30, cacheWrite1h: 12, turns: 2 };
  assert.deepEqual(h.engine.usage[0].days, [
    { date: '2026-11-11', ...totals, models: [{ model, ...totals }] },
  ]);
});

test('model totals follow measured increments and count a rerouted turn only once', async (t) => {
  const accountId = randomUUID();
  let turn = 0;
  const h = fixture(t, async ({ emit }) => {
    if (turn++ === 0) {
      emit({ type: 'usage', model: 'initial', input: 10, output: 1, cached: 5 });
      emit({ type: 'usage', model: 'initial', input: 10, output: 1, cached: 5 });
      emit({ type: 'usage', model: 'other', input: 35, output: 3, cached: 15 });
    } else if (turn === 2) {
      emit({ type: 'usage', input: 6, output: 1 });
    } else {
      emit({ type: 'usage', model: 'sk-' + 'a'.repeat(32), input: 12 });
    }
  });
  for (const model of ['alias', 'other', undefined])
    await h.dispatch({ kind: 'create', provider: 'codex', prompt: 'Hi', accountId, model });
  await h.restart();
  assert.deepEqual(h.engine.usage[0].days, [
    {
      date: '2026-11-11',
      turns: 3,
      input: 53,
      output: 4,
      cached: 15,
      models: [
        { model: 'initial', turns: 1, input: 10, output: 1, cached: 5 },
        { model: 'other', turns: 1, input: 31, output: 3, cached: 10 },
      ],
    },
  ]);
});

test('quota, retry and account change retain the original account’s measured usage and last windows', async (t) => {
  let attempt = 0;
  const h = fixture(t, async ({ emit }) => {
    if (!attempt++) {
      emit({
        type: 'usage',
        windows: [
          { label: '5h', usedPercent: 80 },
          { label: '7d', usedPercent: 43 },
        ],
      });
      emit({
        type: 'usage',
        windows: [{ label: '5h', usedPercent: 100, resetsAt: start + 60000, status: 'rejected' }],
        input: 9,
      });
      throw Object.assign(Error('Quota exceeded'), { kind: 'quota' });
    }
    emit({ type: 'usage', input: 20, output: 4 });
    throw Error('Turn failed');
  });
  const a = randomUUID(),
    b = randomUUID();
  const id = await h.dispatch(create(a));
  assert.equal(h.engine.list[0].status, 'blocked');
  await h.restart();
  h.advance(day);
  await h.dispatch({ kind: 'resume', id, accountId: b, provider: 'claude' });
  assert.equal(h.engine.list[0].status, 'failed');
  const first = h.engine.usage.find((r) => r.accountId === a)!;
  assert.deepEqual(first.windows, [
    { label: '5h', usedPercent: 100, resetsAt: start + 60000, status: 'rejected', updatedAt: start },
    { label: '7d', usedPercent: 43, updatedAt: start },
  ]);
  assert.equal(first.days[0].input, 9);
  assert.deepEqual(h.engine.usage.find((r) => r.accountId === b)?.days, [
    { date: '2026-11-12', input: 20, output: 4, cached: 0, turns: 1 },
  ]);
  h.advance(29 * day);
  assert.deepEqual(
    h.engine.usage.map((r) => r.accountId),
    [b],
  );
  await h.dispatch({ kind: 'retry', id });
  await h.restart();
  assert.deepEqual(
    h.engine.usage[0].days.map((d) => d.date),
    ['2026-11-12', '2026-12-11'],
  );
});

test('same-provider quota recovery honors the selected profile even when the model is unchanged', async (t) => {
  const first = randomUUID(),
    second = randomUUID();
  const calls: Array<[string | undefined, string | undefined, string | undefined]> = [];
  const h = fixture(t, async ({ accountId, sessionId, model, emit }) => {
    calls.push([accountId, sessionId, model]);
    if (accountId === first) {
      emit({ type: 'session', text: 'first-session' });
      throw Object.assign(Error('Quota exceeded'), { kind: 'quota' });
    }
    emit({ type: 'session', text: 'second-session' });
    emit({ type: 'text', text: 'Finished' });
  });
  const id = await h.dispatch({
    kind: 'create',
    prompt: 'Check schedule',
    accountId: first,
    provider: 'codex',
    model: 'test-model',
  });
  assert.equal(h.engine.list[0].status, 'blocked');
  await h.restart();
  h.advance(day);
  h.engine.tick();
  assert.equal(calls.length, 1);
  const key = randomUUID();
  const resume: Command = { kind: 'resume', id, provider: 'codex', accountId: second, model: 'test-model' };
  await h.dispatch(resume, key);
  await h.restart();
  await h.dispatch(resume, key);
  assert.deepEqual(calls, [
    [first, undefined, 'test-model'],
    [second, undefined, 'test-model'],
  ]);
  assert.equal(h.engine.list[0].accountId, second);
  assert.equal(h.engine.list[0].session, 'second-session');
  assert.equal(h.engine.list[0].messages.filter((m) => m.role === 'user').length, 1);
  assert.equal(h.engine.list[0].status, 'idle');
});

test('measurements persist before an interrupted turn ends and stale callbacks cannot add tokens', async (t) => {
  const h = fixture(t, async ({ emit, approve }) => {
    emit({ type: 'usage', input: 12, output: 1 });
    await approve('wait');
    emit({ type: 'usage', input: 500, output: 50 });
  });
  await h.dispatch(create(randomUUID()));
  assert.equal(h.engine.list[0].status, 'approval');
  await h.restart();
  assert.equal(h.engine.list[0].status, 'interrupted');
  assert.equal(h.engine.usage[0].days[0].input, 12);
});

test('limits-only reports are bounded, omit provider prose and do not invent token counts', async (t) => {
  const h = fixture(t, async ({ emit }) => {
    for (let i = 0; i < 22; i++)
      emit({ type: 'usage', windows: [{ label: 'bucket ' + i, usedPercent: 25 }] });
    emit({
      type: 'usage',
      input: -1,
      output: NaN,
      windows: [
        { label: 'Private Message!', usedPercent: 7 },
        { label: 'No data', usedPercent: 101, status: 'Unexpected provider text' },
        { label: '5h', status: 'allowed_warning', resetsAt: start + 60000 },
      ],
    });
  });
  await h.dispatch({ kind: 'create', provider: 'demo', prompt: 'demo' });
  assert.equal(h.engine.usage.length, 0);
  await h.dispatch(create(randomUUID(), 'claude'));
  const [record] = h.engine.usage;
  assert.deepEqual(record.days, []);
  assert.equal(record.windows.length, 16);
  assert.deepEqual(record.windows[0], {
    label: '5h',
    status: 'allowed_warning',
    resetsAt: start + 60000,
    updatedAt: start,
  });
  assert.doesNotMatch(JSON.stringify(record), /Private|Unexpected|No data/);
});

for (const change of ['account', 'notes', 'remove'] as const) {
  test('quota retry does not carry project notes across a change to ' + change, async (t) => {
    const prompts: string[] = [];
    const h = fixture(t, async ({ prompt }) => {
      prompts.push(prompt);
      if (prompts.length === 1) throw Object.assign(Error('Quota exceeded'), { kind: 'quota' });
    });
    h.engine.saveProjectContext({ enabled: true, notes: 'Private playbook', version: 0 });
    const id = await h.dispatch(create(randomUUID()));
    assert.ok(prompts[0].includes('Private playbook'));
    await h.restart();
    if (change === 'notes')
      h.engine.saveProjectContext({ enabled: true, notes: 'Changed playbook', version: 1 });
    if (change === 'remove') {
      const item = h.engine.list[0].queue[0].id;
      await h.dispatch({ kind: 'deleteQueued', id, item });
      await h.dispatch({ kind: 'send', id, mode: 'queue', prompt: 'Another task' });
    }
    await h.dispatch(
      change === 'account'
        ? { kind: 'resume', id, provider: 'codex', accountId: randomUUID() }
        : { kind: 'resume', id },
    );
    assert.equal(prompts.length, 2);
    assert.doesNotMatch(prompts[1], /playbook/);
  });
}

test('sleep until reset binds the rejected turn and retries once after a restart', async (t) => {
  const account = randomUUID();
  const at = start + 60000;
  let calls = 0;
  const h = fixture(t, async ({ emit, accountId }) => {
    calls++;
    assert.equal(accountId, account);
    emit({ type: 'usage', windows: [{ label: '5h', status: 'rejected', resetsAt: at }] });
    throw Object.assign(Error('Usage limit'), { kind: 'quota' });
  });
  const id = await h.dispatch(create(account));
  const thread = () => h.engine.list[0];
  const action = { kind: 'sleepUntilReset', id, item: thread().queue[0].id, at } as const;
  assert.throws(() => h.engine.command(randomUUID(), { ...action, at: at + 1 }));
  assert.throws(() => h.engine.command(randomUUID(), { ...action, item: randomUUID() }));
  const key = randomUUID();
  await h.dispatch(action, key);
  assert.equal(thread().status, 'sleeping');
  assert.throws(() => h.engine.command(randomUUID(), { kind: 'configure', id, accountId: randomUUID() }));
  await h.restart();
  h.advance(59999);
  await h.dispatch(action, key);
  assert.equal(calls, 1);
  h.advance(1);
  h.engine.tick();
  await settle();
  assert.equal(calls, 2);
  assert.equal(thread().status, 'blocked');
  assert.equal(thread().wakeAt, undefined);
  assert.throws(() => h.engine.command(randomUUID(), action));
  h.advance(day);
  h.engine.tick();
  await settle();
  assert.equal(calls, 2);
});

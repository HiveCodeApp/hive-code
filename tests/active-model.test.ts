import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Adapter, AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { command, type Command, type Provider, type Thread } from '../packages/contracts/src/index.ts';

async function until(ok: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (ok()) return;
    await sleep(4);
  }
  assert.fail('Timed out');
}
function harness(ctx: { after: (fn: () => Promise<void>) => void }, run: Adapter) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-active-model-'));
  const db = join(cwd, 'test.db');
  const config = {
    cwd,
    db,
    available: ['demo', 'codex', 'claude'] as Provider[],
    run,
    autoTitles: () => false,
    blocked: (n: number) => (n ? 'slot full' : null),
    now: () => 1000,
  };
  let e = new Engine(config);
  ctx.after(async () => {
    await e.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const thread = (id: string) => e.list.find((t) => t.id === id)!;
  const cmd = (c: Command) => e.command(randomUUID(), c);
  return {
    get engine() {
      return e;
    },
    thread,
    cmd,
    // Dispatch whatever is queued and wait for the thread to reach a status.
    settle: async (id: string, status: Thread['status'] = 'idle') => {
      await until(() => {
        e.tick();
        const t = thread(id);
        return t.status === status && !t.active && (status !== 'idle' || !t.queue.length);
      });
      return thread(id);
    },
    turn: async (id: string, prompt: string, status: Thread['status'] = 'idle') => {
      cmd({ kind: 'send', id, prompt, mode: 'queue' });
      await until(() => {
        e.tick();
        const t = thread(id);
        return t.status === status && !t.active && (status !== 'idle' || !t.queue.length);
      });
      return thread(id);
    },
    restart: async (offline?: (path: string) => void) => {
      await e.close();
      offline?.(db);
      e = new Engine(config);
    },
  };
}
const replies = (t: Thread) => t.messages.filter((m) => m.role === 'assistant' && !m.agent);
const quota = () => Object.assign(new Error('Usage limit reached'), { kind: 'quota' });
// Each call runs the next scripted step. Extra calls fail the test loudly.
function scripted(steps: Array<(input: AdapterInput) => void | Promise<void>>) {
  const calls: AdapterInput[] = [];
  const run: Adapter = async (input) => {
    calls.push(input);
    const step = steps.shift();
    assert.ok(step, 'Unexpected provider call: ' + input.prompt.slice(-80));
    await step(input);
  };
  return { run, calls };
}

test('only lead text sets the reported model, sanitized, bounded and kept across a restart', async (ctx) => {
  const secret = 'sk-' + 'a'.repeat(24);
  const { run } = scripted([
    ({ emit }) => {
      emit({ type: 'session', text: 's1' });
      emit({ type: 'status', text: 'Command: pwd', model: 'tool-model', commandId: '1' });
      emit({
        type: 'status',
        text: 'Started',
        model: 'child-model',
        agent: { id: 'kid', state: 'running', name: 'Scout' },
      });
      emit({ type: 'text', text: 'Working. ', model: 'lead-model' });
      emit({
        type: 'status',
        text: 'Child reply',
        model: 'child-model',
        agent: { id: 'kid', role: 'assistant', item: 'r' },
      });
      emit({ type: 'status', text: 'Tool: Read a.ts', model: 'late-tool-model' });
      emit({ type: 'status', text: 'Agent finished', agent: { id: 'kid', state: 'finished' } });
    },
    // A later turn of the same session that reports nothing keeps the last report.
    ({ emit, sessionId }) => {
      assert.equal(sessionId, 's1');
      emit({ type: 'status', text: 'Tool: Bash ls', model: 'tool-model' });
      emit({ type: 'text', text: 'No model on this reply.' });
    },
    ({ emit }) => emit({ type: 'text', text: 'Odd', model: secret + '/' + 'x'.repeat(300) }),
  ]);
  const h = harness(ctx, run);
  const id = h.cmd({ kind: 'create', provider: 'codex', accountId: randomUUID(), prompt: 'first' });
  assert.equal(h.thread(id).reportedModel, undefined);
  let t = await h.settle(id);
  assert.equal(t.reportedModel, 'lead-model');
  // Tool and child labels stay on their own messages.
  assert.deepEqual(
    t.messages.filter((m) => m.role === 'system' && m.model).map((m) => m.model),
    ['tool-model', 'child-model', 'child-model', 'late-tool-model'],
  );
  await h.restart();
  assert.equal(h.thread(id).reportedModel, 'lead-model');
  assert.equal(h.thread(id).session, 's1');

  t = await h.turn(id, 'second');
  assert.equal(t.reportedModel, 'lead-model');
  assert.equal(replies(t).at(-1)!.model, undefined);

  t = await h.turn(id, 'third');
  assert.equal(t.reportedModel, '[redacted]/' + 'x'.repeat(189));
  assert.equal(t.reportedModel!.length, 200);
  assert.equal(t.reportedModel, replies(t).at(-1)!.model);
  assert.ok(!JSON.stringify(t).includes(secret));
  // The requested model was never set, and nothing was copied into it.
  assert.equal(t.model, undefined);
});

test('configure clears the label on model, default, account and provider changes without touching history', async (ctx) => {
  const run: Adapter = async ({ emit, model, provider, accountId }) => {
    emit({ type: 'session', text: provider + ':' + accountId });
    emit({ type: 'text', text: 'Done', model: (model ?? 'default') + '@' + provider });
  };
  const h = harness(ctx, run);
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();
  const id = h.cmd({ kind: 'create', provider: 'codex', accountId: a, model: 'first', prompt: 'one' });
  assert.equal((await h.settle(id)).reportedModel, 'first@codex');

  // Same account, new model: the session continues but the old label is gone at once.
  h.cmd({ kind: 'configure', id, accountId: a, model: 'second' });
  assert.equal(h.thread(id).reportedModel, undefined);
  assert.equal(h.thread(id).session, 'codex:' + a);
  // The cleared state is what a restart restores. History is never consulted.
  await h.restart();
  assert.equal(h.thread(id).reportedModel, undefined);
  assert.equal(replies(h.thread(id)).at(-1)!.model, 'first@codex');
  assert.equal((await h.turn(id, 'two')).reportedModel, 'second@codex');

  // Re-saving the same selection changes nothing.
  h.cmd({ kind: 'configure', id, accountId: a, model: 'second' });
  assert.equal(h.thread(id).reportedModel, 'second@codex');

  // Back to the provider default.
  h.cmd({ kind: 'configure', id, accountId: a });
  assert.equal(h.thread(id).model, undefined);
  assert.equal(h.thread(id).reportedModel, undefined);
  assert.equal((await h.turn(id, 'three')).reportedModel, 'default@codex');

  // Another account of the same provider with the same model selection.
  h.cmd({ kind: 'configure', id, accountId: b });
  assert.equal(h.thread(id).reportedModel, undefined);
  assert.equal(h.thread(id).session, undefined);
  assert.equal((await h.turn(id, 'four')).reportedModel, 'default@codex');
  assert.equal(h.thread(id).session, 'codex:' + b);

  // Another provider.
  h.cmd({ kind: 'configure', id, provider: 'claude', accountId: c });
  assert.equal(h.thread(id).reportedModel, undefined);
  assert.equal(h.thread(id).session, undefined);
  assert.equal((await h.turn(id, 'five')).reportedModel, 'default@claude');

  await h.restart();
  const t = h.thread(id);
  assert.equal(t.reportedModel, 'default@claude');
  assert.deepEqual(
    replies(t).map((m) => [m.provider, m.model]),
    [
      ['codex', 'first@codex'],
      ['codex', 'second@codex'],
      ['codex', 'default@codex'],
      ['codex', 'default@codex'],
      ['claude', 'default@claude'],
    ],
  );
});

test('a usage limit keeps the label for its session and a resume on another account, provider or model clears it', async (ctx) => {
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();
  const limited = (session: string, model: string) => (input: AdapterInput) => {
    input.emit({ type: 'session', text: session });
    input.emit({ type: 'text', text: 'Partial. ', model });
    throw quota();
  };
  const { run, calls } = scripted([
    limited('s1', 'model-a'),
    // Plain resume: same account and session, limit still in force.
    (input) => {
      assert.equal(input.sessionId, 's1');
      assert.equal(input.accountId, a);
      throw quota();
    },
    // Same provider, second account.
    (input) => {
      assert.equal(input.sessionId, undefined);
      assert.equal(input.accountId, b);
      input.emit({ type: 'status', text: 'Tool: Bash ls', model: 'model-a' });
      throw quota();
    },
    // Other provider.
    limited('s3', 'model-c'),
    // Same account, model switch only.
    (input) => {
      assert.equal(input.sessionId, undefined);
      assert.equal(input.model, 'picked');
      input.emit({ type: 'session', text: 's4' });
      input.emit({ type: 'text', text: 'Finished.', model: 'picked-resolved' });
    },
  ]);
  const h = harness(ctx, run);
  const id = h.cmd({ kind: 'create', provider: 'codex', accountId: a, prompt: 'work' });
  let t = await h.settle(id, 'blocked');
  assert.equal(t.reportedModel, 'model-a');

  // The blocked state and its label survive a restart with the session.
  await h.restart();
  assert.equal(h.thread(id).status, 'blocked');
  assert.equal(h.thread(id).reportedModel, 'model-a');
  h.cmd({ kind: 'resume', id });
  assert.equal(h.thread(id).reportedModel, 'model-a');
  t = await h.settle(id, 'blocked');
  assert.equal(t.reportedModel, 'model-a');

  h.cmd({ kind: 'resume', id, accountId: b });
  assert.equal(h.thread(id).reportedModel, undefined);
  // The new session failed before its lead reported anything. A tool label does not count.
  t = await h.settle(id, 'blocked');
  assert.equal(t.reportedModel, undefined);
  await h.restart();
  assert.equal(h.thread(id).reportedModel, undefined);

  h.cmd({ kind: 'resume', id, provider: 'claude', accountId: c });
  assert.equal(h.thread(id).reportedModel, undefined);
  t = await h.settle(id, 'blocked');
  assert.equal(t.reportedModel, 'model-c');

  h.cmd({ kind: 'resume', id, provider: 'claude', accountId: c, model: 'picked' });
  assert.equal(h.thread(id).reportedModel, undefined);
  assert.equal(h.thread(id).session, undefined);
  t = await h.settle(id);
  assert.equal(t.reportedModel, 'picked-resolved');
  assert.equal(calls.length, 5);
  assert.deepEqual(
    replies(t).map((m) => m.model),
    ['model-a', 'model-c', 'picked-resolved'],
  );
});

test('a new provider session id or a session dropped while closed removes the label', async (ctx) => {
  const { run } = scripted([
    ({ emit }) => {
      emit({ type: 'session', text: 's1' });
      emit({ type: 'text', text: 'One', model: 'model-one' });
    },
    // The provider could not resume and started over without reporting a model.
    ({ emit, sessionId }) => {
      assert.equal(sessionId, 's1');
      emit({ type: 'session', text: 's2' });
      emit({ type: 'text', text: 'Two' });
    },
    ({ emit }) => {
      emit({ type: 'session', text: 's2' });
      emit({ type: 'text', text: 'Three', model: 'model-three' });
    },
  ]);
  const h = harness(ctx, run);
  const id = h.cmd({ kind: 'create', provider: 'claude', accountId: randomUUID(), prompt: 'one' });
  assert.equal((await h.settle(id)).reportedModel, 'model-one');
  let t = await h.turn(id, 'two');
  assert.equal(t.session, 's2');
  assert.equal(t.reportedModel, undefined);
  t = await h.turn(id, 'three');
  assert.equal(t.reportedModel, 'model-three');

  // Moving a chat between projects drops its session directly in the database.
  await h.restart((path) => {
    const db = new DatabaseSync(path);
    try {
      const row = db.prepare('SELECT data FROM threads WHERE id=?').get(id) as { data: string };
      const saved = JSON.parse(row.data) as Thread;
      assert.equal(saved.reportedModel, 'model-three');
      delete saved.session;
      db.prepare('UPDATE threads SET data=? WHERE id=?').run(JSON.stringify(saved), id);
    } finally {
      db.close();
    }
  });
  t = h.thread(id);
  assert.equal(t.session, undefined);
  assert.equal(t.reportedModel, undefined);
  assert.deepEqual(
    replies(t).map((m) => m.model),
    ['model-one', undefined, 'model-three'],
  );
});

test('a reviewer reports its own model on its own thread and never replaces the lead label', async (ctx) => {
  let leadCalls = 0;
  const run: Adapter = async ({ emit, prompt, provider }) => {
    if (prompt.startsWith('HIVE_REVIEW')) {
      emit({ type: 'session', text: 'review-session' });
      emit({ type: 'text', text: 'Pass. Checked the files.', model: 'reviewer-model' });
      return;
    }
    assert.equal(provider, 'codex');
    emit({ type: 'session', text: 'lead-session' });
    // Only the first lead turn reports, so a later overwrite would stay visible.
    emit({ type: 'text', text: 'Lead reply.', ...(leadCalls++ ? {} : { model: 'lead-model' }) });
  };
  const h = harness(ctx, run);
  const id = h.cmd({
    kind: 'create',
    provider: 'codex',
    accountId: randomUUID(),
    prompt: 'change it',
    chatMode: 'review',
    reviewers: [{ provider: 'claude', accountId: randomUUID(), model: 'asked-for', focus: 'Quality' }],
  });
  await until(() => {
    h.engine.tick();
    const lead = h.thread(id);
    return (
      lead.children.length === 1 &&
      [lead, ...lead.children.map(h.thread)].every((t) => t.status === 'idle' && !t.queue.length && !t.active)
    );
  });
  const check = () => {
    const lead = h.thread(id);
    const child = h.thread(lead.children[0]);
    assert.equal(lead.reportedModel, 'lead-model');
    assert.equal(lead.model, undefined);
    assert.equal(child.reportedModel, 'reviewer-model');
    assert.equal(child.model, 'asked-for');
    // The verdict copied into the lead's chat keeps the reviewer's own label.
    assert.ok(lead.messages.some((m) => m.verdict && m.provider === 'claude' && m.model === 'asked-for'));
  };
  check();
  await h.restart();
  check();
});

test('the reported reasoning level follows the session and clears with the model, account and provider', async (ctx) => {
  const secret = 'sk-' + 'a'.repeat(24);
  const levels: Array<{ session?: string; text?: string }> = [
    // Codex names the level when the thread opens. Claude may only know by the first reply.
    { session: 'high' },
    { text: 'xhigh' },
    // A turn that reports nothing keeps the last report of the same session.
    {},
    { session: 'low' },
    { text: 'max' },
    {},
    { text: secret + '/' + 'x'.repeat(40) },
  ];
  const run: Adapter = async ({ emit, provider, accountId, sessionId }) => {
    const level = levels.shift()!;
    emit({ type: 'session', text: sessionId ?? provider + ':' + accountId, effort: level.session });
    emit({ type: 'status', text: 'Command: pwd', model: 'tool-model' });
    emit({ type: 'text', text: 'Done', model: 'lead', effort: level.text });
  };
  const h = harness(ctx, run);
  const a = randomUUID();
  const b = randomUUID();
  const id = h.cmd({ kind: 'create', provider: 'codex', accountId: a, model: 'first', prompt: 'one' });
  assert.equal(h.thread(id).reportedEffort, undefined);
  assert.equal((await h.settle(id)).reportedEffort, 'high');
  assert.equal((await h.turn(id, 'two')).reportedEffort, 'xhigh');
  assert.equal((await h.turn(id, 'three')).reportedEffort, 'xhigh');
  await h.restart();
  assert.equal(h.thread(id).reportedEffort, 'xhigh');

  // Another model has its own level, so the old one goes at once and the session continues.
  h.cmd({ kind: 'configure', id, accountId: a, model: 'second' });
  assert.equal(h.thread(id).reportedEffort, undefined);
  assert.equal(h.thread(id).session, 'codex:' + a);
  assert.equal((await h.turn(id, 'four')).reportedEffort, 'low');

  h.cmd({ kind: 'configure', id, accountId: b, model: 'second' });
  assert.equal(h.thread(id).reportedEffort, undefined);
  assert.equal((await h.turn(id, 'five')).reportedEffort, 'max');

  h.cmd({ kind: 'configure', id, provider: 'claude', accountId: b, model: 'second' });
  assert.equal(h.thread(id).reportedEffort, undefined);
  // A session that never reports a level leaves the label empty rather than guessing.
  assert.equal((await h.turn(id, 'six')).reportedEffort, undefined);

  const t = await h.turn(id, 'seven');
  assert.equal(t.reportedEffort, '[redacted]/' + 'x'.repeat(13));
  assert.ok(!JSON.stringify(t).includes(secret));

  // A chat whose session was dropped while Hive was closed keeps neither label.
  await h.restart((path) => {
    const db = new DatabaseSync(path);
    const row = db.prepare('SELECT data FROM threads WHERE id=?').get(id) as { data: string } | undefined;
    if (row) {
      const saved = JSON.parse(row.data);
      delete saved.session;
      db.prepare('UPDATE threads SET data=? WHERE id=?').run(JSON.stringify(saved), id);
    }
    db.close();
  });
  assert.equal(h.thread(id).session, undefined);
  assert.equal(h.thread(id).reportedEffort, undefined);
});

test('a chosen reasoning level goes with every turn and follows the model it was chosen for', async (ctx) => {
  const sent: Array<string | undefined> = [];
  const run: Adapter = async ({ emit, provider, accountId, sessionId, effort, model }) => {
    sent.push(effort);
    // A provider reports the level it applied, or its own default when none was asked for.
    emit({ type: 'session', text: sessionId ?? provider + ':' + accountId, effort: effort ?? 'medium' });
    emit({ type: 'text', text: 'Done', model: model ?? 'default' });
  };
  const h = harness(ctx, run);
  const a = randomUUID();
  const b = randomUUID();
  const id = h.cmd({
    kind: 'create',
    provider: 'codex',
    accountId: a,
    model: 'first',
    effort: 'xhigh',
    prompt: 'one',
  });
  assert.equal(h.thread(id).effort, 'xhigh');
  assert.equal((await h.settle(id)).reportedEffort, 'xhigh');

  // Another level on the same model: the session continues and the old report goes at once.
  h.cmd({ kind: 'configure', id, accountId: a, model: 'first', effort: 'low' });
  assert.equal(h.thread(id).effort, 'low');
  assert.equal(h.thread(id).reportedEffort, undefined);
  assert.equal(h.thread(id).reportedModel, 'first');
  assert.equal(h.thread(id).session, 'codex:' + a);
  assert.equal((await h.turn(id, 'two')).reportedEffort, 'low');
  await h.restart();
  assert.equal(h.thread(id).effort, 'low');

  // Re-saving the same selection changes nothing.
  h.cmd({ kind: 'configure', id, accountId: a, model: 'first', effort: 'low' });
  assert.equal(h.thread(id).reportedEffort, 'low');

  // A new model without a level runs at its own default. Nothing carries over.
  h.cmd({ kind: 'configure', id, accountId: a, model: 'second' });
  assert.equal(h.thread(id).effort, undefined);
  assert.equal((await h.turn(id, 'three')).reportedEffort, 'medium');

  // The same model on another account keeps the choice, in a new session.
  h.cmd({ kind: 'configure', id, accountId: a, model: 'second', effort: 'high' });
  h.cmd({ kind: 'configure', id, accountId: b, model: 'second', effort: 'high' });
  assert.equal(h.thread(id).session, undefined);
  assert.equal((await h.turn(id, 'four')).reportedEffort, 'high');

  // Resume cannot name a level. It keeps one only while the provider and model stay.
  h.cmd({ kind: 'sleep', id });
  h.cmd({ kind: 'resume', id, accountId: a, model: 'second' });
  assert.equal(h.thread(id).effort, 'high');
  h.cmd({ kind: 'sleep', id });
  h.cmd({ kind: 'resume', id, accountId: a, model: 'third' });
  assert.equal(h.thread(id).effort, undefined);
  h.cmd({ kind: 'configure', id, accountId: a, model: 'third', effort: 'max' });
  h.cmd({ kind: 'sleep', id });
  h.cmd({ kind: 'resume', id, provider: 'claude', accountId: b, model: 'third' });
  assert.equal(h.thread(id).effort, undefined);
  await h.turn(id, 'five');

  assert.deepEqual(sent, ['xhigh', 'low', undefined, 'high', undefined]);
  // The command schema at the server boundary refuses anything that is not a level id.
  const choose = (effort: string) => command.safeParse({ kind: 'configure', id, accountId: b, effort });
  assert.equal(choose('xhigh').success, true);
  for (const bad of ['--flag', 'Extra High', '', 'x'.repeat(25)])
    assert.equal(choose(bad).success, false, bad);
  // The demo has no levels.
  const demo = h.cmd({ kind: 'create', provider: 'demo', prompt: 'hello', effort: 'high' });
  assert.equal(h.thread(demo).effort, undefined);
});

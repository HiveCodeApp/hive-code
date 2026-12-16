import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import type { Command, Reviewer } from '../packages/contracts/src/index.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

type Config = ConstructorParameters<typeof Engine>[0];
const create = { kind: 'create', provider: 'demo', prompt: 'Inspect scheduling' } as const;
const send = (id: string, prompt: string): Command => ({ kind: 'send', id, prompt, mode: 'queue' });
const reviewers = (...labels: string[]): Reviewer[] => labels.map((focus) => ({ provider: 'demo', focus }));

function setup(ctx: TestContext, options: Partial<Config> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-swarm-'));
  const calls: AdapterInput[] = [];
  let now = 1000;
  const config: Config = {
    db: join(dir, 'test.db'),
    cwd: dir,
    workspace: async (id) => join(dir, 'worktrees', id),
    blocked: () => null,
    available: ['demo', 'codex', 'claude'],
    now: () => now,
    ...options,
    run: async (input) => {
      calls.push(input);
      if (options.run) await options.run(input);
      else input.emit({ type: 'text', text: 'Completed' });
    },
  };
  let engine = new Engine(config);
  ctx.after(async () => {
    await engine.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    get threads() {
      return engine.list;
    },
    get summaries() {
      return calls.filter((c) => c.prompt.startsWith('HIVE_SUMMARY')).map((c) => c.prompt);
    },
    calls,
    command: (c: Command) => engine.command(randomUUID(), c),
    advance: (ms: number) => {
      now += ms;
    },
    tick: async () => {
      engine.tick();
      await settle();
    },
    restart: async () => {
      await engine.close();
      engine = new Engine(config);
    },
  };
}

test('validate every account and provider, and dispatch each focus read-only in the lead checkout', async (ctx) => {
  const lead = randomUUID(),
    reviewer = randomUUID();
  const selected: Reviewer[] = [
    { provider: 'claude', accountId: reviewer, model: 'r1', focus: 'Recovery' },
    { provider: 'codex', accountId: lead, model: 'r2', focus: 'Concurrency' },
  ];
  let connected = true;
  const h = setup(ctx, {
    connected: (p, id) => (p === 'codex' ? id === lead : connected && p === 'claude' && id === reviewer),
  });
  const spec = {
    ...create,
    provider: 'codex',
    accountId: lead,
    isolated: true,
    reviewers: selected,
  } as const;
  assert.throws(() => h.command({ ...spec, peer: 'claude' }));
  assert.throws(() => h.command({ ...spec, reviewers: [] }));
  assert.throws(() => h.command({ ...spec, reviewers: [...selected, ...selected] }));
  assert.throws(() =>
    h.command({ ...spec, reviewers: [selected[0], { ...selected[1], accountId: reviewer }] }),
  );
  assert.throws(() => h.command({ ...spec, reviewers: reviewers('Recovery') }));
  assert.throws(() => h.command({ ...create, reviewers: selected }));
  assert.throws(() => h.command({ ...create, reviewers: reviewers('bad\nfocus') }));
  assert.equal(h.threads.length, 0);
  const id = h.command(spec);
  await h.tick();
  const [root, a, b] = h.threads;
  assert.deepEqual(root.reviewBatch, [a.id, b.id]);
  assert.equal(root.peer, 'claude');
  assert.equal(root.reviewAccountId, reviewer);
  connected = false;
  await h.tick();
  assert.match(a.reason!, /connected account/);
  assert.equal(b.status, 'idle');
  connected = true;
  await h.tick();
  await h.tick();
  assert.equal(h.summaries.length, 1);
  assert.equal(h.calls.length, 4);
  for (const r of selected) {
    const call = h.calls.find((c) => c.model === r.model)!;
    assert.equal(call.provider, r.provider);
    assert.equal(call.accountId, r.accountId);
    assert.ok(call.readOnly);
    assert.ok(call.prompt.includes(r.focus));
    assert.ok(call.prompt.includes(create.prompt));
    assert.ok(call.cwd.endsWith(id));
    assert.equal(call.cwd, h.calls[0].cwd);
  }
});

test('a team uses one account per provider, including saved teams and a lead that moves', async (ctx) => {
  const [work, home, other] = [randomUUID(), randomUUID(), randomUUID()];
  const h = setup(ctx, { connected: () => true });
  const base = { ...create, provider: 'claude', accountId: work, chatMode: 'swarm' } as const;
  const agent = (provider: 'claude' | 'codex', accountId: string): Reviewer => ({
    provider,
    accountId,
    focus: 'Check ' + provider,
  });
  assert.throws(() => h.command({ ...base, reviewers: [agent('claude', home)] }), /one Claude account/);
  assert.throws(
    () => h.command({ ...base, reviewers: [agent('codex', home), agent('codex', other)] }),
    /one ChatGPT account/,
  );
  assert.throws(
    () => h.command({ ...base, chatMode: 'review', reviewers: [agent('claude', home)] }),
    /one Claude account/,
  );
  assert.throws(() =>
    h.command({ ...create, provider: 'claude', accountId: work, peer: 'claude', reviewAccountId: home }),
  );
  assert.equal(h.threads.length, 0);
  const id = h.command({ ...base, reviewers: [agent('claude', work), agent('codex', other)] });

  // A team saved by an older version moves to accounts it already had.
  const root = h.threads.find((t) => t.id === id)!;
  root.reviewers = [{ ...agent('claude', home), model: 'old' }, agent('codex', other), agent('codex', home)];
  await h.tick();
  const workers = h.threads.filter((t) => t.parent === id);
  assert.deepEqual(
    workers.map((t) => t.accountId),
    [work, other, other],
  );
  assert.equal(workers[0].model, undefined);
  assert.ok(root.messages.some((m) => /one account per provider/.test(m.text)));
  for (let i = 0; i < 6; i++) await h.tick();
  assert.equal(root.status, 'idle');

  h.command({ kind: 'configure', id, accountId: home, model: undefined });
  assert.deepEqual(
    root.reviewers!.map((r) => r.accountId),
    [home, other, other],
  );
});

test('no agent changes account while its team round is open', async (ctx) => {
  const [work, home] = [randomUUID(), randomUUID()];
  let blocked: string | null = 'Busy';
  const h = setup(ctx, { connected: () => true, blocked: () => blocked });
  const id = h.command({
    ...create,
    provider: 'claude',
    accountId: work,
    chatMode: 'swarm',
    reviewers: [{ provider: 'claude', accountId: work, focus: 'One' }],
  });
  await h.tick();
  const worker = h.threads.find((t) => t.parent === id)!;
  for (const target of [id, worker.id])
    assert.throws(
      () => h.command({ kind: 'configure', id: target, accountId: home, model: undefined }),
      /Finish or stop this round/,
    );
  blocked = null;
  for (let i = 0; i < 5; i++) await h.tick();
  assert.ok(h.calls.every((c) => c.accountId === work));
  h.command({ kind: 'configure', id: worker.id, accountId: home, model: undefined });
});

test('a direct follow-up replaces the review and an empty turn never republishes an earlier result', async (ctx) => {
  const h = setup(ctx, {
    run: async ({ prompt, emit }) => {
      if (prompt.includes('empty turn')) return;
      if (prompt.includes('new findings')) {
        emit({ type: 'text', text: 'First finding' });
        emit({ type: 'status', text: 'Internal progress' });
        emit({ type: 'text', text: 'Second finding' });
      } else emit({ type: 'text', text: 'Superseded' });
    },
  });
  h.command({ ...create, reviewers: reviewers('Tests', 'Design') });
  await h.tick();
  await h.tick();
  const [, a, b] = h.threads;
  h.command(send(a.id, 'new findings'));
  h.command(send(b.id, 'empty turn'));
  assert.equal(a.queue[0].kind, 'review');
  await h.tick();
  assert.equal(h.summaries.length, 0);
  assert.equal(b.status, 'failed');
  assert.equal(b.reviewResult, undefined);
  await h.tick();
  const [summary] = h.summaries;
  assert.match(summary, /First finding.*Second finding/);
  assert.doesNotMatch(summary, /Superseded|Internal progress/);
  assert.match(summary, /missing.*Design/);
  assert.match(summary, /Tests/);
  assert.equal(h.threads[0].reviewBatch, undefined);
});

test('a quota pause or sleeping reviewer delays synthesis, while stopped and failed reviews are missing', async (ctx) => {
  let first = true;
  const h = setup(ctx, {
    run: async ({ prompt, emit }) => {
      if (prompt.includes('Focus: Performance') && first) {
        first = false;
        throw Error('Usage limit');
      }
      if (prompt.includes('Focus: Correctness')) {
        emit({ type: 'text', text: 'partial output' });
        throw Error('failed');
      }
      emit({ type: 'text', text: 'x'.repeat(20000) + ' Valid report' });
    },
  });
  const id = h.command({ ...create, reviewers: reviewers('Performance', 'Correctness', 'Tests') });
  await h.tick();
  const [, a, b, c] = h.threads;
  h.command({ kind: 'sleep', id: c.id });
  h.command(send(id, 'follow-up'));
  await h.tick();
  assert.equal(a.status, 'blocked');
  assert.equal(b.status, 'failed');
  await h.tick();
  assert.equal(h.summaries.length, 0);
  h.command({ kind: 'resume', id: a.id });
  await h.tick();
  await h.tick();
  assert.equal(h.summaries.length, 0);
  h.command({ kind: 'stop', id: c.id });
  await h.tick();
  assert.equal(h.summaries.length, 1);
  const [summary] = h.summaries;
  assert.ok(summary.length < 15000);
  assert.match(summary, /missing.*Correctness.*Tests/);
  assert.match(summary, /Performance.*Valid report/);
  assert.doesNotMatch(summary, /partial output/);
  await h.tick();
  assert.equal(h.calls.at(-1)!.prompt, 'follow-up');
});

test('no successful reports skips synthesis without dropping lead follow-ups', async (ctx) => {
  const h = setup(ctx, {
    run: async ({ readOnly, emit }) => {
      if (readOnly) throw Error('review failed');
      emit({ type: 'text', text: 'done' });
    },
  });
  const id = h.command({ ...create, reviewers: reviewers('Checks', 'Risks') });
  await h.tick();
  h.command({ kind: 'stop', id: h.threads[1].id });
  h.command(send(id, 'continue'));
  await h.tick();
  await h.tick();
  assert.equal(h.summaries.length, 0);
  assert.equal(h.calls.at(-1)!.prompt, 'continue');
  assert.equal(h.threads[0].status, 'idle');
  assert.ok(h.threads[0].messages.some((m) => /Missing reports.*Checks.*Risks/.test(m.text)));
});

test('restart preserves the batch and consumes only confirmed reports from each scheduled run once', async (ctx) => {
  let run = 0;
  const h = setup(ctx, {
    run: async ({ prompt, emit }) => {
      if (prompt.startsWith('HIVE_PLAN')) {
        run++;
        emit({ type: 'text', text: 'Plan ' + run });
        emit({ type: 'status', text: 'internal' });
        emit({ type: 'text', text: 'REVIEW: Check ' + run });
      } else emit({ type: 'text', text: 'Report ' + run });
    },
  });
  h.command({ ...create, at: 1000, interval: 'hourly', reviewers: reviewers('Logic', 'Tests') });
  for (let i = 1; i <= 2; i++) {
    await h.tick();
    const batch = h.threads.find((t) => !t.parent)!.reviewBatch!;
    assert.equal(batch.length, 2);
    await h.restart();
    await h.tick();
    await h.restart();
    await h.tick();
    await h.restart();
    await h.tick();
    assert.equal(h.summaries.length, i);
    assert.ok(h.summaries[i - 1].includes('Report ' + i));
    h.advance(3600000);
  }
  const last = h.calls.filter((c) => c.readOnly).slice(-2);
  for (const call of last) {
    assert.match(call.prompt, /Plan 2/);
    assert.match(call.prompt, /Check 2/);
    assert.doesNotMatch(call.prompt, /Plan 1|Check 1|Report 1|internal/);
  }
  assert.doesNotMatch(h.summaries[1], /Report 1/);
});

test('an interrupted reviewer waits for explicit retry and cannot publish its partial output', async (ctx) => {
  let first = true;
  const h = setup(ctx, {
    run: async ({ prompt, emit, signal }) => {
      if (first && prompt.includes('Focus: Risks')) {
        first = false;
        emit({ type: 'text', text: 'unconfirmed partial' });
        await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
        return;
      }
      emit({ type: 'text', text: 'confirmed result' });
    },
  });
  h.command({ ...create, reviewers: reviewers('Risks', 'Tests') });
  await h.tick();
  await h.tick();
  await h.restart();
  await h.tick();
  assert.equal(h.summaries.length, 0);
  const child = h.threads.find((t) => t.focus === 'Risks')!;
  assert.equal(child.status, 'interrupted');
  h.command({ kind: 'retry', id: child.id });
  await h.tick();
  await h.tick();
  assert.equal(h.summaries.length, 1);
  assert.doesNotMatch(h.summaries[0], /unconfirmed partial/);
  assert.match(h.summaries[0], /confirmed result/);
});

test('removing a pending revision preserves the confirmed report, and stopping the lead cancels synthesis', async (ctx) => {
  const h = setup(ctx);
  h.command({ ...create, reviewers: reviewers('Checks') });
  await h.tick();
  await h.tick();
  const child = h.threads[1];
  h.command(send(child.id, 'discard'));
  h.command({ kind: 'deleteQueued', id: child.id, item: child.queue[0].id });
  await h.tick();
  assert.match(h.summaries[0], /Completed/);
  const id = h.command({ ...create, reviewers: reviewers('Testing', 'Reliability') });
  await h.tick();
  h.command({ kind: 'stop', id });
  await h.restart();
  await h.tick();
  assert.equal(h.summaries.length, 1);
  assert.equal(h.threads.find((t) => t.id === id)!.reviewBatch, undefined);
  assert.ok(h.threads.filter((t) => t.parent === id).every((t) => t.status === 'stopped'));
});

test('multi-review format survives subsequent worktree creation and restart', async (ctx) => {
  const directory = mkdtempSync(join(tmpdir(), 'hive-team-schema-'));
  const db = join(directory, 'project.sqlite');
  const h = setup(ctx, { db });
  const version = () => {
    const handle = new DatabaseSync(db);
    try {
      return handle.prepare('PRAGMA user_version').get()?.user_version;
    } finally {
      handle.close();
    }
  };
  assert.equal(version(), 1);
  h.command({ ...create, reviewers: reviewers('Logic', 'Testing') });
  assert.equal(version(), 3);
  h.command({ ...create, isolated: true });
  assert.equal(version(), 3);
  await h.restart();
  assert.equal(h.threads[0].reviewers?.length, 2);
  ctx.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
});

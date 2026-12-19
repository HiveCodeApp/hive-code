import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import {
  accountExhausted,
  defaultDrainage,
  drainTarget,
  drainageOrder,
  type DrainageOrder,
} from '../packages/contracts/src/account-drainage.ts';
import { command, type Account } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { Store } from '../packages/core/src/store.ts';
import type { Adapter } from '../packages/core/src/demo.ts';
import { mixedSession, recentRepositories } from '../packages/core/src/recent-projects.ts';
import { titlePrompt } from '../packages/core/src/thread-title.ts';
import { accountDrainage } from '../apps/server/src/account-drainage.ts';
import { ProviderError } from '../packages/providers/src/types.ts';

const now = Date.UTC(2026, 11, 16, 12);
const first = randomUUID();
const second = randomUUID();
const third = randomUUID();
const account = (id: string, provider: Account['provider'], extra: Partial<Account> = {}): Account => ({
  id,
  provider,
  label: id.slice(0, 4),
  connected: true,
  verified: true,
  ...extra,
});

test('the saved order comes first, then accounts connected since', () => {
  const accounts = [
    account(first, 'claude'),
    account(second, 'claude'),
    account(third, 'claude', { connected: false }),
    account(randomUUID(), 'claude', { mismatch: true }),
  ];
  const order = drainageOrder({ enabled: true, order: { claude: [second, third] } }, accounts);
  assert.deepEqual(order, { claude: [second, first] });
});

test('automatic selection needs consent and includes only verified subscriptions', () => {
  assert.equal(defaultDrainage.enabled, false);
  const accounts = [
    account(first, 'claude'),
    account(second, 'claude', { billing: 'api' }),
    account(third, 'claude', { verified: false }),
    account(randomUUID(), 'claude', { unconfirmed: true }),
    account(randomUUID(), 'claude', { connected: false }),
  ];
  assert.deepEqual(drainageOrder({ enabled: true, order: { claude: [second] } }, accounts), {
    claude: [first],
  });
});

test('only the reviewed subscription order survives restart and stale or failed saves', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-routing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'account-drainage.json');
  const accounts = [account(first, 'claude'), account(second, 'claude')];
  const profiles = { checking: false, list: () => accounts };
  writeFileSync(file, 'not settings');
  const settings = accountDrainage(root, profiles);
  const previous = { enabled: false, order: { claude: [first, second] } };
  const next = { enabled: true, order: { claude: [second, first] } };
  assert.deepEqual(settings.read(), previous);
  assert.equal(settings.save({ previous, next }), 'ok');
  assert.deepEqual(accountDrainage(root, profiles).read(), next);
  assert.equal(settings.save({ previous, next: previous }), 'stale');
  assert.equal(
    settings.save({ previous: next, next: { enabled: true, order: { claude: [first, first] } } }),
    'invalid',
  );
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), next);
  profiles.checking = true;
  assert.equal(settings.read().enabled, false);
  assert.equal(settings.save({ previous: next, next: previous }), 'stale');
  profiles.checking = false;
  accounts.push(account(third, 'claude'));
  assert.equal(settings.read().enabled, false);
  assert.equal(settings.save({ previous: next, next: previous }), 'stale');
  assert.equal(settings.save({ previous: settings.read(), next }), 'stale');
  accounts.pop();
  rmSync(file);
  mkdirSync(file);
  assert.equal(settings.save({ previous: next, next: previous }), 'storage');
  assert.deepEqual(settings.read(), next);
  assert.deepEqual(readdirSync(root), ['account-drainage.json']);
});

test('billing changes and missing profiles withdraw consent without admitting a replacement', () => {
  const accounts = [account(first, 'claude'), account(second, 'claude')];
  const settings = accountDrainage(undefined, { checking: false, list: () => accounts });
  const next = { ...settings.read(), enabled: true };
  assert.equal(settings.save({ previous: settings.read(), next }), 'ok');
  accounts[1].billing = 'api';
  assert.deepEqual(settings.read(), { enabled: false, order: { claude: [first] } });
  accounts[1] = account(third, 'claude');
  assert.equal(settings.read().enabled, false);
  assert.equal(settings.save({ previous: settings.read(), next }), 'stale');
});

test('only a recent, full subscription window drains an account', () => {
  const usage = (windows: object[]) => [{ accountId: first, provider: 'claude' as const, days: [], windows }];
  const spent = (windows: object[]) => accountExhausted(usage(windows) as never, 'claude', first, now);
  assert.equal(spent([{ label: '5h', usedPercent: 100, resetsAt: now + 1000, updatedAt: now - 1 }]), true);
  assert.equal(
    spent([{ label: '5h', usedPercent: 100, resetsAt: now - 1000, updatedAt: now - 5000 }]),
    false,
  );
  assert.equal(spent([{ label: '5h', usedPercent: 80, updatedAt: now }]), false);
  assert.equal(spent([{ label: 'overage', status: 'rejected', updatedAt: now }]), false);
  assert.equal(spent([{ label: '7d', status: 'rejected', updatedAt: now - 30 * 60_000 }]), true);
  assert.equal(spent([{ label: '7d', status: 'rejected', updatedAt: now - 2 * 3_600_000 }]), false);
  const order: DrainageOrder = { claude: [first, second] };
  assert.equal(
    drainTarget(order, 'claude', (id) => id === first),
    second,
  );
  assert.equal(
    drainTarget(order, 'claude', () => true),
    undefined,
  );
  assert.equal(
    drainTarget(order, 'codex', () => false),
    undefined,
  );
});

function fixture(
  t: TestContext,
  options: {
    enabled?: boolean;
    limited?: Set<string>;
    disconnected?: Set<string>;
    script?: Adapter;
    spentAccounts?: Map<string, number>;
    order?: string[];
  } = {},
) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-drainage-'));
  const limited = options.limited ?? new Set([first]);
  const calls: (string | undefined)[] = [];
  const engine = new Engine({
    cwd,
    db: join(cwd, 'project.sqlite'),
    now: () => now,
    blocked: () => null,
    connected: (_, id) => !!id && !options.disconnected?.has(id) && (id === first || id === second),
    spentAccounts: options.spentAccounts,
    available: ['codex', 'claude'],
    autoTitles: () => false,
    drainage: () =>
      options.enabled === false
        ? null
        : {
            order: { claude: options.order ?? [first, second] },
            label: (id) => (id === first ? 'Work' : 'Personal'),
          },
    run: async (input) => {
      const { accountId, emit } = input;
      calls.push(accountId);
      if (options.script) return options.script(input);
      if (accountId && limited.has(accountId)) {
        emit({ type: 'usage', windows: [{ label: '5h', usedPercent: 100, resetsAt: now + 3_600_000 }] });
        throw new ProviderError('quota', 'Usage limit reached', 'claude');
      }
      emit({ type: 'text', text: 'Done' });
    },
  });
  t.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const send = (value: unknown) => engine.command(randomUUID(), command.parse(value));
  const thread = (id: string) => engine.list.find((x) => x.id === id)!;
  async function run() {
    for (let i = 0; i < 6; i++) {
      engine.tick();
      await settle();
      await settle();
    }
  }
  const automatic = (accountId = first) =>
    send({
      kind: 'create',
      provider: 'claude',
      accountId,
      prompt: 'Run checks',
      drainOrder: [first, second],
    });
  return { calls, send, thread, run, engine, automatic };
}

test('a usage limit moves the chat to the next account in the order', async (t) => {
  const { calls, automatic, thread, run } = fixture(t);
  const id = automatic();
  await run();
  assert.deepEqual(calls, [first, second]);
  assert.equal(thread(id).accountId, second);
  assert.equal(thread(id).status, 'idle');
  assert.ok(
    thread(id).messages.some((m) => m.text.includes('Work reached its usage limit. Continuing on Personal')),
  );
  // A new chat skips the drained account and starts on the next one.
  const next = automatic();
  await run();
  assert.equal(thread(next).accountId, second);
  assert.deepEqual(calls, [first, second, second]);
});

test('a new chat starts on the first account with usage left', async (t) => {
  const { calls, automatic, thread, run } = fixture(t, { limited: new Set() });
  const id = automatic(second);
  await run();
  assert.deepEqual(calls, [first]);
  assert.equal(thread(id).accountId, first);
});

test('with drainage off a limit blocks the chat on its chosen account', async (t) => {
  const { calls, send, thread, run } = fixture(t, { enabled: false });
  const id = send({ kind: 'create', provider: 'claude', accountId: first, prompt: 'Run checks' });
  await run();
  assert.deepEqual(calls, [first]);
  assert.equal(thread(id).status, 'blocked');
  assert.equal(thread(id).accountId, first);
});

test('when every account is spent the chat waits for a reset', async (t) => {
  const { calls, automatic, thread, run } = fixture(t, { limited: new Set([first, second]) });
  const id = automatic();
  await run();
  assert.deepEqual(calls, [first, second]);
  assert.equal(thread(id).status, 'blocked');
  assert.equal(thread(id).accountId, second);
  const another = automatic();
  await run();
  assert.deepEqual(calls, [first, second]);
  assert.equal(thread(another).status, 'blocked');
  assert.equal(thread(another).queue[0]?.prompt, 'Run checks');
});

test('explicit desktop and Control requests stay on the chosen account through a quota failure', async (t) => {
  const { calls, send, engine, run, thread } = fixture(t, { limited: new Set([second]) });
  const request = { kind: 'create', provider: 'claude', accountId: second, prompt: 'Pinned' };
  const desktop = send(request);
  const phone = engine.command(randomUUID(), command.parse(request), { guard: () => {} });
  await run();
  assert.deepEqual(calls, [second, second]);
  for (const id of [desktop, phone]) {
    assert.equal(thread(id).accountId, second);
    assert.equal(thread(id).status, 'blocked');
  }
});

test('a disconnected source or a stale order cannot grant a different destination', async (t) => {
  const disconnected = new Set<string>();
  const { automatic, calls, thread, run, send } = fixture(t, { disconnected });
  assert.throws(
    () =>
      send({
        kind: 'create',
        provider: 'claude',
        accountId: first,
        prompt: 'Stale',
        drainOrder: [second, first],
      }),
    /account order/i,
  );
  const id = automatic();
  disconnected.add(first);
  await run();
  assert.deepEqual(calls, []);
  assert.equal(thread(id).accountId, first);
  assert.ok(thread(id).queue.length);
});

test('a guarded command and an unlisted source cannot opt into another account', (t) => {
  const { engine, automatic } = fixture(t);
  const c = command.parse({
    kind: 'create',
    provider: 'claude',
    accountId: first,
    prompt: 'Here',
    drainOrder: [first, second],
  });
  assert.throws(() => engine.command(randomUUID(), c, { guard: () => {} }), /account order/i);
  const outside = fixture(t, { order: [second] });
  assert.throws(() => outside.send({ ...c, drainOrder: [second] }), /account order/i);
  assert.ok(automatic());
});

test('a reported reset on one project applies to the subscription across the host', async (t) => {
  const spentAccounts = new Map<string, number>();
  const primary = fixture(t, { spentAccounts });
  const other = fixture(t, { spentAccounts, limited: new Set() });
  primary.automatic();
  await primary.run();
  assert.equal(spentAccounts.get('claude:' + first), now + 3_600_000);
  other.automatic();
  await other.run();
  assert.deepEqual(other.calls, [second]);
});

test('a revoked account order holds accepted work before first dispatch and before fallback', async (t) => {
  for (const fallback of [false, true]) {
    const options = { enabled: true };
    const { engine, automatic, calls, thread, run } = fixture(t, options);
    const id = automatic();
    if (fallback) {
      engine.tick();
      await settle();
      assert.equal(thread(id).accountId, second);
      assert.equal(thread(id).status, 'queued');
    }
    options.enabled = false;
    await run();
    assert.deepEqual(calls, fallback ? [first] : []);
    assert.equal(thread(id).status, 'blocked');
    assert.equal(thread(id).queue[0].requireAsk, true);
    assert.equal(thread(id).queue[0].drainOrder, undefined);
    options.enabled = true;
    await run();
    assert.deepEqual(calls, fallback ? [first] : []);
  }
});

test('a limit reported after the session opens still moves the untouched request', async (t) => {
  // Both CLIs name their session before the provider accepts or rejects the turn.
  const sessions: string[] = [];
  const { automatic, calls, thread, run } = fixture(t, {
    script: async ({ accountId, emit }) => {
      const session = randomUUID();
      sessions.push(session);
      emit({ type: 'session', text: session, model: 'first-model' });
      if (accountId === first) throw new ProviderError('quota', 'Usage limit reached', 'claude');
      emit({ type: 'text', text: 'Done' });
    },
  });
  const id = automatic();
  await run();
  assert.deepEqual(calls, [first, second]);
  assert.equal(thread(id).accountId, second);
  assert.equal(thread(id).status, 'idle');
  // The first account's session is never offered to the second.
  assert.equal(thread(id).session, sessions[1]);
  assert.equal(thread(id).messages.filter((m) => m.role === 'user').length, 1);
});

test('quota after a decision, output or ambiguous failure never resubmits a request', async (t) => {
  for (const scenario of ['approval', 'output', 'tool', 'usage', 'ambiguous']) {
    const { automatic, calls, thread, run } = fixture(t, {
      script: async ({ emit, approve }) => {
        if (scenario === 'approval') void approve('Check this');
        if (scenario === 'output') emit({ type: 'text', text: 'Partial reply' });
        if (scenario === 'tool') emit({ type: 'status', text: 'Working' });
        if (scenario === 'usage') emit({ type: 'usage', output: 14 });
        if (scenario === 'ambiguous') throw Error('Rate limit');
        throw new ProviderError('quota', 'Usage limit reached', 'claude');
      },
    });
    const id = automatic();
    await run();
    assert.deepEqual(calls, [first], scenario);
    assert.equal(thread(id).status, 'blocked', scenario);
    if (scenario === 'approval') assert.equal(thread(id).queue[0]?.requireAsk, true);
  }
});

test('a new account receives no previous transcript, approval or project context grant', async (t) => {
  const prompts: string[] = [];
  const { automatic, calls, engine, thread, run } = fixture(t, {
    script: async ({ prompt, accountId, emit }) => {
      prompts.push(prompt);
      if (accountId === first) throw new ProviderError('quota', 'Usage limit reached', 'claude');
      emit({ type: 'text', text: 'Done' });
    },
  });
  engine.saveProjectContext({ enabled: true, notes: 'Private project note', version: 0 });
  const id = automatic();
  await run();
  assert.deepEqual(calls, [first, second]);
  assert.match(prompts[0], /Private project note/);
  assert.doesNotMatch(prompts[1], /Private project note/);
  const chat = thread(id);
  assert.ok(mixedSession(chat));
  assert.equal(titlePrompt(chat), undefined);
  chat.scratch = true;
  chat.messages.unshift({ id: randomUUID(), at: now, role: 'system', text: 'gh repo clone example/earlier' });
  assert.deepEqual(recentRepositories([chat], { provider: 'claude', accountId: second }, now), []);
});

test('unreadable usage stops dispatch and keeps the durable account and queue', async (t) => {
  const { engine, automatic, thread, calls } = fixture(t);
  const id = automatic();
  t.mock.method(Store.prototype, 'usage', () => {
    throw Error('Meter unavailable');
  });
  assert.throws(() => engine.tick(), /could not read/);
  await settle();
  assert.equal(engine.writeFailed, true);
  assert.deepEqual(calls, []);
  assert.equal(thread(id).accountId, first);
  assert.equal(thread(id).queue.length, 1);
});

test('a usage read failure inside the provider error handler halts quietly', async (t) => {
  const { engine, automatic, thread, calls } = fixture(t, {
    script: async () => {
      t.mock.method(Store.prototype, 'usage', () => {
        throw Error('Meter unavailable');
      });
      throw new ProviderError('quota', 'Usage limit reached', 'claude');
    },
  });
  const id = automatic();
  engine.tick();
  await settle();
  assert.equal(engine.writeFailed, true);
  assert.deepEqual(calls, [first]);
  assert.equal(thread(id).accountId, first);
  assert.equal(thread(id).status, 'interrupted');
});

test('restart holds an automatic cross-account retry without inheriting earlier grants', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-pending-change-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const db = join(cwd, 'project.sqlite');
  const store = new Store(db);
  const id = randomUUID();
  store.write(
    [
      {
        id,
        title: 'Recover',
        created: now,
        updated: now,
        status: 'queued',
        provider: 'claude',
        accountId: second,
        children: [],
        drainHistory: { accountId: second, provider: 'claude', count: 1 },
        messages: [
          { id: randomUUID(), at: now, role: 'user', text: 'Earlier conversation' },
          { id: randomUUID(), at: now, role: 'system', text: 'Account drainage: continuing on Personal.' },
          { id: randomUUID(), at: now, role: 'system', text: 'Usage limit reached.' },
        ],
        queue: [
          {
            id: randomUUID(),
            prompt: 'Check files',
            kind: 'chat',
            at: now,
            quotaRetry: {
              accountId: second,
              provider: 'claude',
              context: { accountId: second, provider: 'claude', version: 0 },
            },
          },
        ],
      },
    ],
    'error',
  );
  store.close();
  const calls: string[] = [];
  for (let restart = 0; restart < 2; restart++) {
    const engine = new Engine({
      cwd,
      db,
      blocked: () => null,
      available: ['claude'],
      now: () => now,
      run: async ({ prompt }) => {
        calls.push(prompt);
      },
    });
    try {
      engine.tick();
      await settle();
      assert.deepEqual(calls, []);
      const chat = engine.list[0];
      assert.equal(chat.status, 'blocked');
      assert.equal(chat.drainHistory, undefined);
      assert.equal(chat.queue[0].quotaRetry?.context, undefined);
      assert.equal(chat.queue[0].requireAsk, true);
      assert.equal(chat.messages.length, 4);
    } finally {
      await engine.close();
    }
  }
});

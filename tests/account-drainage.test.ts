import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import {
  accountExhausted,
  drainTarget,
  drainageOrder,
  type DrainageOrder,
} from '../packages/contracts/src/account-drainage.ts';
import { command, type Account } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';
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

function fixture(t: TestContext, options: { enabled?: boolean; limited?: Set<string> } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-drainage-'));
  const limited = options.limited ?? new Set([first]);
  const calls: (string | undefined)[] = [];
  const engine = new Engine({
    cwd,
    db: join(cwd, 'project.sqlite'),
    now: () => now,
    blocked: () => null,
    connected: (_, id) => id === first || id === second,
    available: ['codex', 'claude'],
    autoTitles: () => false,
    drainage: () =>
      options.enabled === false
        ? null
        : { order: { claude: [first, second] }, label: (id) => (id === first ? 'Work' : 'Personal') },
    run: async ({ accountId, emit }) => {
      calls.push(accountId);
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
  return { calls, send, thread, run };
}

test('a usage limit moves the chat to the next account in the order', async (t) => {
  const { calls, send, thread, run } = fixture(t);
  const id = send({ kind: 'create', provider: 'claude', accountId: first, prompt: 'Run checks' });
  await run();
  assert.deepEqual(calls, [first, second]);
  assert.equal(thread(id).accountId, second);
  assert.equal(thread(id).status, 'idle');
  assert.ok(
    thread(id).messages.some((m) => m.text.includes('Work reached its usage limit. Continuing on Personal')),
  );
  // A new chat skips the drained account and starts on the next one.
  const next = send({ kind: 'create', provider: 'claude', accountId: first, prompt: 'More' });
  await run();
  assert.equal(thread(next).accountId, second);
  assert.deepEqual(calls, [first, second, second]);
});

test('a new chat starts on the first account with usage left', async (t) => {
  const { calls, send, thread, run } = fixture(t, { limited: new Set() });
  const id = send({ kind: 'create', provider: 'claude', accountId: second, prompt: 'Hello' });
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
  const { calls, send, thread, run } = fixture(t, { limited: new Set([first, second]) });
  const id = send({ kind: 'create', provider: 'claude', accountId: first, prompt: 'Run checks' });
  await run();
  assert.deepEqual(calls, [first, second]);
  assert.equal(thread(id).status, 'blocked');
  assert.equal(thread(id).accountId, second);
});

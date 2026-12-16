import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { serve } from '../apps/server/src/server.ts';
import { usageReport } from '../apps/server/src/usage.ts';
import type { AccountUsage, HiveUsage } from '../packages/contracts/src/index.ts';
import { estimateUsage } from '../packages/contracts/src/usage-pricing.ts';
import { Store } from '../packages/core/src/store.ts';

function seed(file: string, records: AccountUsage[]) {
  new Store(file).close();
  const db = new DatabaseSync(file);
  try {
    const save = db.prepare('INSERT INTO project_usage VALUES (?, ?, ?, ?)');
    for (const row of records) save.run(row.accountId, row.provider, JSON.stringify(row), Date.now());
  } finally {
    db.close();
  }
}

test('authenticated usage combines project counters, keeps latest limits and leaves the project snapshot alone', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-meter-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const current = join(root, 'a'.repeat(64) + '.sqlite');
  const other = join(root, 'b'.repeat(64) + '.sqlite');
  const now = Date.now();
  const date = new Date(now).toISOString().slice(0, 10);
  const counts = { input: 100, output: 20, cached: 40, turns: 2 };
  const day = { date, ...counts, models: [{ model: 'lead', ...counts }] };
  const account: AccountUsage = {
    accountId: randomUUID(),
    provider: 'claude',
    days: [day],
    windows: [{ label: '5h', usedPercent: 75, updatedAt: now - 500 }],
  };
  const second: AccountUsage = {
    accountId: randomUUID(),
    provider: 'codex',
    days: [{ date, ...counts }],
    windows: [],
  };
  const latest = { label: '5h', usedPercent: 2, updatedAt: now };
  seed(current, [account]);
  const writes = { cacheWrite: 30, cacheWrite1h: 10 };
  const metered = { ...day, ...writes, models: [{ ...day.models[0], ...writes }] };
  seed(other, [{ ...account, days: [metered, { ...day, date: '2000-01-01' }], windows: [latest] }, second]);
  seed(join(root, 'backup.sqlite'), [account]);
  const secret = randomUUID();
  const app = await serve({
    db: current,
    accountRoot: root,
    cwd: root,
    port: 0,
    limit: 1,
    available: ['demo'],
    secret,
  });
  try {
    const { origin } = app;
    assert.equal((await fetch(origin + '/api/usage')).status, 401);
    const unlock = await fetch(origin + '/api/unlock', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(secret),
    });
    const headers = { cookie: unlock.headers.get('set-cookie')!.split(';')[0] };
    const read = async (path: string) => (await fetch(origin + path, { headers })).json();
    const result: HiveUsage = await read('/api/usage');
    const both = { input: 200, output: 40, cached: 80, turns: 4, ...writes };
    assert.deepEqual(result, {
      usage: [
        { ...account, days: [{ date, ...both, models: [{ model: 'lead', ...both }] }], windows: [latest] },
        second,
      ],
      partial: false,
    });
    assert.deepEqual(await read('/api/usage'), result);
    assert.deepEqual((await read('/api/state')).usage, [account]);
  } finally {
    await app.close();
  }
});

test('API equivalents count the cache read discount and both write rates exactly once', () => {
  const counts = { input: 1_000_000, cached: 500_000, output: 100_000, turns: 2 };
  assert.deepEqual(estimateUsage('codex', 'gpt-6.3-astra', counts), { cost: 8.2, savings: 3.8 });
  // 200K regular input, 500K reads, 200K short and 100K long writes plus 100K output.
  assert.deepEqual(
    estimateUsage('claude', 'claude-fable-5-2', {
      ...counts,
      cacheWrite: 300_000,
      cacheWrite1h: 100_000,
    }),
    { cost: 9.3, savings: 3.9 },
  );
  assert.deepEqual(estimateUsage('claude', 'claude-opus-4-5-20251101', counts), {
    cost: 5.25,
    savings: 2.25,
  });
  assert.equal(estimateUsage('claude', 'fable', counts), undefined);
  assert.equal(estimateUsage('codex', 'claude-fable-5-2', counts), undefined);
  assert.equal(estimateUsage('codex', 'gpt-6.3-astra-custom', counts), undefined);
  assert.equal(estimateUsage('claude', 'claude-fable-5-2', { ...counts, cacheWrite: 600_000 }), undefined);
});

test('unreadable projects make the report partial and can recover without restarting', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-meter-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const broken = join(root, 'c'.repeat(64) + '.sqlite');
  writeFileSync(broken, 'not a database');
  const report = usageReport(
    root,
    () => [join(root, 'active.sqlite')],
    () => [],
  );
  assert.deepEqual(await report(), { partial: true, usage: [] });
  rmSync(broken);
  assert.deepEqual(await report(), { partial: false, usage: [] });
});

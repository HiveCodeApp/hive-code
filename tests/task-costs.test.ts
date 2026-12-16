import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import {
  taskCostMaxAge,
  taskCostMaxOverhead,
  taskCostPeers,
  taskCostRows,
  taskCostSamples,
  taskCosts,
} from '../packages/worker/src/task-costs.ts';

const peer = (n: number) => createHash('sha256').update(`peer-${n}`).digest('base64url');
const count = (db: DatabaseSync) => Number(db.prepare('SELECT count(*) AS n FROM task_costs').get()!.n);
const t0 = 1_800_000_000_000;
const A = peer(1);
const B = peer(2);

function memory(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => {
    try {
      db.close();
    } catch {
      /* Already closed by the test. */
    }
  });
  return db;
}

test('reports the median successful overhead and the rate over all results', (t) => {
  const costs = taskCosts(memory(t));
  assert.deepEqual(costs.read([A], t0), {});

  costs.record(A, 300, true, t0);
  costs.record(A, 100, true, t0 + 1);
  costs.record(A, 5000, false, t0 + 2);
  costs.record(A, 200, true, t0 + 3);
  assert.deepEqual(costs.read([A, B], t0 + 4), {
    [A]: { samples: 4, overheadMs: 200, successRate: 0.75 },
  });

  // An even count takes the rounded mean of the middle pair.
  costs.record(A, 251, true, t0 + 5);
  assert.equal(costs.read([A], t0 + 6)[A]!.overheadMs, 226);
  assert.ok(Number.isInteger(costs.read([A], t0 + 6)[A]!.overheadMs));

  costs.record(B, 900, false, t0);
  costs.record(B, Number.NaN, false, t0);
  assert.deepEqual(costs.read([B], t0 + 1)[B], { samples: 2, overheadMs: 0, successRate: 0 });
});

test('keeps only the last twelve results for a peer', (t) => {
  const db = memory(t);
  const costs = taskCosts(db);
  for (let i = 0; i < 5; i++) costs.record(A, 9000, false, t0 + i);
  for (let i = 0; i < taskCostSamples; i++) costs.record(A, 100 + i, true, t0 + 10 + i);
  assert.equal(count(db), taskCostSamples);
  const cost = costs.read([A], t0 + 100)[A]!;
  assert.equal(cost.samples, taskCostSamples);
  assert.equal(cost.successRate, 1);
  assert.equal(cost.overheadMs, 106);
});

test('expires results after seven days', (t) => {
  const db = memory(t);
  const costs = taskCosts(db);
  costs.record(A, 100, true, t0);
  costs.record(A, 300, true, t0 + 1000);
  assert.equal(costs.read([A], t0 + taskCostMaxAge - 1)[A]!.samples, 2);
  // Reading hides an expired result without needing a write.
  assert.deepEqual(costs.read([A], t0 + taskCostMaxAge)[A], { samples: 1, overheadMs: 300, successRate: 1 });
  assert.deepEqual(costs.read([A], t0 + taskCostMaxAge + 1000), {});
  assert.equal(count(db), 2);
  // The next record removes expired rows for every peer.
  costs.record(B, 50, true, t0 + taskCostMaxAge + 1000);
  assert.equal(count(db), 1);
});

test('bounds the rows kept over all peers', (t) => {
  const db = memory(t);
  const costs = taskCosts(db);
  for (let i = 0; i < taskCostRows + 40; i++) costs.record(peer(1000 + i), 10, true, t0 + i);
  assert.equal(count(db), taskCostRows);
  assert.deepEqual(costs.read([peer(1000)], t0 + 5000), {});
  assert.equal(
    costs.read([peer(1000 + taskCostRows + 39)], t0 + 5000)[peer(1000 + taskCostRows + 39)]!.samples,
    1,
  );

  // One read answers a bounded number of peers, and a repeated peer costs nothing.
  const all = Array.from({ length: taskCostRows + 40 }, (_, i) => peer(1000 + taskCostRows + 39 - i));
  assert.equal(Object.keys(costs.read([all[0]!, all[0]!, ...all], t0 + 5000)).length, taskCostPeers);
});

test('ignores invalid input', (t) => {
  const db = memory(t);
  const costs = taskCosts(db);
  const bad = [
    '',
    'short',
    `${A}x`,
    A.slice(0, 42) + '=',
    A.slice(0, 42) + '+',
    // 43 characters of the right alphabet whose last one carries stray bits.
    A.slice(0, 42) + 'B',
    '__proto__',
    undefined,
    null,
    7,
    {},
  ];
  assert.notEqual(Buffer.from(A.slice(0, 42) + 'B', 'base64url').toString('base64url'), A.slice(0, 42) + 'B');
  for (const id of bad) {
    assert.doesNotThrow(() => costs.record(id as string, 100, true, t0));
    assert.doesNotThrow(() => costs.forget(id as string));
    assert.deepEqual(costs.read([id as string], t0), {});
  }
  for (const overhead of [-1, Number.NaN, Infinity, taskCostMaxOverhead + 1, '100', null, undefined])
    costs.record(A, overhead as number, true, t0);
  for (const now of [-1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', undefined])
    costs.record(A, 100, true, now as number);
  for (const success of [1, 0, 'true', null, undefined])
    costs.record(A, 100, success as unknown as boolean, t0);
  assert.equal(count(db), 0);

  costs.record(A, taskCostMaxOverhead, true, t0);
  costs.record(A, 0.4, true, t0);
  assert.equal(count(db), 2);
  assert.ok(
    db
      .prepare('SELECT overhead_ms FROM task_costs')
      .all()
      .every((row) => Number.isInteger(row.overhead_ms)),
  );
  for (const now of [-1, 1.5, Number.NaN, undefined]) assert.deepEqual(costs.read([A], now as number), {});
  assert.deepEqual(costs.read(undefined as unknown as string[], t0), {});
  assert.deepEqual(costs.read(A as unknown as string[], t0), {});
});

test('survives a clock that moves backwards', (t) => {
  const db = memory(t);
  const costs = taskCosts(db);
  const ahead = t0 + 30 * taskCostMaxAge;
  costs.record(A, 100, true, ahead);
  // Still reported once the clock is corrected.
  assert.equal(costs.read([A], t0)[A]!.samples, 1);
  // The next record pulls the stray time back, so it expires a week from now, not in months.
  costs.record(A, 300, true, t0);
  assert.equal(Number(db.prepare('SELECT max(at) AS at FROM task_costs').get()!.at), t0);
  assert.equal(costs.read([A], t0 + 1)[A]!.samples, 2);
  assert.deepEqual(costs.read([A], t0 + taskCostMaxAge), {});
});

test('keeps results across a restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-task-costs-'));
  const file = join(dir, 'device-link.sqlite');
  let db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const first = taskCosts(db);
  first.record(A, 120, true, t0);
  first.record(A, 0, false, t0 + 1);
  db.close();
  db = new DatabaseSync(file);
  const second = taskCosts(db);
  assert.deepEqual(second.read([A], t0 + 2), { [A]: { samples: 2, overheadMs: 120, successRate: 0.5 } });
  second.record(A, 80, true, t0 + 3);
  assert.equal(second.read([A], t0 + 4)[A]!.overheadMs, 100);
});

test('forgets a revoked peer and nothing else', (t) => {
  const db = memory(t);
  const costs = taskCosts(db);
  costs.record(A, 100, true, t0);
  costs.record(A, 100, false, t0);
  costs.record(B, 700, true, t0);
  costs.forget(A);
  assert.deepEqual(costs.read([A, B], t0 + 1), { [B]: { samples: 1, overheadMs: 700, successRate: 1 } });
  assert.equal(Number(db.prepare('SELECT count(*) AS n FROM task_costs WHERE peer=?').get(A)!.n), 0);
  costs.forget(A);
  // A peer trusted again starts from nothing.
  costs.record(A, 40, true, t0 + 2);
  assert.deepEqual(costs.read([A], t0 + 3)[A], { samples: 1, overheadMs: 40, successRate: 1 });
});

test('stores a device id, a duration, an outcome and a time, nothing more', (t) => {
  const db = memory(t);
  taskCosts(db).record(A, 100, true, t0);
  const columns = db
    .prepare("SELECT name FROM pragma_table_info('task_costs')")
    .all()
    .map((row) => row.name);
  assert.deepEqual(columns.sort(), ['at', 'id', 'ok', 'overhead_ms', 'peer']);
});

test('never throws when the store is unavailable', (t) => {
  const closed = new DatabaseSync(':memory:');
  closed.close();
  const dead = taskCosts(closed);
  assert.doesNotThrow(() => dead.record(A, 100, true, t0));
  assert.deepEqual(dead.read([A], t0), {});
  assert.doesNotThrow(() => dead.forget(A));

  // A store that fails after setup is just as quiet.
  const db = new DatabaseSync(':memory:');
  const costs = taskCosts(db);
  costs.record(A, 100, true, t0);
  db.close();
  assert.doesNotThrow(() => costs.record(A, 100, true, t0));
  assert.deepEqual(costs.read([A], t0), {});
  assert.doesNotThrow(() => costs.forget(A));

  // Setup is retried after a failure, so a table dropped by someone else costs one sample.
  const live = memory(t);
  const again = taskCosts(live);
  live.exec('DROP TABLE task_costs');
  assert.doesNotThrow(() => again.record(A, 100, true, t0));
  again.record(A, 100, true, t0);
  assert.deepEqual(again.read([A], t0), { [A]: { samples: 1, overheadMs: 100, successRate: 1 } });
});

test('a temporary loss stops affecting automatic placement after 30 minutes', (t) => {
  const costs = taskCosts(memory(t));
  costs.record(A, 500, true, t0);
  costs.record(A, 0, false, t0 + 10);
  assert.equal(costs.read([A], t0 + 30 * 60000)[A].successRate, 0.5);
  assert.deepEqual(costs.read([A], t0 + 30 * 60000 + 10)[A], { samples: 1, successRate: 1, overheadMs: 500 });
});

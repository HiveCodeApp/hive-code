import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LeaseBook } from '../packages/worker/src/leases.ts';
import { openTaskLeases } from '../packages/worker/src/task-leases.ts';

const project = 'a'.repeat(64);
const worker = Buffer.alloc(32, 1).toString('base64url');
const other = Buffer.alloc(32, 2).toString('base64url');
const first = 'a'.repeat(32);
const second = 'b'.repeat(32);
const third = 'c'.repeat(32);
const digest = 'd'.repeat(64);

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hive-task-leases-'));
  const time = { now: 1_000_000 };
  const opened: ReturnType<typeof openTaskLeases>[] = [];
  const open = (scope = project) => {
    const leases = openTaskLeases(root, scope, () => time.now);
    opened.push(leases);
    return leases;
  };
  t.after(() => {
    for (const leases of opened) leases.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, time, open };
}

test('one offer and claim per transfer, one charged attempt per worker, one immutable digest', (t) => {
  const { open } = setup(t);
  const leases = open();
  assert.equal(leases.inspect(first), undefined);
  const r = leases.reserve(first, worker);
  assert.throws(() => leases.reserve(first, worker));
  assert.throws(() => leases.reserve(first, other));
  assert.throws(() => leases.reserve(second, worker));
  assert.throws(() => leases.claim({ ...r, worker: other }));
  assert.throws(() => leases.claim({ ...r, generation: r.generation + 1 }));
  assert.throws(() => leases.claim({ ...r, transfer: second }));
  assert.throws(() => leases.cancel({ ...r, leaseId: 'wrong' }));
  assert.deepEqual(leases.inspect(first), { state: 'reserved' });
  const ticket = leases.claim(r);
  assert.throws(() => leases.claim(r));
  assert.throws(() => leases.reserve(second, worker));
  for (const invalid of [
    { ...ticket, worker: other },
    { ...ticket, generation: ticket.generation + 1 },
    { ...ticket, leaseId: 'wrong' },
    { ...ticket, transfer: second },
    { ...ticket, fence: ticket.fence + 1 },
  ]) {
    assert.throws(() => leases.heartbeat(invalid));
    assert.throws(() => leases.complete(invalid, digest));
  }
  assert.throws(() => leases.complete(ticket, digest.toUpperCase()));
  assert.deepEqual(leases.inspect(first), { state: 'running' });
  leases.complete(ticket, digest);
  leases.complete(ticket, digest);
  assert.throws(() => leases.complete(ticket, 'e'.repeat(64)));
  assert.throws(() => leases.reserve(first, worker));
  assert.throws(() => leases.heartbeat(ticket));
  assert.throws(() => leases.abandon(first));
  assert.deepEqual(leases.outstanding(), []);
  const next = leases.claim(leases.reserve(second, worker));
  assert.equal(next.generation, r.generation);
  assert.ok(next.fence > ticket.fence);
  leases.close();
  const restarted = open();
  assert.deepEqual(restarted.inspect(first), { state: 'succeeded', digest });
  assert.throws(() => restarted.complete(ticket, digest));
  assert.throws(() => restarted.reserve(first, other));
});

test('claim expires at 180s and only a heartbeat moves the 90s running deadline', (t) => {
  const { time, open } = setup(t);
  const leases = open();
  const expired = leases.reserve(first, worker);
  time.now += 180_000;
  assert.throws(() => leases.claim(expired));
  assert.deepEqual(leases.inspect(first), { state: 'expired' });
  assert.throws(() => leases.reserve(first, worker));
  const active = leases.reserve(second, worker);
  time.now += 179_999;
  const ticket = leases.claim(active);
  time.now += 89_999;
  leases.heartbeat(ticket);
  time.now += 89_999;
  assert.deepEqual(leases.inspect(second), { state: 'running' });
  assert.equal(leases.outstanding()[0].state, 'running');
  assert.throws(() => leases.heartbeat({ ...ticket, fence: ticket.fence + 1 }));
  time.now++;
  assert.throws(() => leases.complete(ticket, digest));
  assert.throws(() => leases.heartbeat(ticket));
  time.now += 24 * 60 * 60_000;
  assert.deepEqual(leases.inspect(second), { state: 'uncertain' });
  assert.throws(() => leases.reserve(third, worker));
  leases.abandon(second);
  assert.deepEqual(leases.inspect(second), { state: 'abandoned' });
  assert.throws(() => leases.reserve(second, worker));
  leases.reserve(third, worker);
});

test('a cancelled reservation is free, a cancelled claim is held for explicit inspection', (t) => {
  const { time, open } = setup(t);
  const leases = open();
  const reserved = leases.reserve(first, worker);
  assert.throws(() => leases.abandon(first));
  leases.cancel(reserved);
  assert.deepEqual(leases.inspect(first), { state: 'cancelled' });
  assert.deepEqual(leases.outstanding(), []);
  assert.throws(() => leases.claim(reserved));
  assert.throws(() => leases.reserve(first, worker));
  const next = leases.reserve(second, worker);
  const ticket = leases.claim(next);
  const unrelated = leases.claim(leases.reserve(third, other));
  assert.throws(() => leases.abandon(second));
  leases.cancel(next);
  leases.cancel(next);
  assert.throws(() => leases.heartbeat(ticket));
  assert.throws(() => leases.complete(ticket, digest));
  assert.throws(() => leases.reserve('f'.repeat(32), worker));
  assert.deepEqual(leases.outstanding(), [
    { transfer: second, worker, state: 'uncertain', createdAt: time.now },
    { transfer: third, worker: other, state: 'running', createdAt: time.now },
  ]);
  leases.abandon(second);
  assert.throws(() => leases.complete(ticket, digest));
  assert.deepEqual(leases.inspect(second), { state: 'abandoned' });
  leases.complete(unrelated, digest);
  assert.deepEqual(leases.outstanding(), []);
});

test('early abandonment requires both the exact cancellation and the current owner generation', (t) => {
  const { root, time } = setup(t);
  const book = new LeaseBook({ file: join(root, 'guard.sqlite'), clock: () => time.now });
  try {
    const generation = book.generation();
    book.setWorker(worker, { classes: { task: 1 } });
    const request = book.request({
      requestId: first,
      jobId: first,
      workerId: worker,
      jobClass: 'task',
      generation,
    });
    assert.ok(request.ok);
    const id = request.lease.leaseId;
    assert.ok(book.claim(id, worker, first).ok);
    assert.equal(book.abandon(id, 'active', { generation }).ok, false);
    assert.ok(book.cancel(id).ok);
    assert.equal(book.abandon(id, 'no opt-in').ok, false);
    assert.equal(book.abandon(id, 'stale', { generation: generation - 1 }).ok, false);
    assert.equal(book.get(id)?.state, 'running');
    assert.ok(book.abandon(id, 'inspected', { generation }).ok);
    assert.equal(book.get(id)?.state, 'abandoned');
  } finally {
    book.close();
  }
});

test('a new owner finds orphaned work and fences old handles in just its own project', (t) => {
  const { time, open } = setup(t);
  const original = open();
  const elsewhere = open('b'.repeat(64));
  const ticket = original.claim(original.reserve(first, worker));
  const twin = elsewhere.claim(elsewhere.reserve(first, worker));
  assert.throws(() => elsewhere.complete(ticket, digest));
  const pending = original.reserve(second, other);
  const replacement = open();
  assert.deepEqual(replacement.inspect(second), { state: 'cancelled' });
  assert.deepEqual(replacement.outstanding(), [
    { transfer: first, worker, state: 'uncertain', createdAt: time.now },
  ]);
  assert.throws(() => original.claim(pending));
  assert.throws(() => original.reserve(third, other));
  assert.throws(() => original.heartbeat(ticket));
  assert.throws(() => original.complete(ticket, digest));
  assert.throws(() => original.cancel(ticket));
  assert.throws(() => original.abandon(first));
  assert.throws(() => replacement.complete(ticket, digest));
  assert.throws(() => replacement.reserve(third, worker));
  replacement.close();
  const owner = open();
  assert.deepEqual(owner.inspect(first), { state: 'uncertain' });
  owner.abandon(first);
  assert.throws(() => owner.reserve(first, worker));
  const fresh = owner.claim(owner.reserve(third, worker));
  assert.ok(fresh.generation > ticket.generation);
  assert.ok(fresh.fence > ticket.fence);
  elsewhere.complete(twin, digest);
  owner.complete(fresh, digest);
});

test('the private ledger rejects links and accepts only fixed-format identifiers and a digest', (t) => {
  const { root, open } = setup(t);
  const marker = 'never-store-this-message';
  assert.throws(() => open('../' + marker));
  assert.deepEqual(readdirSync(root), []);
  const leases = open();
  assert.throws(() => leases.reserve(marker, worker));
  assert.throws(() => leases.reserve(first, marker));
  assert.throws(() => leases.reserve(first, 'A'.repeat(42) + 'B'));
  const extra = { ...leases.reserve(first, worker), prompt: marker };
  const ticket = leases.claim(extra);
  assert.throws(() => leases.complete(ticket, marker));
  leases.complete(ticket, digest);
  leases.close();
  assert.throws(() => leases.reserve(second, worker));
  for (const name of readdirSync(root)) {
    const file = join(root, name);
    assert.equal(readFileSync(file).includes(marker), false);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  }
  const linked = join(root, 'linked');
  writeFileSync(linked, marker, { mode: 0o600 });
  linkSync(linked, join(root, 'task-leases-' + 'b'.repeat(64) + '.sqlite'));
  assert.throws(() => open('b'.repeat(64)), /Unsafe/);
  assert.equal(readFileSync(linked, 'utf8'), marker);
});

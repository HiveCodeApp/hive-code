import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { workerRouting } from '../apps/server/src/worker-routing.ts';

const trusted = () => true;
const off = { allowed: [], scopes: {} };

test('legacy grants survive upgrades and restricted workers disappear from the legacy allowlist', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-routing-'));
  const file = join(root, 'device-link.sqlite');
  let db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  db.exec(`CREATE TABLE project_workers(
      project TEXT NOT NULL, peer TEXT NOT NULL, PRIMARY KEY(project,peer)
    ) STRICT;
    INSERT INTO project_workers VALUES ('project','worker'), ('project','other')`);
  const before = workerRouting(db).forProject('project', trusted);
  assert.deepEqual(before.routing(), { allowed: ['other', 'worker'], scopes: {} });
  before.setScope('worker', 'all', 'gpu');
  db.close();
  db = new DatabaseSync(file);
  const legacy = db.prepare('SELECT peer FROM project_workers WHERE project=? AND peer=?');
  assert.equal(legacy.get('project', 'worker'), undefined);
  assert.ok(legacy.get('project', 'other'));

  const after = workerRouting(db).forProject('project', trusted);
  assert.deepEqual(after.routing(), { allowed: ['other', 'worker'], scopes: { worker: 'gpu' } });
  after.setScope('worker', 'gpu', 'all');
  assert.ok(legacy.get('project', 'worker'));
  assert.deepEqual(after.routing(), { allowed: ['other', 'worker'], scopes: {} });
});

test('a stale save cannot replace a newer rule, enable a disabled worker or bypass trust', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let paired = true;
  const workers = workerRouting(db);
  const a = workers.forProject('project', () => paired);
  const b = workers.forProject('project', () => paired);
  assert.throws(() => a.setScope('worker', 'all', 'required'));
  a.setAllowed('worker', true);
  a.setScope('worker', 'all', 'required');
  b.setAllowed('worker', true);
  assert.throws(() => b.setScope('worker', 'all', 'gpu'));
  assert.deepEqual(b.routing(), { allowed: ['worker'], scopes: { worker: 'required' } });
  b.setScope('worker', 'required', 'build-test');
  assert.throws(() => a.setScope('worker', 'required', 'all'));
  paired = false;
  assert.deepEqual(a.routing(), off);
  assert.throws(() => a.setScope('worker', 'build-test', 'all'));
  assert.throws(() => b.setAllowed('worker', true));
  paired = true;
  b.setAllowed('worker', false);
  assert.throws(() => a.setScope('worker', 'build-test', 'all'));
  assert.deepEqual(a.routing(), off);
});

test('off clears both rows in one project and revocation clears the peer in every project', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const workers = workerRouting(db);
  const a = workers.forProject('a', trusted);
  const b = workers.forProject('b', trusted);
  a.setAllowed('worker', true);
  a.setScope('worker', 'all', 'gpu');
  assert.deepEqual(b.routing(), off);
  b.setAllowed('worker', true);
  b.setAllowed('other', true);

  // Another build wrote a conflicting grant while this one was open.
  db.exec("INSERT INTO project_workers VALUES ('a','worker')");
  assert.deepEqual(a.routing(), { allowed: ['worker'], scopes: { worker: 'gpu' } });
  a.setAllowed('worker', false);
  assert.deepEqual(a.routing(), off);
  assert.deepEqual(b.routing(), { allowed: ['other', 'worker'], scopes: {} });

  a.setAllowed('worker', true);
  a.setScope('worker', 'all', 'build-test');
  workers.forget('worker');
  assert.deepEqual(a.routing(), off);
  assert.deepEqual(b.routing(), { allowed: ['other'], scopes: {} });
});

test('unknown or damaged rules mask duplicate grants and cannot be widened by a retry', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const project = workerRouting(db).forProject('a', trusted);
  db.exec('PRAGMA ignore_check_constraints=ON');
  for (const value of ['future', 'all', '', 'gpu\0tail']) {
    db.prepare("INSERT INTO project_worker_scopes VALUES ('a','worker',?)").run(value);
    db.exec("INSERT INTO project_workers VALUES ('a','worker')");
    assert.deepEqual(project.routing(), off);
    assert.throws(() => project.setScope('worker', 'all', 'gpu'));
    project.setAllowed('worker', true);
    assert.deepEqual(project.routing(), off);
    project.setAllowed('worker', false);
  }
  project.setAllowed('worker', true);
  assert.deepEqual(project.routing(), { allowed: ['worker'], scopes: {} });
});

test('a failed scope write rolls back removal of the previous grant', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const project = workerRouting(db).forProject('a', trusted);
  project.setAllowed('worker', true);
  db.exec(`CREATE TRIGGER fail_write BEFORE INSERT ON project_worker_scopes
    BEGIN SELECT RAISE(ABORT, 'write failed'); END`);
  assert.throws(() => project.setScope('worker', 'all', 'gpu'), /write failed/);
  assert.deepEqual(project.routing(), { allowed: ['worker'], scopes: {} });
});

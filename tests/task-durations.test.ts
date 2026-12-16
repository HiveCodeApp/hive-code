import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import {
  taskDurationMachines,
  taskDurationMaxAge,
  taskDurationMaxMs,
  taskDurationRows,
  taskDurationSamples,
  taskDurations,
} from '../packages/worker/src/task-durations.ts';

const project = (n: number) => createHash('sha256').update(`project-${n}`).digest('hex');
const peer = (n: number) => createHash('sha256').update(`peer-${n}`).digest('base64url');
const count = (db: DatabaseSync) => Number(db.prepare('SELECT count(*) AS n FROM task_durations').get()!.n);
const t0 = 1_800_000_000_000;
const P = project(1);
const Q = project(2);
const A = peer(1);
const B = peer(2);
const ML = 'codex:ml:gpu:cuda:torch';
const TEST = 'demo:test:cpu:any:plain';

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

test('reports the median, shortest and longest run by machine and key', (t) => {
  const durations = taskDurations(memory(t));
  assert.deepEqual(durations.read(P, ['local', A], t0), {});

  durations.record(P, 'local', ML, 300, t0);
  durations.record(P, 'local', ML, 100, t0 + 1);
  durations.record(P, 'local', ML, 200, t0 + 2);
  durations.record(P, 'local', TEST, 40, t0 + 3);
  durations.record(P, A, ML, 5000, t0 + 4);
  assert.deepEqual(durations.read(P, ['local', A, B], t0 + 5), {
    local: {
      [ML]: { samples: 3, medianMs: 200, lowMs: 100, highMs: 300 },
      [TEST]: { samples: 1, medianMs: 40, lowMs: 40, highMs: 40 },
    },
    [A]: { [ML]: { samples: 1, medianMs: 5000, lowMs: 5000, highMs: 5000 } },
  });

  // An even count takes the rounded mean of the middle pair.
  durations.record(P, 'local', ML, 251, t0 + 6);
  const even = durations.read(P, ['local'], t0 + 7).local![ML]!;
  assert.deepEqual(even, { samples: 4, medianMs: 226, lowMs: 100, highMs: 300 });
  assert.ok(Number.isInteger(even.medianMs));
});

test('keeps a project, a machine and a key apart', (t) => {
  const durations = taskDurations(memory(t));
  durations.record(P, A, ML, 100, t0);
  durations.record(Q, A, ML, 900, t0);
  durations.record(P, B, ML, 500, t0);

  assert.deepEqual(durations.read(P, [A], t0 + 1), {
    [A]: { [ML]: { samples: 1, medianMs: 100, lowMs: 100, highMs: 100 } },
  });
  assert.deepEqual(durations.read(Q, [A, B], t0 + 1), {
    [A]: { [ML]: { samples: 1, medianMs: 900, lowMs: 900, highMs: 900 } },
  });
  assert.deepEqual(durations.read(project(3), [A, B, 'local'], t0 + 1), {});
});

test('keeps only the last nine runs of a key', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  assert.equal(taskDurationSamples, 9);
  for (let i = 0; i < 4; i++) durations.record(P, A, ML, 90_000, t0 + i);
  for (let i = 0; i < 9; i++) durations.record(P, A, ML, 10 + i, t0 + 10 + i);
  // Another key, machine or project does not push these out.
  durations.record(P, A, TEST, 7, t0 + 30);
  durations.record(P, B, ML, 7, t0 + 30);
  durations.record(Q, A, ML, 7, t0 + 30);

  assert.deepEqual(durations.read(P, [A], t0 + 40)[A]![ML], {
    samples: 9,
    medianMs: 14,
    lowMs: 10,
    highMs: 18,
  });
  assert.equal(count(db), 12);
});

test('counts seven days, without the exact edge and without the future', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  assert.equal(taskDurationMaxAge, 7 * 24 * 60 * 60_000);
  durations.record(P, A, ML, 100, t0);
  durations.record(P, A, ML, 300, t0 + 10);

  // Ahead of the reader's clock: not counted yet.
  assert.deepEqual(durations.read(P, [A], t0 - 1), {});
  assert.equal(durations.read(P, [A], t0)[A]![ML]!.samples, 1);
  assert.equal(durations.read(P, [A], t0 + 10)[A]![ML]!.samples, 2);

  assert.equal(durations.read(P, [A], t0 + taskDurationMaxAge - 1)[A]![ML]!.samples, 2);
  // Exactly a week old is out.
  assert.deepEqual(durations.read(P, [A], t0 + taskDurationMaxAge)[A]![ML], {
    samples: 1,
    medianMs: 300,
    lowMs: 300,
    highMs: 300,
  });
  assert.deepEqual(durations.read(P, [A], t0 + taskDurationMaxAge + 10), {});

  // The next record clears what has aged out, whoever it is for.
  durations.record(Q, B, TEST, 5, t0 + taskDurationMaxAge + 10);
  assert.equal(count(db), 1);
});

test('drops a run stamped far ahead of the clock', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  durations.record(P, A, ML, 100, t0 + 10 * taskDurationMaxAge);
  durations.record(P, A, ML, 200, t0);
  assert.equal(count(db), 1);
  assert.deepEqual(durations.read(P, [A], t0 + 1)[A]![ML], {
    samples: 1,
    medianMs: 200,
    lowMs: 200,
    highMs: 200,
  });
});

test('accepts a duration up to one hour and stores whole milliseconds', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  assert.equal(taskDurationMaxMs, 60 * 60_000);
  for (const ms of [0, -1, -0.4, taskDurationMaxMs + 1, Number.NaN, Infinity, -Infinity]) {
    durations.record(P, A, ML, ms, t0);
  }
  assert.equal(count(db), 0);

  durations.record(P, A, ML, taskDurationMaxMs, t0);
  durations.record(P, A, ML, 1.6, t0);
  durations.record(P, A, ML, 0.2, t0);
  assert.deepEqual(durations.read(P, [A], t0)[A]![ML], {
    samples: 3,
    medianMs: 2,
    lowMs: 1,
    highMs: taskDurationMaxMs,
  });
  const stored = db.prepare('SELECT ms FROM task_durations ORDER BY id').all();
  assert.deepEqual(
    stored.map((row) => row.ms),
    [taskDurationMaxMs, 2, 1],
  );
});

test('ignores malformed input without throwing', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  const anything = (value: unknown) => value as never;

  const projects = [
    '',
    'abc',
    P.toUpperCase(),
    P.slice(1),
    `${P}0`,
    `${P.slice(0, 63)}g`,
    '/home/someone/project',
    null,
    undefined,
    7,
    {},
    [P],
  ];
  for (const bad of projects) {
    durations.record(anything(bad), A, ML, 100, t0);
    assert.deepEqual(durations.read(anything(bad), [A], t0), {});
  }

  const machines = [
    '',
    'Local',
    'local ',
    'remote',
    A.slice(1),
    `${A}A`,
    `${A.slice(0, 42)}=`,
    // 43 characters of the right alphabet whose last one carries stray bits.
    `${'A'.repeat(42)}B`,
    null,
    undefined,
    7,
    {},
  ];
  for (const bad of machines) {
    durations.record(P, anything(bad), ML, 100, t0);
    durations.forget(anything(bad));
    assert.deepEqual(durations.read(P, [anything(bad)], t0), {});
  }

  const keys = [
    '',
    'codex',
    'codex:ml:gpu:cuda',
    'codex:ml:gpu:cuda:torch:extra',
    'other:ml:gpu:cuda:torch',
    'codex:chat:gpu:cuda:torch',
    'codex:ml:tpu:cuda:torch',
    'codex:ml:gpu:vulkan:torch',
    'codex:ml:gpu:cuda:jax',
    'CODEX:ml:gpu:cuda:torch',
    ' codex:ml:gpu:cuda:torch',
    'codex:ml:gpu:cuda:torch\n',
    'codex:ml:gpu:cuda:torch\nplain',
    '__proto__',
    null,
    undefined,
    7,
    {},
  ];
  for (const bad of keys) durations.record(P, A, anything(bad), 100, t0);

  for (const bad of [0, -1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', null, undefined]) {
    durations.record(P, A, ML, 100, anything(bad));
    assert.deepEqual(durations.read(P, [A], anything(bad)), {});
  }
  for (const bad of ['100', null, undefined, {}, [100], true]) {
    durations.record(P, A, ML, anything(bad), t0);
  }
  for (const bad of [null, undefined, A, 7, {}, new Set([A])]) {
    assert.deepEqual(durations.read(P, anything(bad), t0), {});
  }
  assert.equal(count(db), 0);

  // Every part of a key takes each of its words.
  const valid = [
    'demo:general:cpu:any:plain',
    'codex:build:cpu:any:plain',
    'claude:test:gpu:rocm:plain',
    'claude:ml:gpu:metal:torch',
    'codex:graphics:gpu:cuda:plain',
    'demo:compute:gpu:cuda:torch',
  ];
  for (const key of valid) durations.record(P, 'local', key, 100, 1);
  assert.deepEqual(Object.keys(durations.read(P, ['local'], 1).local!).sort(), [...valid].sort());
});

test('ignores stored rows that something else wrote badly', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  durations.record(P, A, ML, 100, t0);
  const add = db.prepare('INSERT INTO task_durations(project, machine, key, at, ms) VALUES(?,?,?,?,?)');
  add.run(P, A, '__proto__', t0, 100);
  add.run(P, A, 'a prompt someone typed', t0, 100);
  add.run(P, A, ML, t0, 0);
  add.run(P, A, ML, t0, -5);
  add.run(P, A, ML, t0, taskDurationMaxMs + 1);

  const read = durations.read(P, [A], t0);
  assert.deepEqual(read, { [A]: { [ML]: { samples: 1, medianMs: 100, lowMs: 100, highMs: 100 } } });
  assert.equal(Object.getPrototypeOf(read[A]), Object.prototype);
});

test('keeps at most 1024 rows over everything', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  assert.equal(taskDurationRows, 1024);
  const extra = 40;
  for (let i = 0; i < taskDurationRows + extra; i++) durations.record(project(1000 + i), A, ML, 1 + i, t0);

  assert.equal(count(db), taskDurationRows);
  // The oldest rows went first.
  assert.deepEqual(durations.read(project(1000), [A], t0), {});
  assert.deepEqual(durations.read(project(1000 + extra - 1), [A], t0), {});
  assert.equal(durations.read(project(1000 + extra), [A], t0)[A]![ML]!.medianMs, 1 + extra);
  assert.equal(
    durations.read(project(1000 + taskDurationRows + extra - 1), [A], t0)[A]![ML]!.medianMs,
    taskDurationRows + extra,
  );
});

test('answers for at most 65 machines in one read', (t) => {
  const durations = taskDurations(memory(t));
  assert.equal(taskDurationMachines, 65);
  const peers = Array.from({ length: 70 }, (_, i) => peer(100 + i));
  for (const machine of ['local', ...peers]) durations.record(P, machine, TEST, 50, t0);
  durations.record(Q, peers[0]!, TEST, 999, t0);

  // Repeats and invalid entries do not use up the allowance.
  const asked = ['nope', 'local', 'local', peers[0]!, ...peers] as string[];
  const read = durations.read(P, asked, t0);
  assert.deepEqual(Object.keys(read).sort(), ['local', ...peers.slice(0, 64)].sort());
  assert.equal(read[peers[0]!]![TEST]!.medianMs, 50);
  assert.deepEqual(Object.keys(durations.read(P, peers.slice(64), t0)).sort(), peers.slice(64).sort());
});

test('forgets a machine in every project and nothing else', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  durations.record(P, A, ML, 100, t0);
  durations.record(P, A, TEST, 100, t0);
  durations.record(Q, A, ML, 100, t0);
  durations.record(P, B, ML, 200, t0);
  durations.record(P, 'local', ML, 300, t0);

  durations.forget(A);
  assert.deepEqual(durations.read(P, [A, B, 'local'], t0), {
    [B]: { [ML]: { samples: 1, medianMs: 200, lowMs: 200, highMs: 200 } },
    local: { [ML]: { samples: 1, medianMs: 300, lowMs: 300, highMs: 300 } },
  });
  assert.deepEqual(durations.read(Q, [A], t0), {});
  assert.equal(count(db), 2);

  durations.forget('local');
  durations.forget(peer(99));
  assert.equal(count(db), 1);
});

test('survives a restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-task-durations-'));
  let current: DatabaseSync | undefined;
  t.after(() => {
    if (current?.isOpen) current.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const file = join(dir, 'state.db');

  current = new DatabaseSync(file);
  const before = taskDurations(current);
  before.record(P, A, ML, 100, t0);
  before.record(P, A, ML, 300, t0 + 1);
  before.record(P, 'local', TEST, 20, t0 + 2);
  current.close();

  current = new DatabaseSync(file);
  const after = taskDurations(current);
  assert.deepEqual(after.read(P, [A, 'local'], t0 + 3), {
    [A]: { [ML]: { samples: 2, medianMs: 200, lowMs: 100, highMs: 300 } },
    local: { [TEST]: { samples: 1, medianMs: 20, lowMs: 20, highMs: 20 } },
  });

  // The limits still hold across the restart.
  for (let i = 0; i < taskDurationSamples; i++) after.record(P, A, ML, 50, t0 + 10 + i);
  assert.deepEqual(after.read(P, [A], t0 + 30)[A]![ML], {
    samples: taskDurationSamples,
    medianMs: 50,
    lowMs: 50,
    highMs: 50,
  });
  assert.equal(count(current), taskDurationSamples + 1);
});

test('does not throw when storage is closed, foreign or lost', (t) => {
  const closed = new DatabaseSync(':memory:');
  closed.close();
  const gone = taskDurations(closed);
  gone.record(P, A, ML, 100, t0);
  gone.forget(A);
  assert.deepEqual(gone.read(P, [A], t0), {});

  // A table of the same name with another shape is left alone.
  const foreign = memory(t);
  foreign.exec('CREATE TABLE task_durations(note TEXT)');
  const blocked = taskDurations(foreign);
  blocked.record(P, A, ML, 100, t0);
  blocked.forget(A);
  assert.deepEqual(blocked.read(P, [A], t0), {});
  assert.equal(count(foreign), 0);

  // A table dropped underneath costs one sample, then storage is set up again.
  const db = memory(t);
  const durations = taskDurations(db);
  durations.record(P, A, ML, 100, t0);
  db.exec('DROP TABLE task_durations');
  durations.record(P, A, ML, 200, t0 + 1);
  durations.record(P, A, ML, 300, t0 + 2);
  assert.deepEqual(durations.read(P, [A], t0 + 3), {
    [A]: { [ML]: { samples: 1, medianMs: 300, lowMs: 300, highMs: 300 } },
  });

  // Closed after use.
  db.close();
  durations.record(P, A, ML, 100, t0 + 4);
  durations.forget(A);
  assert.deepEqual(durations.read(P, [A], t0 + 5), {});
});

test('stores only a digest, a machine id, a fixed key, a time and a duration', (t) => {
  const db = memory(t);
  const durations = taskDurations(db);
  const anything = (value: unknown) => value as never;

  // Text that names a person, a folder or a request never gets in.
  durations.record('/home/someone/secret-project', A, ML, 100, t0);
  durations.record(P, 'someone@example.com', ML, 100, t0);
  durations.record(P, A, 'codex:ml:gpu:cuda:torch:fix the login bug', 100, t0);
  durations.record(P, A, 'fix the login bug', 100, t0);
  durations.record(P, A, anything({ prompt: 'fix the login bug' }), 100, t0);
  assert.equal(count(db), 0);

  durations.record(P, A, ML, 1234, t0);
  durations.record(P, 'local', TEST, 56, t0 + 1);

  const columns = db.prepare('PRAGMA table_info(task_durations)').all();
  assert.deepEqual(
    columns.map((column) => column.name),
    ['id', 'project', 'machine', 'key', 'at', 'ms'],
  );
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  assert.deepEqual(
    tables.map((table) => table.name),
    ['task_durations'],
  );
  const rows = db.prepare('SELECT project, machine, key, at, ms FROM task_durations ORDER BY id').all();
  assert.deepEqual(
    rows.map((row) => ({ ...row })),
    [
      { project: P, machine: A, key: ML, at: t0, ms: 1234 },
      { project: P, machine: 'local', key: TEST, at: t0 + 1, ms: 56 },
    ],
  );

  // A read gives back numbers under the ids it was asked about, and nothing more.
  const read = durations.read(P, [A, 'local'], t0 + 2);
  assert.deepEqual(Object.keys(read).sort(), [A, 'local'].sort());
  for (const keys of Object.values(read)) {
    for (const summary of Object.values(keys)) {
      assert.deepEqual(Object.keys(summary).sort(), ['highMs', 'lowMs', 'medianMs', 'samples']);
      for (const value of Object.values(summary)) assert.ok(Number.isSafeInteger(value));
    }
  }
});

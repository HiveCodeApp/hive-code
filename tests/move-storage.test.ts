import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { Engine } from '../packages/core/src/engine.ts';
import { Store } from '../packages/core/src/store.ts';

const first = 'Read [File 1]';
const hold = 'Hold until cancelled';
const next = 'Wait in the source queue';
const late = 'Reply emitted after cancellation';

async function projects(ctx: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-move-storage-'));
  const from = join(cwd, 'source.sqlite');
  const target = { db: join(cwd, 'target.sqlite'), from: 'Source', to: 'Target', isolated: false };
  const calls: string[] = [];
  const held: AbortSignal[] = [];
  let active: Engine | undefined;
  let observer: DatabaseSync | undefined;
  ctx.after(async () => {
    try {
      await active?.close();
    } finally {
      observer?.close();
      rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
    }
  });
  async function open(db = from) {
    await active?.close();
    active = undefined;
    active = new Engine({
      cwd,
      db,
      available: ['demo'],
      blocked: (count) => (count ? 'One turn at a time' : null),
      run: async ({ prompt, signal, emit }) => {
        calls.push(prompt);
        if (prompt === hold) {
          held.push(signal);
          await once(signal, 'abort', { signal: AbortSignal.timeout(10000) });
          emit({ type: 'text', text: late });
        } else emit({ type: 'text', text: 'Done' });
      },
    });
    return active;
  }

  const source = await open();
  const id = source.command(randomUUID(), {
    kind: 'create',
    provider: 'demo',
    prompt: first,
    attachments: [{ name: 'note.txt', marker: '[File 1]', data: Buffer.from('sample').toString('base64') }],
  });
  source.tick();
  await settle();
  assert.equal(source.list[0].status, 'idle');
  const file = source.list[0].messages.find((m) => m.attachments?.length)!.attachments![0].id;
  const sql = new DatabaseSync(from);
  observer = sql;
  // The destination has already committed. Roll back even the source attachment deletion.
  sql.exec(`CREATE TRIGGER reject_release AFTER INSERT ON events WHEN NEW.kind='moved-out'
    BEGIN SELECT RAISE(ABORT, 'simulated release failure'); END`);

  function failMove() {
    assert.equal(source.moveBlocker(id), null);
    assert.throws(() => source.moveThread(id, target));
    const db = new DatabaseSync(target.db, { readOnly: true });
    try {
      assert.ok(db.prepare('SELECT 1 FROM threads WHERE id=?').get(id));
      assert.ok(db.prepare('SELECT 1 FROM attachments WHERE id=?').get(file));
    } finally {
      db.close();
    }
  }
  async function checkStopped(engine: Engine) {
    assert.equal(engine.writeFailed, true);
    assert.equal(engine.storageFailureSignal.aborted, true);
    assert.equal(engine.list.find((t) => t.id === id)?.movingTo, 'target.sqlite');
    assert.equal(Buffer.from(engine.attachment(file)!.data).toString(), 'sample');
    const key = randomUUID();
    assert.throws(() => engine.command(key, { kind: 'send', id, mode: 'queue', prompt: 'Duplicate' }));
    assert.equal(engine.commandResult(key), null);
    const before = calls.slice();
    // Let the aborted adapter exit first, so a live slot cannot hide a dispatch.
    await settle();
    assert.equal(engine.liveCount, 0);
    engine.tick();
    await settle();
    assert.equal(engine.liveCount, 0);
    assert.deepEqual(calls, before);
    const row = sql.prepare("SELECT json_extract(data,'$.movingTo') AS dest FROM threads WHERE id=?").get(id);
    assert.equal(row?.dest, 'target.sqlite');
    assert.equal(
      sql.prepare("SELECT 1 FROM events WHERE kind IN ('moved-out','move-cancelled')").get(),
      undefined,
    );
  }
  return { source, target, id, file, open, failMove, checkStopped, calls, held, sql };
}

test('failed release stops the source and a failed recovery leaves only the target eligible to continue', async (ctx) => {
  const p = await projects(ctx);
  const create = (prompt: string) =>
    p.source.command(randomUUID(), { kind: 'create', provider: 'demo', prompt });
  const running = create(hold);
  p.source.tick();
  await settle();
  assert.equal(p.held.length, 1);
  const queued = create(next);
  p.failMove();
  assert.equal(p.held[0].aborted, true);
  await p.checkStopped(p.source);
  assert.equal(p.source.list.find((t) => t.id === running)?.status, 'interrupted');
  assert.ok(!p.source.list.some((t) => t.messages.some((m) => m.text.includes(late))));

  // The same disk fault persists during the first attempt to finish the move at startup.
  const failedBoot = await p.open();
  assert.equal(failedBoot.list.find((t) => t.id === queued)?.status, 'queued');
  p.sql.exec('DROP TRIGGER reject_release');
  await p.checkStopped(failedBoot);
  assert.deepEqual(p.calls, [first, hold]);

  const recovered = await p.open();
  assert.equal(recovered.writeFailed, false);
  assert.ok(!recovered.list.some((t) => t.id === p.id));
  assert.equal(recovered.attachment(p.file), undefined);
  assert.equal(recovered.list.find((t) => t.id === running)?.status, 'interrupted');
  assert.ok(!recovered.list.some((t) => t.messages.some((m) => m.text.includes(late))));
  assert.equal(p.sql.prepare("SELECT count(*) AS n FROM events WHERE kind='moved-out'").get()!.n, 1);
  recovered.tick();
  await settle();
  assert.deepEqual(p.calls, [first, hold, next]);

  const there = await p.open(p.target.db);
  assert.deepEqual(
    there.list.map((t) => t.id),
    [p.id],
  );
  assert.equal(there.list[0].movingTo, undefined);
  assert.equal(there.list[0].messages.filter((m) => m.text === first).length, 1);
  assert.equal(Buffer.from(there.attachment(p.file)!.data).toString(), 'sample');
  there.command(randomUUID(), { kind: 'send', id: p.id, mode: 'queue', prompt: 'Continue here' });
  there.tick();
  await settle();
  assert.deepEqual(p.calls, [first, hold, next, 'Continue here']);
});

test('an unreadable destination keeps the move pending until its copy can be verified', async (ctx) => {
  const p = await projects(ctx);
  p.failMove();
  p.sql.exec('DROP TRIGGER reject_release');
  // Make the lookup fail on all platforms without file permissions or an open write lock.
  const db = new DatabaseSync(p.target.db);
  try {
    db.exec('ALTER TABLE threads RENAME TO unavailable');
    const failedBoot = await p.open();
    await p.checkStopped(failedBoot);
    db.exec('ALTER TABLE unavailable RENAME TO threads');
  } finally {
    db.close();
  }
  const recovered = await p.open();
  assert.equal(recovered.writeFailed, false);
  assert.deepEqual(recovered.list, []);
  const there = await p.open(p.target.db);
  assert.deepEqual(
    there.list.map((t) => t.id),
    [p.id],
  );
  assert.deepEqual(p.calls, [first]);
});

test('repairing changed attachment data is required before releasing an interrupted move', async (ctx) => {
  const p = await projects(ctx);
  p.failMove();
  p.sql.exec('DROP TRIGGER reject_release');
  const disk = new DatabaseSync(p.target.db);
  try {
    disk.prepare('UPDATE attachments SET data=? WHERE id=?').run(Buffer.from('altered'), p.file);
    await p.checkStopped(await p.open());
    disk.prepare('UPDATE attachments SET data=? WHERE id=?').run(Buffer.from('sample'), p.file);
  } finally {
    disk.close();
  }
  const recovered = await p.open();
  assert.equal(recovered.writeFailed, false);
  assert.equal(recovered.list.length, 0);
  const target = await p.open(p.target.db);
  assert.equal(Buffer.from(target.attachment(p.file)!.data).toString(), 'sample');
});

test('a failed source journal stops the engine before any destination copy is written', async (ctx) => {
  const p = await projects(ctx);
  p.sql.exec(`CREATE TRIGGER reject_journal AFTER INSERT ON events WHEN NEW.kind='move'
    BEGIN SELECT RAISE(ABORT, 'simulated journal failure'); END`);
  assert.throws(() => p.source.moveThread(p.id, p.target), /Could not save the move/);
  assert.equal(p.source.writeFailed, true);
  assert.equal(p.source.list[0].movingTo, undefined);
  const destination = new Store(p.target.db);
  try {
    assert.deepEqual(destination.read(), []);
    assert.equal(destination.attachment(p.file), undefined);
  } finally {
    destination.close();
  }
  p.sql.exec('DROP TRIGGER reject_journal');
  const recovered = await p.open();
  assert.equal(recovered.writeFailed, false);
  assert.equal(recovered.list[0].id, p.id);
});

test('a move refuses an aliased or non-sibling database before touching either project', async (ctx) => {
  const p = await projects(ctx);
  const nested = join(p.target.db + '.folder', 'target.sqlite');
  mkdirSync(p.target.db + '.folder');
  assert.throws(() => p.source.moveThread(p.id, { ...p.target, db: nested }), /Invalid move/);
  assert.equal(existsSync(nested), false);
  const other = p.target.db + '.original';
  new Store(other).close();
  linkSync(other, p.target.db);
  assert.throws(() => p.source.moveThread(p.id, p.target), /Unavailable project database/);
  assert.equal(p.source.writeFailed, false);
  assert.equal(p.source.list[0].movingTo, undefined);
  assert.equal(p.sql.prepare("SELECT count(*) AS n FROM events WHERE kind='move'").get()?.n, 0);
});

test('an attachment ID conflict on arrival rolls back the entire move', async (ctx) => {
  const p = await projects(ctx);
  p.sql.exec('DROP TRIGGER reject_release');
  const destination = new Store(p.target.db);
  const message = p.source.list[0].messages.find((m) => m.attachments?.length)!;
  const ref = message.attachments![0];
  try {
    const prior = { ...p.source.list[0], id: randomUUID() };
    destination.write([prior], 'create', undefined, undefined, [{ ref, data: Buffer.from('other') }]);
    assert.throws(() => p.source.moveThread(p.id, p.target), /Attachment differs/);
    assert.equal(p.source.writeFailed, false);
    assert.equal(p.source.list[0].movingTo, undefined);
    assert.deepEqual(
      destination.read().map((t) => t.id),
      [prior.id],
    );
    assert.equal(Buffer.from(destination.attachment(ref.id)!.data).toString(), 'other');
    assert.equal(Buffer.from(p.source.attachment(ref.id)!.data).toString(), 'sample');
  } finally {
    destination.close();
  }
});

test('a matching destination id with different history never releases the original', async (ctx) => {
  const p = await projects(ctx);
  p.failMove();
  p.sql.exec('DROP TRIGGER reject_release');
  const db = new DatabaseSync(p.target.db);
  try {
    const initial = String(db.prepare('SELECT data FROM threads WHERE id=?').get(p.id)!.data);
    const altered = JSON.parse(initial);
    altered.messages[0].text = 'Different text under the same message id';
    const set = db.prepare('UPDATE threads SET data=? WHERE id=?');
    set.run(JSON.stringify(altered), p.id);
    const pending = await p.open();
    await p.checkStopped(pending);
    assert.equal(pending.list[0].messages[0].text, first);
    set.run(initial, p.id);
  } finally {
    db.close();
  }

  // A legitimate follow-up on the destination must not block reconciliation.
  const destination = await p.open(p.target.db);
  destination.command(randomUUID(), { kind: 'send', id: p.id, mode: 'queue', prompt: 'Follow-up' });
  destination.tick();
  await settle();
  const recovered = await p.open();
  assert.equal(recovered.writeFailed, false);
  assert.deepEqual(recovered.list, []);
  const continued = await p.open(p.target.db);
  assert.deepEqual(
    continued.list[0].messages.filter((m) => m.role === 'user').map((m) => m.text),
    [first, 'Follow-up'],
  );
  assert.deepEqual(p.calls, [first, 'Follow-up']);
});

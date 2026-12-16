import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { serve } from '../apps/server/src/server.ts';
import { Updater } from '../apps/desktop/src/updater.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';
import type { ContextPreview } from '../packages/contracts/src/project-context.ts';
import type { ProjectStorage, WorkspaceState } from '../packages/contracts/src/workspaces.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const rejected = 'Synthetic unsaved request';
const fault = 'Simulated private database error';

async function project(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-storage-service-'));
  const db = join(cwd, 'project.sqlite');
  const signals: AbortSignal[] = [];
  let active: Awaited<ReturnType<typeof serve>> | undefined;
  let observer: DatabaseSync | undefined;
  t.after(async () => {
    try {
      await active?.close();
    } finally {
      observer?.close();
      rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
    }
  });
  const app = await serve({
    cwd,
    db,
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleGpu: async () => [],
    sampleHost: () => syntheticSample(),
    discover: async () => {
      throw Error('Offline fixture');
    },
    simulation: async ({ signal, emit }) => {
      signals.push(signal);
      if (!signal.aborted) await once(signal, 'abort', { signal: AbortSignal.timeout(10000) });
      emit({ type: 'text', text: 'Buffered reply after cancellation' });
    },
  });
  active = app;
  const sql = new DatabaseSync(db);
  observer = sql;
  const cookie = 'hive=' + app.createSession();
  async function http<T>(path: string, data?: unknown, status = 200, owner = true): Promise<T> {
    const response = await fetch(app.origin + '/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { origin: app.origin, 'content-type': 'application/json', ...(owner ? { cookie } : {}) },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = (await response.json()) as T;
    if (status === 503) {
      assert.ok(typeof body === 'string' && /storage/i.test(body));
      assert.ok(![cwd, rejected, fault].some((value) => body.includes(value)));
    }
    return body;
  }
  const state = () => http<Snapshot>('state');
  const { workspaceScope: scope } = await state();
  assert.ok(scope);
  const create = (prompt: string) => ({
    key: randomUUID(),
    scope,
    command: { kind: 'create', provider: 'demo', prompt },
  });
  const recovery = (keys: string[]) =>
    http<{ key: string; receipts: Record<string, string | null> }>('recovery', { scope, keys });
  // Use the same notifications as an owner tab. A failed transaction can
  // change service health without incrementing the durable revision.
  async function until(ready: (s: Snapshot) => boolean) {
    const events = await fetch(app.origin + '/api/events', {
      headers: { origin: app.origin, cookie },
      signal: AbortSignal.timeout(7000),
      redirect: 'error',
    });
    assert.equal(events.status, 200);
    const reader = events.body!.getReader();
    try {
      for (;;) {
        assert.equal((await reader.read()).done, false, 'Owner stream closed');
        const snapshot = await state();
        if (ready(snapshot)) return snapshot;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  function rejectWrite(kind: 'receipt' | 'dispatch') {
    const target = kind === 'receipt' ? 'receipts' : "events WHEN NEW.kind = 'dispatch'";
    sql.exec(`CREATE TRIGGER reject_write AFTER INSERT ON ${target}
      BEGIN SELECT RAISE(ABORT, '${fault}'); END`);
  }
  const repair = () => sql.exec('DROP TRIGGER reject_write');
  return { app, http, state, until, create, recovery, signals, rejectWrite, repair, sql };
}

test('an actual project settings write fault halts work, a stale settings editor does not', async (t) => {
  const p = await project(t);
  const value = { enabled: true, notes: 'Current settings', version: 0 };
  await p.http('project-context', value);
  await p.http('project-context', value, 409);
  assert.equal((await p.state()).service?.writeFailed, undefined);
  await p.http('command', p.create('Hold this turn'));
  await p.until((s) => s.service?.live === 1);
  p.sql.exec(`CREATE TRIGGER reject_context BEFORE INSERT ON project_context
    BEGIN SELECT RAISE(ABORT, '${fault}'); END`);
  await p.http('project-context', { ...value, version: 1, notes: rejected }, 503);
  assert.equal((await p.state()).service?.writeFailed, true);
  assert.equal(p.signals[0].aborted, true);
  assert.equal(p.sql.prepare('SELECT notes FROM project_context').get()?.notes, value.notes);
});

test('failed owner write leaves committed history, drafts and storage inspection available', async (t) => {
  const p = await project(t);
  const notes = 'Preserve these synthetic notes';
  await p.http('permission', 'ask');
  await p.http('project-context', { enabled: true, notes, version: 0 });
  const draft = await p.recovery([]);
  const first = p.create('Keep this conversation');
  const id = await p.http<string>('command', first);
  const running = await p.until((s) => s.service?.live === 1 && s.threads[0]?.status === 'running');
  assert.equal(running.service?.writeFailed, undefined);
  assert.equal(running.permission, 'ask');
  assert.equal(p.signals.length, 1);
  assert.equal(p.signals[0].aborted, false);

  const failed = p.create(rejected + ' [File 1]');
  const attachments = [
    { marker: '[File 1]', name: 'sample.txt', data: Buffer.from('fixture').toString('base64') },
  ];
  p.rejectWrite('receipt');
  await p.http('command', { ...failed, command: { ...failed.command, attachments } }, 503);
  p.repair(); // Further writes must stay locked even when SQLite is writable again.
  const stopped = await p.until((s) => s.service?.writeFailed === true && s.service.live === 0);
  assert.equal(p.signals[0].aborted, true);
  assert.equal(stopped.revision, running.revision);
  assert.deepEqual(
    stopped.threads.map((thread) => thread.id),
    [id],
  );
  assert.equal(stopped.threads[0].status, 'interrupted');
  assert.equal(stopped.threads[0].active, undefined);
  assert.deepEqual(stopped.threads[0].messages, running.threads[0].messages);

  await p.http('state', undefined, 401, false);
  await p.http('recovery', { scope: first.scope, keys: [first.key] }, 401, false);
  await p.http('command', failed, 401, false);
  const later = p.create('Refuse further work');
  await p.http('command', later, 503);
  await p.http('permission', 'auto', 503);
  await p.http('regenerate-title', { id }, 503);
  await p.http('project-context', { version: 1, enabled: false, notes: '' }, 503);
  await p.http('personal/memory', { kind: 'clear', version: 0 }, 503);
  await p.http('specialist', { version: 0, enabled: false, name: '', instructions: '', decision: '' }, 503);
  await p.http('agent-library', { version: 0, roles: [{ name: 'Reader', focus: 'Read notes' }] }, 503);
  await p.http('workspaces', { kind: 'auto', value: true }, 503);
  await p.http('integration', { kind: 'create', token: randomUUID() }, 503);
  await p.http('task-handoff', { kind: 'allow', peer: 'a'.repeat(43), provider: 'demo' }, 503);

  const recovered = await p.recovery([first.key, failed.key, later.key]);
  // Do not include the ephemeral decryption key in assertion diagnostics.
  assert.ok(typeof recovered.key === 'string' && recovered.key === draft.key);
  assert.deepEqual(recovered.receipts, {
    [first.key]: id,
    [failed.key]: null,
    [later.key]: null,
  });
  assert.equal(p.sql.prepare('SELECT count(*) AS n FROM receipts').get()!.n, 1);
  const context = await p.http<ContextPreview>('project-context');
  assert.equal(context.notes, notes);
  assert.equal(context.version, 1);
  assert.deepEqual(await p.http('usage'), { usage: [], partial: false });
  assert.equal((await p.http<{ version: number }>('specialist')).version, 0);
  assert.equal((await p.http<{ version: number }>('agent-library')).version, 0);
  // A staged update cannot proceed but Settings must still let the owner inspect the disk.
  p.app.setDraining(true);
  assert.equal(p.app.readyToRestart(), false);
  await p.http('workspaces', { kind: 'auto', value: true }, 503);
  // Settings first lists workspaces, then uses that list to request storage totals.
  const list = await p.http<WorkspaceState>('workspaces', { kind: 'list' });
  const storage = await p.http<ProjectStorage>('storage', { ids: list.items.map((item) => item.id) });
  assert.equal(storage.threads, 1);
  assert.equal(storage.attachmentCount, 0);
  const after = await p.state();
  assert.equal(after.service?.writeFailed, true);
  assert.equal(after.permission, running.permission);
  assert.equal(after.revision, running.revision);
  assert.deepEqual(after.threads, stopped.threads);
  assert.equal(p.signals.length, 1);
});

test('a timer dispatch that cannot commit leaves the queued turn visible and never calls an adapter', async (t) => {
  const p = await project(t);
  p.app.setDraining(true);
  const first = p.create('Dispatch only after the activation commits');
  const id = await p.http<string>('command', first);
  const queued = await p.state();
  assert.equal(queued.threads[0].status, 'queued');
  p.rejectWrite('dispatch');
  p.app.setDraining(false);
  const failed = await p.until((s) => s.service?.writeFailed === true);
  p.repair();
  assert.equal(failed.service?.live, 0);
  assert.equal(failed.revision, queued.revision);
  assert.deepEqual(failed.threads, queued.threads);
  assert.equal(p.sql.prepare("SELECT count(*) AS n FROM events WHERE kind = 'dispatch'").get()!.n, 0);
  assert.deepEqual((await p.recovery([first.key])).receipts, { [first.key]: id });
  p.app.setDraining(true);
  assert.equal(p.app.readyToRestart(), false);
  assert.equal((await p.state()).service?.update, undefined);
  p.app.setDraining(false);
  await p.http('command', { scope: first.scope, key: randomUUID(), command: { kind: 'stop', id } }, 503);
  assert.deepEqual((await p.state()).threads, queued.threads);
  assert.equal(p.signals.length, 0);
});

test('a real project write fault frees a staged updater without authorizing a restart', async (t) => {
  const p = await project(t);
  const calls: string[] = [];
  const updater = new Updater(
    1,
    () => p.app,
    async () => assert.fail('Unexpected restart'),
    {
      latest: async () => ({
        version: '0.2.0',
        build: 2,
        source: { url: 'https://example.invalid/patch.zip' },
        digest: 'e'.repeat(64),
        bytes: 48,
      }),
      download: async () => '/unused',
      discard: async () => {
        calls.push('drop');
      },
      prepareInstall: async () => assert.fail('Unexpected install'),
    },
  );
  await updater.check();
  updater.begin(2);
  await Promise.resolve();
  assert.equal(updater.status().phase, 'ready');
  assert.equal((await p.state()).service?.update, 'ready');
  p.rejectWrite('receipt');
  await p.http('command', p.create(rejected), 503);
  p.repair();
  const state = await p.state();
  assert.equal(state.service?.writeFailed, true);
  assert.equal(state.service?.update, undefined);
  assert.equal(p.app.storageFailureSignal.aborted, true);
  assert.equal(p.app.readyToRestart(), false);
  assert.equal(updater.busy, false);
  assert.equal(updater.status().phase, 'error');
  assert.deepEqual(calls, ['drop']);
  assert.equal(state.threads.length, 0);
  await updater.close();
});

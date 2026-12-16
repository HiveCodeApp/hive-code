import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { serve } from '../apps/server/src/server.ts';
import { accountTarget, draftTarget } from '../packages/contracts/src/draft-target.ts';
import type { Snapshot } from '../packages/contracts/src/index.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

type Recovery = { key: string; receipts: Record<string, string | null> };
type Access = { owner?: boolean; origin?: string };
type ProjectService = {
  http<T>(path: string, data?: unknown, status?: number, access?: Access): Promise<T>;
  state(): Promise<Snapshot>;
  scope: string;
  recover(keys: string[]): Promise<Recovery>;
  reopen(): Promise<ProjectService>;
};
const prompt = 'Synthetic composer marker for recovery';
const create = { kind: 'create', provider: 'demo', prompt };

async function project(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-draft-service-'));
  let active: Awaited<ReturnType<typeof serve>> | undefined;
  t.after(async () => {
    try {
      await active?.close();
    } finally {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 4 });
    }
  });
  async function open(): Promise<ProjectService> {
    await active?.close();
    active = undefined;
    const app = await serve({
      cwd,
      db: join(cwd, 'project.sqlite'),
      port: 0,
      limit: 1,
      available: ['demo'],
      sampleGpu: async () => [],
      sampleHost: () => syntheticSample(),
      discover: async () => {
        throw Error('Offline fixture');
      },
    });
    active = app;
    // Keep the real queue stable while checking revisions and read-only lookups.
    app.setDraining(true);
    const cookie = 'hive=' + app.createSession();
    async function http<T>(path: string, data?: unknown, status = 200, access: Access = {}): Promise<T> {
      const response = await fetch(app.origin + '/api/' + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: {
          origin: access.origin ?? app.origin,
          'content-type': 'application/json',
          ...(access.owner === false ? {} : { cookie }),
        },
        body: JSON.stringify(data),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = (await response.json()) as T;
      if (status !== 200) assert.ok(typeof body === 'string' && !body.includes(prompt));
      return body;
    }
    const state = () => http<Snapshot>('state');
    const { workspaceScope: scope } = await state();
    assert.ok(scope);
    const recover = (keys: string[]) => http<Recovery>('recovery', { scope, keys });
    return { http, state, scope, recover, reopen: open };
  }
  return open();
}

test('owner recovery returns only requested results and leaves queued work and history untouched', async (t) => {
  const { http, state, scope, recover } = await project(t);
  const known = randomUUID();
  const created = await http<string>('command', { key: known, scope, command: create });
  const before = await state();
  const empty = await recover([]);
  assert.equal(Object.keys(empty.receipts).length, 0);
  assert.ok(typeof empty.key === 'string' && Buffer.from(empty.key, 'base64').length === 32);
  const keys = [known, ...Array.from({ length: 63 }, () => randomUUID())];
  const result = await recover(keys);
  // Assertions deliberately keep key material out of diagnostic output.
  assert.ok(Object.keys(result).sort().join(',') === 'key,receipts');
  assert.ok(result.key === empty.key);
  assert.equal(Object.keys(result.receipts).length, 64);
  assert.ok(result.receipts[known] === created);
  assert.ok(keys.slice(1).every((key) => result.receipts[key] === null));
  assert.ok(!JSON.stringify(result).includes(prompt));
  const other = await recover(keys.slice(1));
  assert.ok(!Object.hasOwn(other.receipts, known));
  const after = await state();
  assert.ok(!JSON.stringify(after).includes(result.key));
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.threads, before.threads);
  assert.equal(after.threads[0].queue.length, 1);
});

test('owner recovery rejects missing authorization, wrong origin and malformed or oversized lists', async (t) => {
  const { scope, http, state } = await project(t);
  const body = { scope, keys: [randomUUID()] };
  await http('recovery', body, 401, { owner: false });
  await http('recovery', body, 403, { origin: 'http://localhost' });
  await http('recovery', undefined, 404);
  for (const invalid of [
    null,
    {},
    { keys: [] },
    { scope },
    { scope, keys: 'invalid' },
    { scope, keys: ['__proto__'] },
    { scope, keys: [randomUUID(), null] },
    { scope, keys: ['phone:' + randomUUID()] },
    { scope, keys: Array.from({ length: 65 }, () => randomUUID()) },
    { ...body, command: create },
  ])
    await http('recovery', invalid, 400);
  assert.equal((await state()).threads.length, 0);
});

test('a project switch or service restart rotates the scope before any command or receipt lookup', async (t) => {
  const first = await project(t);
  const key = randomUUID();
  const delivery = { scope: first.scope, key, command: create };
  const id = await first.http<string>('command', delivery);
  const old = await first.recover([key]);
  const other = await project(t);
  const reopened = await first.reopen();
  for (const destination of [other, reopened]) {
    assert.ok(destination.scope !== first.scope);
    await destination.http('recovery', { scope: first.scope, keys: [key] }, 400);
    await destination.http('command', delivery, 409);
    const current = await destination.recover([key]);
    assert.ok(current.key !== old.key);
    assert.ok(current.receipts[key] === (destination === reopened ? id : null));
  }
  assert.equal((await other.state()).threads.length, 0);
  assert.equal((await reopened.state()).threads.length, 1);
});

test('changed permissions reject new writes but a committed retry still resolves exactly once', async (t) => {
  const { http, state, scope, recover } = await project(t);
  const target = draftTarget(undefined, 'auto');
  const first = { key: randomUUID(), scope, target, command: create };
  const id = await http<string>('command', first);
  const [thread] = (await state()).threads;
  const queued = {
    key: randomUUID(),
    scope,
    target: draftTarget(thread, 'auto'),
    command: { kind: 'send', mode: 'queue', id, prompt: 'One follow-up' },
  };
  assert.ok(!queued.target.includes(prompt));
  for (const changed of [{ model: 'different' }, { accountId: randomUUID() }, { isolated: true }]) {
    const stale = draftTarget({ ...thread, ...changed }, 'auto');
    await http('command', { ...queued, key: randomUUID(), target: stale }, 409);
  }
  assert.ok((await http<string>('command', queued)) === id);
  await http('permission', 'ask');
  const before = await state();
  const stale = randomUUID();
  await http('command', { ...queued, key: stale }, 409);
  await http('command', { ...first, key: randomUUID() }, 409);
  assert.ok((await http<string>('command', first)) === id);
  assert.ok((await http<string>('command', queued)) === id);
  await http('command', { ...queued, command: { ...queued.command, prompt: 'Different action' } }, 409);
  const { receipts } = await recover([queued.key, stale]);
  assert.ok(receipts[queued.key] === id && receipts[stale] === null);
  const after = await state();
  assert.equal(after.revision, before.revision);
  assert.equal(after.threads[0].queue.length, 2);
});

test('a restored follow-up cannot silently change team mode before dispatch', async (t) => {
  const { http, state, scope } = await project(t);
  const id = await http<string>('command', {
    key: randomUUID(),
    scope,
    command: { ...create, chatMode: 'swarm', reviewers: [{ provider: 'demo', focus: 'Check input' }] },
  });
  const prior = await state();
  const followup = {
    key: randomUUID(),
    scope,
    target: draftTarget(prior.threads[0], prior.permission),
    command: { kind: 'send', mode: 'queue', id, prompt: 'Check the outputs too' },
  };
  await http('command', { key: randomUUID(), command: { kind: 'boost', id, enabled: true } });
  await http('command', followup, 409);
  const next = await state();
  assert.equal(next.threads[0].chatMode, 'zerg');
  assert.equal(next.threads[0].queue.length, 1);
  const target = draftTarget(next.threads[0], next.permission);
  assert.ok((await http<string>('command', { ...followup, target })) === id);
  assert.equal((await state()).threads[0].queue.length, 2);
});

test('a change to the queue expires a window’s account choice, while receipt replays still work', async (t) => {
  const { http, state, scope, recover } = await project(t);
  const key = randomUUID();
  const id = await http<string>('command', { key, scope, command: create });
  await http('command', { key: randomUUID(), scope, command: { kind: 'sleep', id } });
  const [thread] = (await state()).threads;
  const resume = {
    key: randomUUID(),
    scope,
    target: accountTarget(thread),
    command: { kind: 'resume', id },
  };
  assert.ok(!resume.target.includes(prompt));
  for (const change of [
    { provider: 'claude' as const },
    { model: 'another' },
    { accountId: randomUUID() },
    { effort: 'high' },
  ]) {
    await http('command', { ...resume, target: accountTarget({ ...thread, ...change }) }, 409);
  }
  await http('command', {
    key: randomUUID(),
    scope,
    command: { kind: 'send', id, mode: 'queue', prompt: 'Arrived after the confirmation opened' },
  });
  await http('command', resume, 409);
  const next = (await state()).threads[0];
  assert.equal(next.status, 'sleeping');
  assert.equal(next.queue.length, 2);
  assert.equal((await recover([resume.key])).receipts[resume.key], null);
  const reviewed = { ...resume, target: accountTarget(next) };
  assert.equal(await http('command', reviewed), id);
  assert.equal(await http('command', reviewed), id);
  assert.equal((await state()).threads[0].status, 'queued');
});

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as settle } from 'node:timers/promises';
import { command, type Command } from '../packages/contracts/src/index.ts';
import { demo } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { openHome } from '../apps/server/src/runtime.ts';

const create = { kind: 'create', provider: 'demo', prompt: 'test', isolated: true } as const;
const send = (id: string): Command => ({ kind: 'send', id, prompt: 'follow-up', mode: 'queue' });
const shared = join(tmpdir(), 'project');
const isolated = (id: string) => join(tmpdir(), 'isolated', id);

function harness(ctx: TestContext, overrides: Partial<ConstructorParameters<typeof Engine>[0]> = {}) {
  const config: ConstructorParameters<typeof Engine>[0] = {
    db: ':memory:',
    cwd: shared,
    now: () => 1000,
    available: ['demo', 'codex', 'claude'],
    blocked: () => null,
    run: demo(0, undefined, async () => {}),
    workspace: async (id) => isolated(id),
    ...overrides,
  };
  let engine = new Engine(config);
  ctx.after(() => engine.close());
  return {
    get engine() {
      return engine;
    },
    command: (input: Command) => engine.command(randomUUID(), input),
    tick: async () => {
      engine.tick();
      await settle();
    },
    restart: async () => {
      await engine.close();
      engine = new Engine(config);
    },
  };
}

test('new scratch chats run together on one account and keep separate files across restarts', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-scratch-'));
  const home = openHome(dir);
  const project = home.project();
  const calls: string[] = [];
  const h = harness(ctx, {
    ...project,
    blocked: (n) => (n >= 3 ? 'at capacity' : null),
    run: async ({ cwd, signal }) => {
      calls.push(cwd);
      await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
    },
  });
  ctx.after(() => {
    home.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const chat = { kind: 'create', provider: 'codex', prompt: 'test', accountId: randomUUID() } as const;
  const a = h.command(chat);
  await h.tick();
  const b = h.command(chat);
  const c = h.command(chat);
  const d = h.command(chat);
  h.command(send(a));
  await h.tick();
  assert.deepEqual(
    calls,
    [a, b, c].map((id) => join(home.scratch, id)),
  );
  assert.equal(h.engine.list[0].queue.length, 1);
  assert.equal(h.engine.list[3].reason, 'at capacity');
  for (const folder of calls) writeFileSync(join(folder, 'same.txt'), folder, { flag: 'wx' });
  h.command({ kind: 'stop', id: b });
  await h.tick();
  await h.tick();
  assert.equal(calls[3], join(home.scratch, d));
  h.command({ kind: 'stopAll' });
  await h.restart();
  h.command(send(a));
  await h.tick();
  assert.equal(calls[4], calls[0]);
  assert.equal(readFileSync(join(calls[4], 'same.txt'), 'utf8'), calls[0]);
});

test('upgrading keeps the original scratch session in place and releases unstarted chats', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-upgrade-'));
  const home = openHome(dir);
  const project = home.project();
  const chat = { kind: 'create', provider: 'codex', prompt: 'test' } as const;
  const legacy = new Engine({
    cwd: project.cwd,
    db: project.db,
    available: ['codex'],
    blocked: () => null,
    run: async ({ emit }) => {
      emit({ type: 'text', text: 'done' });
    },
  });
  const original = legacy.command(randomUUID(), chat);
  legacy.tick();
  await settle();
  legacy.command(randomUUID(), send(original));
  const queued = legacy.command(randomUUID(), chat);
  await legacy.close();
  const calls: string[] = [];
  const h = harness(ctx, {
    ...project,
    run: async ({ cwd }) => {
      calls.push(cwd);
    },
  });
  ctx.after(() => {
    home.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await h.tick();
  assert.deepEqual(calls, [home.scratch, join(home.scratch, queued)]);
});

test('enabling parallel turns releases legacy scratch sessions in place without changing their sessions', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-shared-scratch-'));
  const home = openHome(dir);
  const { cwd, db } = home.project();
  const legacy = new Engine({
    cwd,
    db,
    available: ['codex'],
    blocked: () => null,
    run: async ({ emit, prompt }) => {
      emit({ type: 'session', text: prompt });
    },
    autoTitles: () => false,
  });
  const sessions = [randomUUID(), randomUUID()];
  const ids = sessions.map((prompt) =>
    legacy.command(randomUUID(), { kind: 'create', provider: 'codex', prompt }),
  );
  for (const id of ids) {
    legacy.tick();
    await settle();
    assert.equal(legacy.list.find((t) => t.id === id)?.status, 'idle');
  }
  for (const id of ids) legacy.command(randomUUID(), send(id));
  legacy.command(randomUUID(), send(ids[1]));
  await legacy.close();

  const runs: [string, string | undefined][] = [];
  let parallel = false;
  const h = harness(ctx, {
    ...home.project(),
    parallelShared: () => parallel,
    blocked: (n) => (n >= 2 ? 'at capacity' : null),
    run: async ({ cwd, sessionId, signal }) => {
      runs.push([cwd, sessionId]);
      await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
    },
  });
  ctx.after(() => {
    home.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await h.tick();
  const [, second] = h.engine.list;
  assert.equal(runs.length, 1);
  assert.match(second.reason!, /shared project writer/);
  parallel = true;
  await h.tick();
  assert.deepEqual(
    runs,
    sessions.map((id) => [cwd, id]),
  );
  assert.equal(second.reason, undefined);
  assert.equal(second.queue.length, 1);
  h.command({ kind: 'create', provider: 'codex', prompt: 'next' });
  await h.tick();
  assert.equal(h.engine.list[2].reason, 'at capacity');
});

test('scratch reviewers and the summary use the lead folder, with no shared fallback on error', async (ctx) => {
  const calls: string[] = [];
  const h = harness(ctx, {
    scratchWorkspace: isolated,
    run: async ({ cwd, emit }) => {
      calls.push(cwd);
      emit({ type: 'text', text: 'REVIEW: read' });
    },
  });
  const lead = h.command({ kind: 'create', provider: 'codex', peer: 'claude', prompt: 'test' });
  await h.tick();
  await h.tick();
  await h.tick();
  assert.deepEqual(calls, Array(3).fill(isolated(lead)));
  const failed = harness(ctx, {
    scratchWorkspace: () => {
      throw Error('private details');
    },
    run: async ({ cwd }) => {
      calls.push(cwd);
    },
  });
  failed.command({ kind: 'create', provider: 'codex', prompt: 'test' });
  await failed.tick();
  assert.equal(failed.engine.list[0].status, 'failed');
  assert.match(failed.engine.list[0].messages.at(-1)!.text, /scratch folder/);
  assert.equal(calls.length, 3);
});

test('eight independent sessions can share an open project and leave the ninth queued', async (ctx) => {
  const calls: string[] = [];
  const h = harness(ctx, {
    parallelShared: () => true,
    blocked: (n) => (n >= 8 ? 'at capacity' : null),
    run: async ({ cwd, signal }) => {
      calls.push(cwd);
      await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
    },
  });
  const accountId = randomUUID();
  const ids = Array.from({ length: 9 }, () =>
    h.command({ kind: 'create', provider: 'codex', accountId, prompt: 'task' }),
  );
  h.command(send(ids[0]));
  await h.tick();
  assert.deepEqual(calls, Array(8).fill(shared));
  assert.equal(h.engine.list[8].reason, 'at capacity');
  assert.equal(h.engine.list[0].queue.length, 1);
  h.command({ kind: 'stop', id: ids[1] });
  await settle();
  await h.tick();
  assert.equal(h.engine.list[8].status, 'running');
  assert.equal(calls.length, 9);
});

test('isolated writers can run alongside one shared writer within machine capacity', async (ctx) => {
  const calls: string[] = [];
  const h = harness(ctx, {
    blocked: (n) => (n >= 3 ? 'at capacity' : null),
    run: async ({ cwd, signal }) => {
      calls.push(cwd);
      await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
    },
  });
  const normal = { ...create, provider: 'codex', isolated: false } as const;
  const a = h.command(command.parse({ ...normal, isolated: true }));
  const b = h.command({ ...normal, provider: 'claude', isolated: true });
  const c = h.command(normal);
  h.command(normal);
  h.command(create);
  await h.tick();
  assert.deepEqual(calls.sort(), [shared, isolated(a), isolated(b)].sort());
  const [, , root, queued, extra] = h.engine.list;
  assert.equal('isolated' in root, false);
  assert.equal('retired' in root, false);
  assert.match(queued.reason!, /shared project writer/);
  assert.equal(extra.reason, 'at capacity');
  assert.ok(h.engine.workspaceBlocker(c));
  assert.ok(h.engine.workspaceBlocker(randomUUID()));
  assert.throws(() => h.engine.retireWorkspace(c));
});

test('review and summary resolve the parent workspace and exclude concurrent writes', async (ctx) => {
  const calls: [string, boolean][] = [];
  const h = harness(ctx, {
    run: async ({ cwd, readOnly, emit, prompt, signal }) => {
      calls.push([cwd, !!readOnly]);
      if (prompt === 'follow-up') {
        await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
      } else emit({ type: 'text', text: 'REVIEW: read' });
    },
  });
  const id = h.command({ ...create, peer: 'demo' });
  await h.tick();
  const [root, child] = h.engine.list;
  assert.ok(child.isolated);
  assert.equal(root.status, 'waiting');
  assert.ok(h.engine.workspaceBlocker(id));
  await h.tick();
  await h.tick();
  assert.deepEqual(calls, [
    [isolated(id), false],
    [isolated(id), true],
    [isolated(id), false],
  ]);
  assert.equal(h.engine.workspaceBlocker(id), null);
  assert.ok(h.engine.workspaceBlocker(child.id));
  h.command(send(child.id));
  await h.tick();
  h.command(send(id));
  await h.tick();
  assert.match(root.reason!, /isolated workspace/);
  assert.equal(calls.length, 4);
  h.command({ kind: 'stop', id: child.id });
  h.engine.tick();
  assert.equal(root.status, 'queued');
  await settle();
  await h.tick();
  assert.equal(calls.length, 5);
  h.command(send(child.id));
  await h.tick();
  assert.match(child.reason!, /isolated workspace/);
  assert.equal(calls.length, 5);
});

test('provisioning fails closed without leaking filesystem diagnostics or using the shared checkout', async (ctx) => {
  const h = harness(ctx, { workspace: undefined });
  h.command(create);
  await h.tick();
  assert.equal(h.engine.list[0].status, 'failed');
  let attempt = 0,
    runs = 0;
  const other = harness(ctx, {
    workspace: async (id) => {
      if (++attempt === 1) throw Error('git /private/tree');
      if (attempt === 2) return shared;
      return isolated(id);
    },
    run: async ({ cwd }) => {
      runs++;
      throw Error('failed in ' + cwd);
    },
  });
  const id = other.command(create);
  const thread = other.engine.list[0];
  for (let i = 0; i < 3; i++) {
    if (i) other.command({ kind: 'retry', id });
    await other.tick();
    assert.equal(thread.status, 'failed');
    assert.ok(other.engine.workspaceBlocker(id));
    assert.throws(() => other.engine.retireWorkspace(id));
  }
  assert.equal(runs, 1);
  const text = thread.messages.map((m) => m.text).join(' ');
  assert.match(text, /Could not prepare/);
  assert.ok(!text.includes('/private/tree') && !text.includes(isolated(id)));
});

test('stopped preparation still owns the workspace until it has unwound', async (ctx) => {
  let finish!: () => void;
  let signal!: AbortSignal;
  let dispatched = false;
  const h = harness(ctx, {
    workspace: (id, s) => {
      signal = s;
      return new Promise<string>((resolve) => {
        finish = () => resolve(isolated(id));
      });
    },
    run: async () => {
      dispatched = true;
    },
  });
  const id = h.command(create);
  h.engine.tick();
  h.command({ kind: 'stop', id });
  assert.equal(signal.aborted, true);
  assert.throws(() => h.engine.retireWorkspace(id));
  finish();
  await settle();
  assert.equal(dispatched, false);
  assert.equal(h.engine.workspaceBlocker(id), null);
});

test('retirement rechecks schedules and children, keeps history, and is durable and retryable', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-retire-'));
  const h = harness(ctx, { db: join(dir, 'test.db') });
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = h.command({ ...create, peer: 'demo', at: 1, interval: 'daily' });
  assert.ok(h.engine.workspaceBlocker(id));
  await h.tick();
  await h.tick();
  await h.tick();
  const [root, child] = h.engine.list;
  assert.ok(root.schedule);
  assert.equal(root.status, 'idle');
  assert.throws(() => h.engine.retireWorkspace(id));
  assert.throws(() => h.command({ kind: 'cancelSchedule', id }));
  h.command({ kind: 'changeSchedule', action: 'cancel', id, revision: root.schedule.revision });
  assert.equal(h.engine.workspaceBlocker(id), null);
  h.command({ kind: 'sleep', id: child.id });
  assert.throws(() => h.engine.retireWorkspace(id));
  h.command({ kind: 'resume', id: child.id });
  h.command(send(child.id));
  assert.throws(() => h.engine.retireWorkspace(id));
  h.command({ kind: 'stop', id });
  h.engine.retireWorkspace(id);
  const history = h.engine.list.map((t) => t.messages);
  const revision = h.engine.revision;
  await h.restart();
  assert.equal(h.engine.workspaceBlocker(id), null);
  h.engine.retireWorkspace(id);
  assert.equal(h.engine.revision, revision);
  for (const thread of h.engine.list) {
    assert.equal(thread.retired, true);
    assert.throws(() => h.command(send(thread.id)), /retired/);
    assert.throws(() => h.command({ kind: 'resume', id: thread.id }), /retired/);
    assert.throws(() => h.command({ kind: 'configure', id: thread.id, accountId: randomUUID() }), /retired/);
  }
  h.command({ kind: 'stopAll' });
  await h.tick();
  assert.deepEqual(
    h.engine.list.map((t) => t.messages),
    history,
  );
});

test('paused and interrupted isolated turns require explicit recovery or stop before cleanup', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'hive-interrupted-'));
  const h = harness(ctx, { db: join(dir, 'test.db') });
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  const blocked = h.command({ ...create, prompt: '/quota' });
  const waiting = h.command({ ...create, prompt: '/approval' });
  await h.tick();
  assert.equal(h.engine.list[0].status, 'blocked');
  assert.equal(h.engine.list[1].status, 'approval');
  assert.throws(() => h.engine.retireWorkspace(blocked));
  assert.throws(() => h.engine.retireWorkspace(waiting));
  await h.restart();
  assert.equal(h.engine.list.find((t) => t.id === waiting)?.status, 'interrupted');
  assert.throws(() => h.engine.retireWorkspace(waiting));
  h.command({ kind: 'stopAll' });
  assert.equal(h.engine.workspaceBlocker(blocked), null);
  assert.equal(h.engine.workspaceBlocker(waiting), null);
});

test('unverifiable reservations direct the user to a new thread without disclosing paths', async (ctx) => {
  let calls = 0;
  const h = harness(ctx, {
    workspace: async () => {
      throw Object.assign(new Error('Git could not open /private/worktree'), {
        code: 'HIVE_WORKSPACE_UNUSABLE',
      });
    },
    run: async () => {
      calls++;
    },
  });
  h.command(create);
  await h.tick();
  const thread = h.engine.list[0];
  assert.equal(calls, 0);
  assert.equal(thread.status, 'failed');
  const notice = thread.messages.at(-1)!.text;
  assert.match(notice, /start a new thread/i);
  assert.doesNotMatch(notice, /retry|private/i);
});

test('a branch conflict explains how to check the checkout without exposing Git output', async (ctx) => {
  const h = harness(ctx, {
    workspace: async () => {
      throw Object.assign(new Error('Git could not open /private/worktree'), {
        code: 'HIVE_WORKSPACE_UNUSABLE',
        reason: 'branch',
      });
    },
  });
  h.command(create);
  await h.tick();
  const thread = h.engine.list[0];
  assert.equal(thread.status, 'failed');
  const notice = thread.messages.at(-1)!.text;
  assert.match(notice, /git worktree list/);
  assert.doesNotMatch(notice, /private|start a new thread/i);
});

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Command } from '../packages/contracts/src/index.ts';
import { isolatesByDefault } from '../packages/contracts/src/coordination.ts';
import { Engine } from '../packages/core/src/engine.ts';

type Config = ConstructorParameters<typeof Engine>[0];

// A stored project that can be closed and opened again, like a service restart.
// Nothing here runs a turn: the tests only look at what a create recorded.
function project(ctx: TestContext, overrides: Partial<Config> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hive-receipt-'));
  const config: Config = {
    db: join(root, 'project.sqlite'),
    cwd: join(root, 'project'),
    now: () => 1000,
    available: ['demo', 'codex'],
    blocked: () => null,
    autoTitles: () => false,
    workspace: async (id) => join(root, 'isolated', id),
    run: ({ signal }) =>
      new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true })),
    ...overrides,
  };
  let engine = new Engine(config);
  ctx.after(async () => {
    await engine.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return {
    get engine() {
      return engine;
    },
    thread: (id: string) => engine.list.find((t) => t.id === id)!,
    restart: async () => {
      await engine.close();
      engine = new Engine(config);
    },
  };
}

const create: Extract<Command, { kind: 'create' }> = {
  kind: 'create',
  provider: 'codex',
  model: 'model',
  prompt: 'Change the parser',
};
const refused = { message: 'Request ID already used' };

test('a create that leaves the workspace open is retried under its key after the default turns off', async (ctx) => {
  const p = project(ctx);
  const key = randomUUID();
  const id = p.engine.command(key, create, { isolated: true });
  assert.equal(p.thread(id).isolated, true, 'the default applied to the first request');

  // The setting was turned off, or the project stopped supporting worktrees.
  assert.equal(p.engine.command(key, create, { isolated: false }), id);
  assert.equal(p.engine.command(key, create), id);
  await p.restart();
  assert.equal(p.engine.command(key, create, { isolated: false }), id);
  assert.equal(p.engine.command(key, create, { isolated: true }), id);
  assert.equal(p.engine.list.length, 1, 'a retry never starts a second thread');
  assert.equal(p.thread(id).isolated, true, 'the thread keeps the workspace it was created with');
});

test('a create that leaves the workspace open is retried under its key after the default turns on', async (ctx) => {
  const p = project(ctx);
  const key = randomUUID();
  const id = p.engine.command(key, create, { isolated: false });
  assert.equal(p.thread(id).isolated, undefined);

  assert.equal(p.engine.command(key, create, { isolated: true }), id);
  await p.restart();
  assert.equal(p.engine.command(key, create, { isolated: true }), id);
  assert.equal(p.engine.command(key, create), id);
  assert.equal(p.engine.list.length, 1);
  assert.equal(p.thread(id).isolated, undefined, 'a later default does not move an existing thread');
});

test('a retry that states a different workspace is refused, whatever the default says', async (ctx) => {
  const p = project(ctx);
  const open = randomUUID(),
    shared = randomUUID(),
    own = randomUUID();
  const a = p.engine.command(open, create, { isolated: true });
  const b = p.engine.command(shared, { ...create, isolated: false }, { isolated: true });
  const c = p.engine.command(own, { ...create, isolated: true }, { isolated: false });
  assert.equal(p.thread(a).isolated, true);
  assert.equal(p.thread(b).isolated, undefined, 'an explicit shared workspace beats the default');
  assert.equal(p.thread(c).isolated, true, 'an explicit worktree needs no default');

  const check = () => {
    for (const defaults of [undefined, { isolated: true }, { isolated: false }]) {
      // The open request matched the default it got, yet stating it is a change.
      assert.throws(() => p.engine.command(open, { ...create, isolated: true }, defaults), refused);
      assert.throws(() => p.engine.command(open, { ...create, isolated: false }, defaults), refused);
      assert.throws(() => p.engine.command(shared, { ...create, isolated: true }, defaults), refused);
      assert.throws(() => p.engine.command(shared, create, defaults), refused);
      assert.throws(() => p.engine.command(own, { ...create, isolated: false }, defaults), refused);
      assert.throws(() => p.engine.command(own, create, defaults), refused);
      // Any other changed field is still a different request.
      assert.throws(() => p.engine.command(open, { ...create, prompt: 'Other' }, defaults), refused);
      // The unchanged explicit requests still replay.
      assert.equal(p.engine.command(shared, { ...create, isolated: false }, defaults), b);
      assert.equal(p.engine.command(own, { ...create, isolated: true }, defaults), c);
    }
  };
  check();
  await p.restart();
  check();
  assert.equal(p.engine.list.length, 3);
  assert.equal(p.thread(b).isolated, undefined);
});

test('the default leaves the demo, scratch folders and provider checks as they were', async (ctx) => {
  const p = project(ctx, { scratchWorkspace: (id) => join(tmpdir(), 'scratch', id) });
  const demo = p.engine.command(
    randomUUID(),
    { kind: 'create', provider: 'demo', prompt: 'hello' },
    { isolated: true },
  );
  assert.equal(p.thread(demo).isolated, undefined, 'the demo never takes a worktree by default');
  assert.equal(p.thread(demo).scratch, undefined);

  const scratch = p.engine.command(randomUUID(), create, { isolated: false });
  assert.equal(p.thread(scratch).scratch, true, 'without a worktree a scratch project still gets its folder');
  assert.equal(p.thread(scratch).isolated, undefined);
  const shared = p.engine.command(randomUUID(), { ...create, isolated: false }, { isolated: true });
  assert.equal(p.thread(shared).scratch, true);
  const own = p.engine.command(randomUUID(), create, { isolated: true });
  assert.equal(p.thread(own).isolated, true);
  assert.equal(p.thread(own).scratch, undefined);

  // A default never lets a request past the checks a create always had.
  const count = p.engine.list.length;
  assert.throws(() => p.engine.command(randomUUID(), { ...create, provider: 'claude' }, { isolated: true }), {
    message: 'Provider not installed',
  });
  assert.equal(p.engine.list.length, count);
});

test('the host asks Git about worktrees only for a create the default can reach', () => {
  // The service evaluates this with `true` first and probes Git only on a yes.
  const on = { isolate: true, awareness: true };
  const reachable = (command: Parameters<typeof isolatesByDefault>[0], settings = on) =>
    isolatesByDefault(command, settings, true);
  assert.equal(reachable(create), true);
  assert.equal(reachable({ ...create, isolated: true }), false);
  assert.equal(reachable({ ...create, isolated: false }), false);
  assert.equal(reachable({ kind: 'create', provider: 'demo' }), false);
  assert.equal(reachable(create, { ...on, isolate: false }), false);
  assert.equal(reachable({ kind: 'send' }), false);
});

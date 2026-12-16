import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { workspaceService } from '../apps/server/src/workspace-service.ts';
import { command } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';

const hour = 3_600_000;
const day = 24 * hour;

test('overnight cleanup protects an overdue schedule, edits, a live writer and a recently reused checkout', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-night-')));
  const cwd = join(root, 'repo');
  const home = join(root, 'state');
  const db = join(home, 'project.sqlite');
  let host: ReturnType<typeof open>;
  t.after(async () => {
    try {
      await host?.close();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 4 });
    }
  });
  mkdirSync(cwd);
  mkdirSync(home, { mode: 0o700 });
  const git = (...args: string[]) => execFileSync('git', args, { cwd, timeout: 10000 });
  const read = (dir: string) => readFileSync(join(dir, 'value.ts'), 'utf8').trim();
  const edit = (dir: string, n: number) => writeFileSync(join(dir, 'value.ts'), 'export const value = ' + n);
  git('init', '-q');
  edit(cwd, 1);
  git('add', 'value.ts');
  git('-c', 'user.name=Hive', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'base');
  edit(cwd, 2); // An unrelated, unsaved edit in the user's checkout.

  let now = Date.now();
  const clock = () => now;
  const visits: string[] = [];
  let release: (() => void) | undefined;
  function open() {
    const engine: Engine = new Engine({
      cwd,
      db,
      now: clock,
      blocked: () => null,
      available: ['demo'],
      workspace: (id, signal) => service.acquire(id, signal),
      run: async ({ cwd: dir, prompt, emit, signal }) => {
        assert.notEqual(dir, cwd);
        assert.equal(read(dir), 'export const value = 1');
        if (prompt === 'check') visits.push(dir);
        if (prompt === 'edit') edit(dir, 3);
        if (prompt === 'hold') {
          await new Promise<void>((resolve) => {
            release = resolve;
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
          signal.throwIfAborted();
          edit(dir, 4);
        }
        emit({ type: 'text', text: 'Done.' });
      },
    });
    const service = workspaceService(home, cwd, engine, clock);
    return {
      engine,
      service,
      async close() {
        await engine.close();
        await service.close();
      },
    };
  }
  host = open();
  const thread = (id: string) => host.engine.list.find((item) => item.id === id)!;
  const create = (prompt: string, timing = {}) =>
    host.engine.command(
      randomUUID(),
      command.parse({ kind: 'create', provider: 'demo', isolated: true, prompt, ...timing }),
    );
  async function runUntil(done: () => boolean) {
    host.engine.tick();
    const deadline = performance.now() + 45_000;
    while (!done()) {
      const failed = host.engine.list.find((item) => item.status === 'failed');
      if (failed) assert.fail(failed.messages.at(-1)?.text);
      assert.ok(performance.now() < deadline, 'timed out waiting for isolated jobs');
      await wait(20);
    }
  }
  // A pass examines at most one eligible checkout. Visit enough candidates
  // to test the guards regardless of Git creation order.
  async function sweep() {
    assert.equal(host.service.busy, false);
    for (let i = 0; i < 3; i++) await host.service.sweep();
  }
  const first = now + 60_000;
  const check = create('check', { at: first, interval: 'hourly', runs: 3 });
  const clean = create('inspect');
  const dirty = create('edit');
  now = first;
  await runUntil(() => host.engine.liveCount === 0);
  const scheduledPath = host.service.view(check)!.path;
  const cleanPath = host.service.view(clean)!.path;
  const dirtyPath = host.service.view(dirty)!.path;
  assert.deepEqual(visits, [scheduledPath]);
  assert.equal(read(dirtyPath), 'export const value = 3');
  assert.equal(thread(clean).status, 'idle');
  await host.close();

  // Restart after a long outage. The sweep may precede the first scheduler tick.
  now += 8 * day + hour / 2;
  host = open();
  await sweep();
  assert.ok(existsSync(cleanPath), 'an old, clean checkout still requires opt-in');
  await host.service.request(
    { kind: 'retention', previous: { auto: false, days: 7 }, value: { auto: true, days: 7 } },
    'settings',
  );
  await host.close();
  host = open();
  assert.equal(thread(check).status, 'idle');
  assert.equal(thread(check).schedule?.at, first + hour);
  await sweep();
  assert.equal(existsSync(cleanPath), false);
  assert.ok(thread(clean).retired);
  assert.equal(host.service.view(check)?.path, scheduledPath);
  assert.equal(read(dirtyPath), 'export const value = 3');
  assert.deepEqual(visits, [scheduledPath]);

  const live = create('hold');
  const holding = () => !!release && host.engine.liveCount === 1 && thread(check).status === 'idle';
  await runUntil(holding);
  const livePath = host.service.view(live)!.path;
  assert.deepEqual(visits, [scheduledPath, scheduledPath]);
  assert.equal(thread(check).schedule?.remaining, 1);
  assert.equal(thread(check).schedule?.at, first + 8 * day + hour);

  // The writer now looks old and clean. The check's final occurrence leaves
  // no schedule, but the age of its worktree must not eclipse its recent use.
  now += 8 * day;
  await runUntil(holding);
  assert.equal(thread(check).schedule, undefined);
  assert.equal(thread(live).status, 'running');
  assert.ok(thread(live).updated <= now - 7 * day);
  assert.equal(thread(check).updated, now);
  await sweep();
  assert.equal(read(livePath), 'export const value = 1');
  assert.equal(read(scheduledPath), 'export const value = 1');
  release!();
  await runUntil(() => host.engine.liveCount === 0);
  assert.equal(thread(live).status, 'idle');
  await host.close();
  host = open();
  await runUntil(() => host.engine.liveCount === 0);
  assert.deepEqual(visits, [scheduledPath, scheduledPath, scheduledPath]);
  assert.deepEqual(
    host.engine.list.filter((item) => item.retired).map((item) => item.id),
    [clean],
  );
  assert.equal(host.service.view(clean), null);
  assert.equal(read(livePath), 'export const value = 4');
  assert.equal(read(dirtyPath), 'export const value = 3');
  assert.equal(read(cwd), 'export const value = 2');
});

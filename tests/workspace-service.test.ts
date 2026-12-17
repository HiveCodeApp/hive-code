import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  existsSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceService } from '../apps/server/src/workspace-service.ts';
import { changes } from '../apps/server/src/changes.ts';
import { Engine } from '../packages/core/src/engine.ts';

test('isolation survives restart, protects edits and requires a current preview or explicit inactivity policy', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-ownership-')));
  const cwd = join(root, 'repo'),
    state = join(root, 'state'),
    db = join(state, 'project.sqlite');
  mkdirSync(cwd);
  mkdirSync(state, { mode: 0o700 });
  const git = (...args: string[]) => execFileSync('git', args, { cwd, timeout: process.platform === 'win32' ? 30000 : 8000 });
  git('init', '-q');
  writeFileSync(join(cwd, 'readme.md'), 'initial\n');
  git('add', 'readme.md');
  git('-c', 'user.name=Hive', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'base');
  writeFileSync(join(cwd, 'readme.md'), 'unsaved\n');
  let now = Date.now();
  const clock = () => now;
  function start() {
    const engine: Engine = new Engine({
      cwd,
      db,
      now: clock,
      blocked: () => null,
      available: ['demo'],
      workspace: (id, signal) => service.acquire(id, signal),
      run: async (input) => {
        assert.notEqual(input.cwd, cwd);
        assert.equal(readFileSync(join(input.cwd, 'readme.md'), 'utf8'), 'initial\n');
        input.emit({ type: 'text', text: 'done' });
      },
    });
    const service = workspaceService(state, cwd, engine, clock);
    return {
      engine,
      service,
      close: async () => {
        await engine.close();
        await service.close();
      },
    };
  }
  let host = start();
  t.after(async () => {
    await host.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const create = async () => {
    const id = host.engine.command(randomUUID(), {
      kind: 'create',
      provider: 'demo',
      prompt: 'isolated',
      isolated: true,
    });
    host.engine.tick();
    for (let n = 0; n < 600 && host.engine.list.find((x) => x.id === id)?.active; n++) await wait(25);
    const thread = host.engine.list.find((x) => x.id === id)!;
    assert.equal(thread.status, 'idle', thread.messages.at(-1)?.text);
    return id;
  };
  const id = await create();
  const path = host.service.view(id)!.path;
  const version = new DatabaseSync(db);
  try {
    assert.equal(version.prepare('PRAGMA user_version').get()?.user_version, 2);
  } finally {
    version.close();
  }
  assert.equal(readFileSync(join(cwd, 'readme.md'), 'utf8'), 'unsaved\n');
  const act = (kind: string, session = 'A') => host.service.request({ kind, id }, session);
  await assert.rejects(act('clean'));
  assert.equal((await act('inspect')).checked?.blocker, null);
  await assert.rejects(act('clean', 'B'));
  writeFileSync(join(path, 'readme.md'), 'new content\n');
  assert.match((await changes(path, 'readme.md', host.service.view(id)!.base)).patch!, /new content/);
  await assert.rejects(act('clean'));
  assert.ok(!host.engine.list[0].retired);
  assert.ok(existsSync(path));
  writeFileSync(join(path, 'readme.md'), 'initial\n');
  assert.equal((await act('inspect')).checked?.blocker, null);
  // Measuring can't consume or authorize a cleanup. It accepts only current,
  // registered workspace IDs and discloses no paths, names or file contents.
  const report = await host.service.storage({ ids: [id] });
  assert.ok(report.drive && report.drive.available <= report.drive.total);
  assert.ok(report.databaseBytes && report.databaseBytes > 0);
  assert.equal(report.threads, 1);
  assert.equal(report.workspaces.length, 1);
  assert.equal(report.workspaces[0].id, id);
  assert.ok(report.workspaces[0].bytes >= 8 && !report.workspaces[0].partial);
  assert.doesNotMatch(JSON.stringify(report), /readme|ownership|isolated|initial/);
  await act('clean');
  await assert.rejects(host.service.storage({ ids: [id] }));
  assert.equal(host.service.view(id), null);
  assert.ok(!existsSync(path));
  assert.ok(host.engine.list[0].retired);
  const next = await create();
  const second = host.service.view(next)!.path;
  now = Date.now() + 8 * 86400000;
  await host.service.sweep();
  assert.ok(existsSync(second));
  for (const body of [
    { ids: [randomUUID()] },
    { ids: [next, next] },
    { ids: [next], path: cwd },
    { ids: [cwd] },
    { ids: Array.from({ length: 9 }, () => randomUUID()) },
  ])
    await assert.rejects(host.service.storage(body));
  const unfinished = host.service.storage({ ids: [next] });
  await assert.rejects(host.service.storage({ ids: [next] }));
  await unfinished;
  await assert.rejects(host.service.request({ kind: 'clean', id: next }, 'A'));
  const policy = (previous: unknown, value: unknown) =>
    host.service.request({ kind: 'retention', previous, value }, 'A');
  const off = { auto: false, days: 7 };
  const month = { auto: true, days: 30 };
  await assert.rejects(policy(off, { auto: true, days: 0 }));
  await policy(off, month);
  await assert.rejects(policy(off, { auto: true, days: 7 })); // stale second tab
  await host.close();
  host = start();
  const list = await host.service.request({ kind: 'list' }, 'B');
  assert.equal(list.auto, true);
  assert.equal(list.days, 30);
  assert.ok(list.items[0].lastUsed >= list.items[0].created);
  await host.service.sweep();
  assert.ok(existsSync(second));
  // An old browser toggling auto must preserve the chosen time.
  await host.service.request({ kind: 'auto', value: false }, 'A');
  assert.equal((await host.service.request({ kind: 'auto', value: true }, 'A')).days, 30);
  now = list.items[0].lastUsed + 30 * 86400000;
  writeFileSync(join(second, 'precious.txt'), 'keep me');
  const file = join(state, 'cleanup-' + createHash('sha256').update(cwd).digest('hex'));
  const saved = readFileSync(file);
  writeFileSync(file, 'unreadable');
  await assert.rejects(host.service.request({ kind: 'auto', value: true }, 'A'));
  assert.equal(readFileSync(file, 'utf8'), 'unreadable');
  writeFileSync(file, saved);
  const dirty = await host.service.storage({ ids: [next] });
  assert.ok(dirty.workspaces[0].bytes > report.workspaces[0].bytes);
  await host.service.sweep();
  assert.ok(existsSync(second));
  rmSync(join(second, 'precious.txt'));
  await host.service.request({ kind: 'pin', id: next, value: true }, 'A');
  await host.close();
  host = start();
  await host.service.sweep();
  assert.ok(existsSync(second));
  await host.service.request({ kind: 'pin', id: next, value: false }, 'A');
  await host.service.sweep();
  assert.ok(!existsSync(second));
  assert.ok(host.engine.list.every((x) => x.retired));
});

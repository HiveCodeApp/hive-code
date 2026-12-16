import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { projectOverview } from '../apps/server/src/project-context.ts';
import { serve } from '../apps/server/src/server.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { contextPrefix, notesLimit } from '../packages/contracts/src/project-context.ts';

function folder(ctx: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-context-'));
  ctx.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

test('overview uses a bounded layout and local history, without file contents or ancestor history', async (ctx) => {
  const cwd = folder(ctx);
  assert.equal(await projectOverview(cwd), '');
  const git = (...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true });
  git('init', '-q');
  for (const subject of ['Old task', 'New layout', 'Added login', 'Fix password=example']) {
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '--allow-empty',
      '-qm',
      subject,
    );
  }
  mkdirSync(join(cwd, 'apps/web'), { recursive: true });
  mkdirSync(join(cwd, 'docs'));
  for (const path of [
    'README.md',
    'AGENTS.md',
    'docs/architecture.md',
    'package.json',
    '.env',
    'private.txt',
  ])
    writeFileSync(join(cwd, path), 'sensitive body');
  const result = await projectOverview(cwd);
  for (const text of [
    'AGENTS.md',
    'README.md',
    'docs/architecture.md',
    'apps/web/',
    'package.json',
    'New layout',
    'Added login',
    '[redacted]',
  ])
    assert.ok(result.includes(text), text);
  assert.doesNotMatch(result, /Old task|example|sensitive body|private|\.env/);
  assert.ok(result.length < 1000);
  const child = join(cwd, 'apps/web');
  symlinkSync(join(cwd, 'docs'), join(child, 'docs'), 'junction');
  assert.equal(await projectOverview(child), '');
});

test('project notes use authenticated storage, reject stale updates and stay scoped across restarts', async (ctx) => {
  const cwd = folder(ctx);
  async function open(name: string) {
    const app = await serve({
      db: join(cwd, name + '.sqlite'),
      cwd,
      port: 0,
      limit: 1,
      available: ['demo'],
      discover: async () => {
        throw Error('offline');
      },
    });
    const cookie = 'hive=' + app.createSession();
    const request = (body?: unknown, auth = true) =>
      fetch(app.origin + '/api/project-context', {
        method: body ? 'POST' : 'GET',
        headers: { cookie: auth ? cookie : '', origin: app.origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    return { request, close: app.close };
  }
  const data = { notes: 'Use the existing auth module.', enabled: false, version: 0 };
  const app = await open('a');
  try {
    assert.equal((await app.request(undefined, false)).status, 401);
    assert.equal((await app.request(data, false)).status, 401);
    for (const notes of ['password=example', 'a'.repeat(notesLimit + 1), 'a\0b']) {
      assert.equal((await app.request({ ...data, notes })).status, 400);
    }
    assert.equal((await app.request(data)).status, 200);
    assert.equal((await app.request({ ...data, notes: 'outdated' })).status, 409);
  } finally {
    await app.close();
  }
  for (const name of ['a', 'b']) {
    const next = await open(name);
    try {
      const state = await (await next.request()).json();
      assert.equal(state.notes, name === 'a' ? data.notes : '');
      assert.equal(state.enabled, name === 'b');
      if (name === 'a')
        assert.equal((await next.request({ ...data, version: state.version, notes: '' })).status, 200);
    } finally {
      await next.close();
    }
  }
});

async function until(done: () => boolean) {
  for (let i = 0; i < 250; i++) {
    if (done()) return;
    await delay(4);
  }
  assert.fail('Timed out');
}

test('context is sent once to the lead in the actual checkout, outside chat, titles and review briefs', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-context-engine-'));
  const db = join(cwd, 'context.sqlite');
  const calls: string[] = [];
  const scans: string[] = [];
  const open = () =>
    new Engine({
      cwd,
      db,
      available: ['codex', 'claude', 'demo'],
      blocked: () => null,
      workspace: async () => join(cwd, 'isolated'),
      projectOverview: async (path) => {
        scans.push(path);
        return 'Layout: apps/web/';
      },
      run: async ({ prompt, emit }) => {
        calls.push(prompt);
        if (prompt.startsWith('HIVE_PLAN'))
          emit({ type: 'text', text: 'HIVE_TITLE: Fix login\nProposal\nREVIEW: inspect' });
        else emit({ type: 'text', text: 'Done' });
      },
    });
  let e = open();
  ctx.after(async () => {
    await e.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const notes = 'Use the existing auth module.';
  e.saveProjectContext({ enabled: true, notes, version: 0 });
  const id = e.command(randomUUID(), {
    kind: 'create',
    provider: 'codex',
    peer: 'claude',
    isolated: true,
    prompt: 'Fix login',
  });
  await e.close();
  e = open();
  e.tick();
  await until(() => e.list[0].status === 'waiting');
  assert.ok(calls[0].includes(contextPrefix('Layout: apps/web/', notes)));
  assert.ok(calls[0].endsWith('Fix login'));
  assert.equal(e.list[0].title, 'Fix login');
  assert.ok(!JSON.stringify(e.list).includes(notes));
  e.tick();
  await until(() => e.list[1].status === 'idle');
  e.tick();
  await until(() => e.list[0].status === 'idle');
  await e.close();
  e = open();
  e.command(randomUUID(), { kind: 'send', id, mode: 'queue', prompt: 'Follow up' });
  e.tick();
  await until(() => e.list[0].status === 'idle');
  assert.equal(calls[3], 'Follow up');
  assert.ok(calls.slice(1).every((s) => !s.includes(notes)));
  assert.deepEqual(scans, [join(cwd, 'isolated')]);
});

test('schedule refreshes on first use only, opt-out and demo skip collection, missing overview preserves notes', async (ctx) => {
  let now = 100;
  let scans = 0;
  const calls: string[] = [];
  const e = new Engine({
    db: ':memory:',
    cwd: tmpdir(),
    available: ['codex', 'demo'],
    now: () => now,
    autoTitles: () => false,
    blocked: () => null,
    projectOverview: async () => {
      scans++;
      throw Error('offline');
    },
    run: async ({ prompt }) => {
      calls.push(prompt);
    },
  });
  ctx.after(() => e.close());
  const create = { kind: 'create', provider: 'codex', prompt: 'Check uptime' } as const;
  e.command(randomUUID(), { ...create, at: 200, interval: 'hourly' });
  e.saveProjectContext({ notes: 'New convention', enabled: true, version: 0 });
  for (now of [200, 3600200]) {
    e.tick();
    await until(() => e.list[0].status === 'idle');
  }
  assert.match(calls[0], /New convention/);
  assert.equal(calls[1], create.prompt);
  e.command(randomUUID(), { ...create, provider: 'demo' });
  e.command(randomUUID(), create);
  e.saveProjectContext({ notes: 'New convention', enabled: false, version: 1 });
  e.command(randomUUID(), create);
  e.tick();
  // The second writer waits until the next tick on a shared checkout.
  await until(() => e.list[2].status === 'idle');
  e.tick();
  await until(() => e.list.every((t) => t.status === 'idle'));
  assert.equal(scans, 1);
  assert.deepEqual(calls.slice(2), [create.prompt, create.prompt, create.prompt]);
});

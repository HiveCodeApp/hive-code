import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { Projects } from '../apps/desktop/src/projects.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { serve } from '../apps/server/src/server.ts';
import { snoozeLimit, type Command, type Thread } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { Store } from '../packages/core/src/store.ts';
import { threadRepositories } from '../packages/core/src/recent-projects.ts';
import { titlePrompt, titleReply } from '../packages/core/src/thread-title.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const minute = 60_000;
// Windows cannot delete a folder while a database inside it is open.
const closing = new WeakMap<TestContext, (() => unknown)[]>();
const beforeRemoval = (ctx: TestContext, close: () => unknown) => closing.get(ctx)!.push(close);
function folder(ctx: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-menu-')));
  const closers: (() => unknown)[] = [];
  closing.set(ctx, closers);
  ctx.after(async () => {
    for (const close of closers) await close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  return root;
}
function project(ctx: TestContext) {
  const cwd = folder(ctx);
  let now = minute;
  const open = () =>
    new Engine({
      cwd,
      db: join(cwd, 'project.sqlite'),
      available: ['demo'],
      now: () => now,
      autoSettle: () => ({ since: 0, minutes: 1 }),
      blocked: () => null,
      run: async ({ emit, prompt, approve }) => {
        if (prompt === 'approval') await approve('Continue?');
        if (prompt === 'error') throw Error('Simulated failure');
        emit({ type: 'text', text: 'Done' });
      },
    });
  let engine = open();
  beforeRemoval(ctx, () => engine.close());
  const send = (command: Command) => engine.command(randomUUID(), command);
  return {
    send,
    create: (prompt: string) => send({ kind: 'create', provider: 'demo', prompt }),
    thread: (id: string) => engine.list.find((t) => t.id === id)!,
    now: () => now,
    async tick(elapsed = 0) {
      now += elapsed;
      engine.tick();
      await flush();
      await flush();
    },
    async restart() {
      await engine.close();
      engine = open();
    },
  };
}

test('a pinned thread stays in Working until it is unpinned or settled', async (ctx) => {
  const p = project(ctx);
  const id = p.create('Keep');
  await p.tick();
  p.send({ kind: 'pin', id, pinned: true });
  await p.tick(5 * minute);
  assert.ok(!p.thread(id).settled, 'auto-settle leaves pinned threads alone');
  p.send({ kind: 'settle', id, settled: true });
  assert.equal(p.thread(id).pinned, undefined);
  p.send({ kind: 'pin', id, pinned: true });
  assert.equal(p.thread(id).settled, false, 'pinning a settled thread brings it back');
  await p.restart();
  assert.equal(p.thread(id).pinned, true);
  p.send({ kind: 'pin', id, pinned: false });
  assert.ok(!('pinned' in p.thread(id)));
});

test('a snoozed thread returns on time, after a restart and as soon as it needs the owner', async (ctx) => {
  const p = project(ctx);
  const id = p.create('Later');
  await p.tick();
  p.send({ kind: 'settle', id, settled: true });
  const until = p.now() + 10 * minute;
  p.send({ kind: 'snooze', id, until });
  assert.equal(p.thread(id).snoozedUntil, until);
  assert.ok(!p.thread(id).settled);
  p.send({ kind: 'rename', id, title: 'Still away' });
  await p.tick(9 * minute);
  assert.equal(p.thread(id).snoozedUntil, until, 'renaming and auto-settle leave it snoozed');
  await p.restart();
  await p.tick(minute);
  assert.equal(p.thread(id).snoozedUntil, undefined);
  assert.equal(p.thread(id).settled, false);
  assert.equal(p.thread(id).activityAt, p.now());

  for (const at of [p.now(), p.now() + snoozeLimit + 1])
    assert.throws(() => p.send({ kind: 'snooze', id, until: at }), /next year/);

  const later = () => p.send({ kind: 'snooze', id, until: p.now() + 60 * minute });
  for (const prompt of ['approval', 'error']) {
    p.send({ kind: 'send', id, mode: 'queue', prompt });
    later();
    await p.tick();
    assert.equal(p.thread(id).snoozedUntil, undefined, prompt);
    if (prompt === 'approval')
      p.send({ kind: 'decide', id, approval: p.thread(id).approval!.id, accept: true });
    await p.tick();
  }
  // Finishing quietly is not a reason to come back.
  p.send({ kind: 'send', id, mode: 'queue', prompt: 'fine' });
  later();
  await p.tick();
  assert.equal(p.thread(id).status, 'idle');
  assert.ok(p.thread(id).snoozedUntil);
  p.send({ kind: 'snooze', id, until: null });
  assert.equal(p.thread(id).snoozedUntil, undefined);
});

test('a new title uses only messages from the current account and accepts one clean line', () => {
  const thread = {
    provider: 'codex',
    messages: [
      { role: 'user', text: 'Private to the first account' },
      { role: 'system', text: 'Connected to a new account. Earlier messages stay here.' },
      { role: 'user', text: 'Fix the login page. password=hunter22222' },
    ],
  } as Thread;
  const prompt = titlePrompt(thread)!;
  assert.match(prompt, /login page/);
  assert.doesNotMatch(prompt, /first account|hunter2/);
  assert.equal(titlePrompt({ ...thread, messages: thread.messages.slice(0, 2) }), undefined);
  assert.equal(titleReply('\n**"Fix the login page."**\nextra'), 'Fix the login page');
  assert.equal(titleReply('HIVE_TITLE: Login fixes'), 'Login fixes');
  assert.equal(titleReply('  \n'), undefined);
  assert.equal(titleReply('x'.repeat(200)), undefined);
});

function chat(extra: Partial<Thread> = {}): Thread {
  return {
    id: randomUUID(),
    provider: 'codex',
    accountId: randomUUID(),
    created: 1,
    updated: 2,
    activityAt: 2,
    title: 'Topic',
    messages: [
      { id: randomUUID(), role: 'user', at: 1, text: 'Start' },
      { id: randomUUID(), role: 'assistant', at: 2, text: 'Earlier reply' },
    ],
    status: 'idle',
    session: 'old-session',
    queue: [],
    children: [],
    ...extra,
  };
}
const note = { id: randomUUID(), name: 'note.txt', marker: '[File 1]', size: 2, type: 'text/plain' };
function engineAt(cwd: string, db: string, prompts: string[] = []) {
  return new Engine({
    cwd,
    db,
    available: ['codex'],
    blocked: () => null,
    run: async (input) => {
      assert.notEqual(input.sessionId, 'old-session');
      prompts.push(input.prompt);
    },
  });
}

test('an earlier profile cannot rename a conversation after its account changes', async (ctx) => {
  const cwd = folder(ctx);
  const file = join(cwd, 'profile.sqlite');
  const store = new Store(file);
  const t = chat();
  store.write([t], 'create');
  store.close();
  const engine = engineAt(cwd, file);
  beforeRemoval(ctx, () => engine.close());
  const request = engine.titleRequest(t.id);
  engine.command(randomUUID(), { kind: 'configure', id: t.id, provider: 'codex', accountId: randomUUID() });
  assert.throws(() => engine.applyTitle(t.id, request, 'Earlier account reply'), /changed/);
  assert.equal(engine.list[0].title, t.title);
  assert.throws(() => engine.titleRequest(t.id), /Send a message/);
});

test('moving a team keeps its history and files, and starts a fresh session there', async (ctx) => {
  const cwd = folder(ctx);
  const [a, b] = ['a.sqlite', 'b.sqlite'].map((name) => join(cwd, name));
  const lead = chat({ pinned: true, status: 'failed', isolated: true });
  const child = chat({ parent: lead.id });
  lead.children = [child.id];
  lead.messages[0].attachments = [note];
  const verdict = 'Review only. gh repo clone private/reviewer-only';
  // A reviewer using a second profile of the same provider wrote this reply.
  assert.notEqual(lead.accountId, child.accountId);
  lead.messages.push({
    id: randomUUID(),
    role: 'assistant',
    provider: child.provider,
    text: verdict,
    verdict: true,
    at: 3,
  });
  assert.doesNotMatch(titlePrompt(lead)!, /reviewer-only/);
  assert.deepEqual(threadRepositories(lead), []);
  const other = chat();
  const blocked = [
    chat({ queue: [{ id: randomUUID(), prompt: 'next', at: 1, kind: 'chat' }] }),
    chat({ schedule: { at: Date.now() + 1e9, prompt: 'later' } }),
    chat({ retired: true }),
    chat({ personal: { inheritedAsk: true } }),
  ];
  const source = new Store(a);
  source.write([lead, child, other, ...blocked], 'create', undefined, undefined, [
    { ref: note, data: Buffer.from('ok') },
  ]);
  source.close();
  const engine = engineAt(cwd, a);
  const target = { db: b, from: 'Here', to: 'There', isolated: false };
  for (const t of [...blocked, child]) assert.throws(() => engine.moveThread(t.id, target));
  const revision = engine.revision;
  engine.moveThread(lead.id, target);
  assert.ok(engine.revision > revision, 'open windows refresh');
  assert.ok(!engine.list.some((t) => t.id === lead.id || t.id === child.id));
  assert.equal(engine.attachment(note.id), undefined);
  assert.throws(() => engine.moveThread(lead.id, target), /Unknown thread/);
  await engine.close();

  const prompts: string[] = [];
  const there = engineAt(cwd, b, prompts);
  beforeRemoval(ctx, () => there.close());
  const moved = there.list.find((t) => t.id === lead.id)!;
  assert.equal(there.list.length, 2);
  assert.equal(moved.pinned, true);
  assert.equal(moved.status, 'stopped');
  assert.ok(!moved.isolated && !moved.movingTo && !moved.session);
  assert.match(moved.messages.at(-1)!.text, /^Moved from Here to There/);
  assert.equal(Buffer.from(there.attachment(note.id)!.data).toString(), 'ok');
  there.command(randomUUID(), { kind: 'send', id: lead.id, prompt: 'Next', mode: 'queue' });
  there.tick();
  await flush();
  assert.ok(moved.messages.some((m) => m.verdict && m.text === verdict));
  assert.doesNotMatch(prompts[0], /reviewer-only/);
  assert.match(prompts[0], /Earlier reply/);
  assert.ok(prompts[0].endsWith('Next'));
});

test('a partial team journal cannot drop a lead or strand its child on restart', async (ctx) => {
  const cwd = folder(ctx);
  const [a, b] = ['a.sqlite', 'b.sqlite'].map((name) => join(cwd, name));
  const lead = chat({ movingTo: 'b.sqlite' });
  const child = chat({ parent: lead.id });
  lead.children = [child.id];
  const source = new Store(a);
  source.write([lead, child], 'create');
  source.close();
  const destination = new Store(b);
  destination.write([{ ...lead, movingTo: undefined }], 'create');
  destination.close();
  const engine = engineAt(cwd, a);
  beforeRemoval(ctx, () => engine.close());
  assert.equal(engine.writeFailed, true);
  assert.equal(engine.list.length, 2);
  assert.equal(engine.list.find((t) => t.id === lead.id)?.movingTo, 'b.sqlite');
});

test('an interrupted move leaves the thread in exactly one project', async (ctx) => {
  const cwd = folder(ctx);
  const [a, b] = ['a.sqlite', 'b.sqlite'].map((name) => join(cwd, name));
  const arrived = chat({ movingTo: 'b.sqlite' });
  const missed = chat({ movingTo: 'b.sqlite' });
  const gone = chat({ movingTo: 'missing.sqlite' });
  let store = new Store(a);
  store.write([arrived, missed, gone], 'create');
  store.close();
  store = new Store(b);
  store.write([{ ...arrived, movingTo: undefined }], 'create');
  store.close();
  const engine = engineAt(cwd, a);
  assert.deepEqual(engine.list.map((t) => t.id).sort(), [missed.id, gone.id].sort());
  assert.ok(engine.list.every((t) => !t.movingTo));
  assert.ok(!existsSync(join(cwd, 'missing.sqlite')));

  // A destination that already has the ID must never cost the original.
  store = new Store(b);
  store.write([missed], 'create');
  store.close();
  assert.throws(() => engine.moveThread(missed.id, { db: b, from: 'A', to: 'B', isolated: false }));
  assert.ok(engine.list.some((t) => t.id === missed.id && !t.movingTo));
  await engine.close();
});

test('the service lists closed projects, moves clean threads and renames on request', async (ctx) => {
  const root = folder(ctx);
  const home = openHome(join(root, 'state'));
  const projects = new Projects(home);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      encoding: 'utf8',
    });
  const open = (name: string) => {
    const path = join(root, name);
    mkdirSync(path);
    git(path, 'init', '-q');
    writeFileSync(join(path, 'a.txt'), 'a\n');
    git(path, 'add', '.');
    git(path, 'commit', '-qm', 'start');
    return home.project(path);
  };
  const [here, there] = [open('Here'), open('There')];
  await projects.remember(there);
  await projects.remember(here);
  const start = (project: typeof here) =>
    serve({
      ...project,
      port: 0,
      limit: 2,
      available: ['demo'],
      accountRoot: home.root,
      sampleHost: () => syntheticSample(),
      discover: async () => {
        throw Error('No hardware in fixture');
      },
      ask: async () => '"Better name"',
    });
  let app = await start(here);
  beforeRemoval(ctx, async () => {
    await app.close();
    projects.close();
    home.close();
  });
  const post = async (path: string, body: unknown) => {
    const response = await fetch(app.origin + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: app.origin,
        cookie: 'hive=' + app.createSession(),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const create = async (prompt: string) => {
    const { status, body } = await post('/api/command', {
      key: randomUUID(),
      command: { kind: 'create', provider: 'demo', prompt, isolated: true },
    });
    assert.equal(status, 200);
    for (let i = 0; i < 200; i++) {
      if (app.threads().find((t) => t.id === body)?.status === 'idle') return body as string;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail('The demo turn did not finish');
  };
  const clean = await create('Clean thread');
  const edited = await create('Edited thread');
  const worktree = (id: string) =>
    git(here.cwd, 'worktree', 'list', '--porcelain')
      .split('\n')
      .find((line) => line.endsWith(id))
      ?.slice('worktree '.length);
  writeFileSync(join(worktree(edited)!, 'b.txt'), 'new\n');

  assert.deepEqual(await post('/api/regenerate-title', { id: clean }), { status: 200, body: 'Better name' });
  assert.equal((await post('/api/regenerate-title', { id: randomUUID() })).status, 409);
  assert.equal((await post('/api/regenerate-title', {})).status, 400);

  assert.match((await app.moveThread(edited, there))!, /changes that would stay behind/);
  // Files hidden by the overlap preview are still changes for a move.
  const ignored = join(worktree(clean)!, 'cache-tools');
  mkdirSync(ignored);
  writeFileSync(join(ignored, 'new.txt'), 'important');
  assert.match((await app.moveThread(clean, there))!, /changes that would stay behind/);
  assert.ok(existsSync(join(ignored, 'new.txt')));
  rmSync(ignored, { recursive: true });
  // Unavailable Git metadata must not look like permission to use a
  // different, shared workspace. Keep the original on either failure.
  const dot = join(there.cwd, '.git');
  const parked = dot + '.parked';
  renameSync(dot, parked);
  try {
    writeFileSync(dot, 'unusable fixture');
    assert.ok(await app.moveThread(clean, there));
    assert.ok(worktree(clean));
  } finally {
    rmSync(dot, { force: true });
    renameSync(parked, dot);
  }
  await app.close();
  const sourceDot = join(here.cwd, '.git');
  renameSync(sourceDot, sourceDot + '.parked');
  try {
    app = await start(here);
    assert.match((await app.moveThread(clean, there))!, /couldn’t check/);
    assert.ok(app.threads().some((t) => t.id === clean));
    await app.close();
  } finally {
    renameSync(sourceDot + '.parked', sourceDot);
  }
  app = await start(here);
  assert.ok(await app.moveThread(clean, here), 'the open project is not a destination');
  assert.equal(await app.moveThread(clean, there), null);
  assert.equal(worktree(clean), undefined, 'an unchanged worktree is removed');
  assert.ok(worktree(edited));
  assert.ok(!app.threads().some((t) => t.id === clean));

  const list = projects.threads(here.cwd);
  assert.deepEqual(
    list.projects.map(({ name, current }) => [name, current]),
    [
      ['Here', true],
      ['There', false],
      ['Scratch', false],
    ],
  );
  assert.deepEqual(
    list.threads.map(({ id, title, project }) => [id, title, project]),
    [[clean, 'Better name', list.projects[1].id]],
  );
  assert.ok(!JSON.stringify(list).includes(root), 'paths stay out of the renderer');
  const live = {
    ...list.threads[0],
    status: 'approval' as const,
    waiting: true as const,
    chatMode: 'review' as const,
  };
  assert.deepEqual(
    projects.threads(here.cwd, [], [live]).threads,
    [live],
    'live status replaces the closed summary',
  );

  // The edited thread keeps working, and the project it left lists its own threads again.
  await app.close();
  app = await start(there);
  assert.equal(app.threads()[0].id, clean);
  assert.deepEqual(
    projects.threads(there.cwd).threads.map((t) => t.id),
    [edited],
  );
});

test('duplicate folder labels remain distinct and stable in the picker and move menu', async (ctx) => {
  const root = folder(ctx);
  const home = openHome(join(root, 'state'));
  const projects = new Projects(home);
  beforeRemoval(ctx, () => {
    projects.close();
    home.close();
  });
  const folders = ['one/site', 'two/site', 'three/Scratch'].map((name) => {
    const folder = join(root, name);
    mkdirSync(folder, { recursive: true });
    return home.project(folder);
  });
  for (const p of folders) await projects.remember(p);
  const labels = () => {
    const list = projects.threads(folders[0].cwd).projects;
    assert.equal(new Set(list.map((p) => p.name)).size, 4);
    assert.ok(!JSON.stringify(list).includes(root));
    const saved = projects.list(folders[0].cwd, []).saved;
    for (const entry of saved) assert.equal(list.find((p) => p.id === entry.id)?.name, entry.name);
    return Object.fromEntries(saved.map((p) => [p.id, p.name]));
  };
  const before = labels();
  await projects.remember(folders[0]);
  assert.deepEqual(labels(), before);
});

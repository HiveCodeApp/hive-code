import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { openHome } from '../apps/server/src/runtime.ts';
import { CatalogError, type ProjectCatalog } from '../apps/server/src/project-catalog.ts';
import { serve } from '../apps/server/src/server.ts';
import type { demo } from '../packages/core/src/demo.ts';
import { projectRequestPath, projectRoute } from '../packages/contracts/src/host-projects.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const secret = 'a-private-test-access-key';
type Run = Parameters<ReturnType<typeof demo>>[0];
type Thread = {
  id: string;
  status: string;
  reason?: string;
  approval?: { id: string };
  messages: { role: string; text: string }[];
};

async function until<T>(read: () => Promise<T | undefined | false> | T | undefined | false): Promise<T> {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await wait(20);
  }
  throw Error('Timed out');
}

// A home, three project folders and a catalog that survives service restarts.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'hive-host-projects-'));
  const folders = Object.fromEntries(
    ['alpha', 'beta', 'gamma'].map((name) => {
      const path = join(root, name);
      mkdirSync(path);
      return [name, path];
    }),
  );
  mkdirSync(join(root, 'home'), { mode: 0o700 });
  const home = openHome(join(root, 'home'));
  const entries = Object.entries(folders).map(([name, path]) => {
    const project = home.project(path);
    return { id: project.db.slice(-71, -7), name, project, open: false };
  });
  const asked: string[][] = [];
  const catalog: ProjectCatalog = {
    folder: '~/projects',
    list: () => entries.map(({ id, name, open }) => ({ id, name, open })),
    async resolve(request) {
      const entry = entries.find((e) =>
        request.kind === 'open'
          ? e.id === request.id
          : request.kind === 'folder' && e.project.cwd === request.path,
      );
      if (!entry) throw new CatalogError('Saved folder unavailable.');
      return { id: entry.id, project: entry.project };
    },
    setOpen(id, open) {
      entries.find((e) => e.id === id)!.open = open;
    },
    threads(closed) {
      asked.push(closed);
      return [];
    },
    close() {},
  };
  const runs: Run[] = [];
  async function start(limit = 8) {
    const app = await serve({
      ...entries[0].project,
      port: 0,
      limit,
      secret,
      catalog,
      available: ['demo'],
      accountRoot: home.root,
      sampleHost: () => syntheticSample(),
      sampleGpu: async () => [],
      discover: async () => {
        throw Error('Offline fixture');
      },
      // Each turn runs until the test finishes it.
      simulation: (input) =>
        new Promise<void>((resolve, reject) => {
          runs.push(Object.assign(input, { finish: resolve }));
          input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true });
        }),
    });
    const headers = { 'content-type': 'application/json', origin: app.origin };
    const unlock = await fetch(app.origin + '/api/unlock', {
      method: 'POST',
      headers,
      body: JSON.stringify(secret),
    });
    const cookie = unlock.headers.get('set-cookie')!.split(';')[0];
    async function call(project: string | undefined, path: string, body?: unknown) {
      const response = await fetch(app.origin + projectRequestPath(project, '/api/' + path), {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? { cookie } : { ...headers, cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    }
    const send = async (project: string | undefined, prompt: string) =>
      (await call(project, 'command', {
        key: randomUUID(),
        command: { kind: 'create', provider: 'demo', prompt },
      })) as { status: number; body: string };
    const threads = async (project?: string) => (await call(project, 'state')).body.threads as Thread[];
    return { app, call, send, threads, cookie };
  }
  return {
    accountRoot: home.root,
    scratch: home.project(),
    ids: entries.map((e) => e.id),
    entries,
    runs,
    asked,
    start,
    end() {
      home.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
test('desktop keeps a run live across Scratch visits and retires the previous session', async (t) => {
  const f = fixture();
  const original = f.entries[0].project;
  const app = await serve({
    ...original,
    accountRoot: f.accountRoot,
    port: 0,
    limit: 2,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('offline');
    },
    simulation: async (input) => {
      f.runs.push(input);
      await input.approve('Continue?');
    },
  });
  t.after(async () => {
    await app.close();
    f.end();
  });
  async function send(cookie: string, prompt: string) {
    const res = await fetch(app.origin + '/api/command', {
      method: 'POST',
      headers: { cookie, origin: app.origin, 'content-type': 'application/json' },
      body: JSON.stringify({ key: randomUUID(), command: { kind: 'create', provider: 'demo', prompt } }),
    });
    assert.equal(res.status, 200);
    return await res.json();
  }
  const cookie = 'hive=' + app.createSession();
  const first = await send(cookie, 'First');
  await until(() => app.threads()[0]?.status === 'approval');
  await app.selectDesktopProject(f.scratch);
  assert.equal(app.scratchMentions('team/Atlas'), false);
  assert.equal((await fetch(app.origin + '/api/state', { headers: { cookie } })).status, 401);
  assert.equal(app.threads().length, 0);
  assert.equal(app.desktopRows()[0].project, f.ids[0] + '.sqlite');
  assert.equal(app.desktopRows()[0].waiting, true);
  const second = await send('hive=' + app.createSession(), 'Second project team/Atlas');
  await until(() => app.threads()[0]?.status === 'approval');
  assert.equal(app.scratchMentions('Team/atlas'), true);
  assert.equal(app.scratchMentions('other/Atlas'), false);
  await app.selectDesktopProject(original);
  assert.equal(app.threads()[0].id, first);
  assert.equal(app.desktopRows()[0].project, 'scratch');
  assert.equal(app.desktopRows()[0].id, second);
  assert.equal(app.desktopRows()[0].chatMode ?? 'normal', 'normal');
  assert.equal(app.counts().waiting, 2);
  assert.equal(f.runs.length, 2);
  assert.ok(f.runs.every((run) => !run.signal.aborted));
});

const finish = (run: Run) => (run as Run & { finish: () => void }).finish();

test('a destination with an open engine must close before a desktop move', async (t) => {
  const f = fixture();
  const host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [, beta] = f.ids;
  await host.call(undefined, 'host-projects', { kind: 'open', id: beta });
  const { body: id } = await host.send(undefined, 'Keep this chat here');
  await until(() => f.runs[0]);
  finish(f.runs[0]);
  await until(() => host.app.threads()[0]?.status === 'idle');
  assert.match((await host.app.moveThread(id, f.entries[1].project))!, /Close the destination/);
  assert.equal(host.app.threads()[0].id, id);
  assert.deepEqual(await host.threads(beta), []);
});

test('project routes name one open project and leave other paths alone', () => {
  const id = 'a'.repeat(64);
  assert.deepEqual(projectRoute('/api/p/' + id + '/changes?file=a'), {
    project: id,
    path: '/api/changes?file=a',
  });
  assert.deepEqual(projectRoute('/api/p/scratch/state'), { project: 'scratch', path: '/api/state' });
  for (const path of ['/api/state', '/api/p/../state', '/api/p/' + id, '/api/p/nope/state', '/'])
    assert.equal(projectRoute(path), undefined);
  assert.equal(projectRequestPath(undefined, '/api/state'), '/api/state');
  assert.equal(projectRequestPath('scratch', '/api/state'), '/api/p/scratch/state');
  assert.equal(projectRequestPath('scratch', '/assets/a.js'), '/assets/a.js');
});

test('projects run side by side and keep their threads apart', async (t) => {
  const f = fixture();
  const host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [alpha, beta] = f.ids;
  assert.equal((await host.call(beta, 'state')).status, 404);
  assert.deepEqual((await host.call(undefined, 'host-projects', { kind: 'open', id: beta })).body, {
    id: beta,
  });
  const a = await host.send(undefined, 'Work in alpha');
  const b = await host.send(beta, 'Work in beta');
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  await until(() => f.runs.length === 2);
  assert.deepEqual(
    f.runs.map((r) => r.cwd).sort(),
    [f.entries[0].project.cwd, f.entries[1].project.cwd].sort(),
  );
  assert.deepEqual(
    (await host.threads()).map((x) => x.id),
    [a.body],
  );
  assert.deepEqual(
    (await host.threads(alpha)).map((x) => x.id),
    [a.body],
  );
  assert.deepEqual(
    (await host.threads(beta)).map((x) => x.id),
    [b.body],
  );

  // A stale tab must not send work to another project.
  const { workspaceScope } = (await host.call(alpha, 'state')).body;
  const crossed = await host.call(beta, 'command', {
    key: randomUUID(),
    scope: workspaceScope,
    command: { kind: 'create', provider: 'demo', prompt: 'Wrong project' },
  });
  assert.equal(crossed.status, 409);

  const info = (await host.call(undefined, 'host-info')).body;
  assert.match(info.host, /^[0-9a-f-]{36}$/);
  assert.deepEqual([info.api, info.build, info.service], ['dev', 0, false]);
  const { projects, threads } = (await host.call(alpha, 'host-projects')).body;
  assert.deepEqual(
    projects.map((p: { open: boolean; current: boolean; working: number }) => [p.open, p.current, p.working]),
    [
      [true, true, 1],
      [true, false, 1],
      [false, false, 0],
    ],
  );
  assert.deepEqual(
    threads.map((x: { id: string; project: string; status: string }) => [x.id, x.project, x.status]),
    [[b.body, beta, 'running']],
  );
  assert.deepEqual(f.asked.at(-1), [f.ids[2]]);

  // Other projects can see which thread needs the owner.
  const listed = async () => (await host.call(alpha, 'host-projects')).body.threads[0];
  assert.equal((await listed()).waiting, undefined);
  const decision = f.runs.find((r) => r.cwd === f.entries[1].project.cwd)!.approve('Continue?');
  await until(async () => (await listed()).waiting === true);
  const { approval } = (await host.threads(beta)).find((x) => x.id === b.body)!;
  const answer = { kind: 'decide', id: b.body, approval: approval!.id, accept: true };
  assert.equal((await host.call(beta, 'command', { key: randomUUID(), command: answer })).status, 200);
  assert.equal(await decision, true);
  assert.equal((await listed()).waiting, undefined);

  // Finishing one project's turn leaves the other running.
  finish(f.runs.find((r) => r.cwd === f.entries[1].project.cwd)!);
  await until(async () => (await host.threads(beta))[0].status === 'idle');
  assert.equal((await host.threads(alpha))[0].status, 'running');
});

test('turns in every open project start at once, past the old turn limit', async (t) => {
  const f = fixture();
  const host = await f.start(1);
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [alpha, beta] = f.ids;
  await host.call(undefined, 'host-projects', { kind: 'open', id: beta });
  await host.send(alpha, 'First');
  await host.send(beta, 'Second');
  await until(() => f.runs.length === 2);
  assert.deepEqual(
    f.runs.map((r) => r.cwd).sort(),
    [f.entries[0].project.cwd, f.entries[1].project.cwd].sort(),
  );
});

test('closing a project asks first, stops only its work and needs an open project', async (t) => {
  const f = fixture();
  const host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [alpha, beta] = f.ids;
  const change = (body: unknown) => host.call(undefined, 'host-projects', body);
  await change({ kind: 'open', id: beta });
  await host.send(alpha, 'Keep going');
  await host.send(beta, 'Stop me');
  await until(() => f.runs.length === 2);
  assert.equal((await change({ kind: 'close', id: alpha, force: true })).status, 409);
  assert.equal((await change({ kind: 'close', id: beta })).status, 409);
  assert.equal(
    f.runs.some((r) => r.signal.aborted),
    false,
  );
  const both = await Promise.all([
    change({ kind: 'close', id: beta, force: true }),
    change({ kind: 'close', id: beta, force: true }),
  ]);
  assert.deepEqual(
    both.map((r) => r.status),
    [200, 200],
  );
  assert.deepEqual(f.runs.map((r) => [r.cwd === f.entries[1].project.cwd, r.signal.aborted]).sort(), [
    [false, false],
    [true, true],
  ]);
  assert.equal((await host.call(beta, 'state')).status, 404);
  // A tab left in the closed project can still find its way out.
  for (const list of [
    await host.call(beta, 'host-projects'),
    await host.call(undefined, 'host-projects?project=' + beta),
  ]) {
    assert.equal(list.status, 200);
    assert.ok(list.body.projects.every((p: { current: boolean; open: boolean }) => !(p.current && p.open)));
  }
  const page = await fetch(host.app.origin + '/?project=' + beta);
  assert.doesNotMatch(await page.text(), /Not found/);
  // Opening twice at once must not open its database twice.
  const opened = await Promise.all([change({ kind: 'open', id: beta }), change({ kind: 'open', id: beta })]);
  assert.deepEqual(
    opened.map((r) => r.status),
    [200, 200],
  );
  assert.equal((await host.threads(beta)).length, 1);
});

test('refusals are plain and the list needs an unlocked session', async (t) => {
  const f = fixture();
  const host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  assert.equal((await fetch(host.app.origin + '/api/host-projects')).status, 401);
  assert.equal((await fetch(host.app.origin + '/api/p/' + f.ids[0] + '/state')).status, 401);
  const unknown = await host.call(undefined, 'host-projects', { kind: 'open', id: 'f'.repeat(64) });
  assert.equal(unknown.status, 409);
  assert.match(JSON.stringify(unknown.body), /Saved folder unavailable/);
  for (const body of [{ kind: 'open', id: '../etc' }, { kind: 'clone', repo: 'https://evil.test/a/b' }, {}])
    assert.equal((await host.call(undefined, 'host-projects', body)).status, 400);
  await host.call(undefined, 'host-projects', { kind: 'open', id: f.ids[1] });
  // A phone is paired with the whole computer, so the owner can do that from any project.
  assert.equal((await host.call(f.ids[1], 'phones')).body.scope, 'computer');
  assert.equal((await host.call(f.ids[1], 'transcription', { kind: 'offer' })).status, 409);
  assert.equal((await host.call(f.ids[1], 'phone/join', {})).status, 404);
});

test('recovery identifies the same tab and project only after owner unlock, with a new key each restart', async (t) => {
  const f = fixture();
  let host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [alpha, beta] = f.ids;
  await host.call(undefined, 'host-projects', { kind: 'open', id: beta });
  const tab = randomUUID();
  const recover = async (project?: string, currentTab = tab) => {
    const { body } = await host.call(project, 'state');
    assert.equal(body.hostProjectId, project ?? alpha);
    assert.equal(body.secondaryProject, project === beta ? true : undefined);
    const recovery = await host.call(project, 'recovery', {
      scope: body.workspaceScope,
      tab: currentTab,
      keys: [],
    });
    assert.equal(recovery.status, 200);
    assert.ok(typeof recovery.body.continuity === 'string');
    return recovery.body;
  };
  const a = await recover(alpha);
  const b = await recover(beta);
  assert.ok(a.continuity === (await recover()).continuity);
  assert.ok(a.continuity !== b.continuity && a.key !== b.key);
  assert.ok(a.continuity !== (await recover(alpha, randomUUID())).continuity);
  await host.app.close();
  host = await f.start();
  const again = await recover(beta);
  assert.ok(b.continuity === again.continuity && b.key !== again.key);
  assert.ok(a.continuity === (await recover()).continuity);
  assert.equal(f.runs.length, 0);
});

test('a secondary storage fault blocks host updates while other projects keep running', async (t) => {
  const f = fixture();
  const host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [alpha, beta] = f.ids;
  const guard = host.app.storageFailureSignal;
  await host.call(undefined, 'host-projects', { kind: 'open', id: beta });
  await host.send(alpha, 'Keep this running');
  await until(() => f.runs.length === 1);
  const disk = new DatabaseSync(f.entries[1].project.db);
  try {
    disk.exec(`CREATE TRIGGER fail_dispatch AFTER INSERT ON events WHEN NEW.kind='dispatch'
      BEGIN SELECT RAISE(ABORT, 'synthetic dispatch failure'); END`);
    const first = await host.send(beta, 'Hold this queue');
    assert.equal(first.status, 200);
    await until(async () => (await host.call(beta, 'state')).body.service.writeFailed);
    assert.equal((await host.threads(beta))[0].status, 'queued');
    assert.equal((await host.send(beta, 'Refuse this')).status, 503);
    assert.equal((await host.call(beta, 'secrets', {})).status, 503);
    assert.equal((await host.call(alpha, 'state')).body.service.writeFailed, undefined);
    assert.ok(guard.aborted);
    host.app.setDraining(true);
    assert.equal(host.app.readyToRestart(), false);
    await assert.rejects(host.app.close('update'), /storage/);
    host.app.setDraining(false);
    assert.equal(f.runs[0].signal.aborted, false);
    finish(f.runs[0]);
    await until(async () => (await host.threads(alpha))[0].status === 'idle');
    assert.equal(f.runs.length, 1);
    disk.exec('DROP TRIGGER fail_dispatch');
  } finally {
    disk.close();
  }
  assert.equal(
    (await host.call(alpha, 'host-projects', { kind: 'close', id: beta, force: true })).status,
    200,
  );
  assert.equal(host.app.storageFailureSignal.aborted, false);
  assert.ok(guard.aborted);
  await host.call(alpha, 'host-projects', { kind: 'open', id: beta });
  await until(() => f.runs.length === 2);
  assert.equal(f.runs[1].prompt, 'Hold this queue');
  finish(f.runs[1]);
  await until(async () => (await host.threads(beta))[0].status === 'idle');
});

test('a failed secondary checkpoint cancels the update with both turns still live and durable', async (t) => {
  const f = fixture();
  const host = await f.start();
  let stopped = false;
  t.after(async () => {
    if (!stopped) await host.app.close();
    f.end();
  });
  const [alpha, beta] = f.ids;
  await host.call(undefined, 'host-projects', { kind: 'open', id: beta });
  await host.send(alpha, 'First project');
  await host.send(beta, 'Second project');
  await until(() => f.runs.length === 2);
  const first = new DatabaseSync(f.entries[0].project.db);
  const second = new DatabaseSync(f.entries[1].project.db);
  const durable = (db: DatabaseSync) =>
    JSON.parse(String(db.prepare('SELECT data FROM threads').get()!.data));
  try {
    const decision = f.runs.find((run) => run.cwd === f.entries[0].project.cwd)!.approve('May I continue?');
    const approval = await until(async () => (await host.threads(alpha))[0].approval);
    const before = [durable(first), durable(second)];
    second.exec(`CREATE TRIGGER fail_update BEFORE INSERT ON events WHEN NEW.kind='update'
      BEGIN SELECT RAISE(ABORT, 'synthetic checkpoint failure'); END`);
    host.app.setDraining(true);
    assert.ok(host.app.readyToRestart());
    await assert.rejects(
      host.app.close('update').then(() => {
        stopped = true;
      }),
      /checkpoint failure/,
    );
    host.app.setDraining(false);
    assert.deepEqual([durable(first), durable(second)], before);
    assert.equal(host.app.storageFailureSignal.aborted, false);
    assert.ok(f.runs.every((run) => !run.signal.aborted));
    const [live] = await host.threads(alpha);
    assert.equal(live.approval?.id, approval.id);
    const command = { kind: 'decide', id: live.id, approval: approval.id, accept: true };
    assert.equal((await host.call(alpha, 'command', { key: randomUUID(), command })).status, 200);
    assert.equal(await decision, true);
    for (const id of [alpha, beta]) assert.equal((await host.threads(id))[0].status, 'running');
    second.exec('DROP TRIGGER fail_update');
    host.app.setDraining(true);
    await host.app.close('update');
    stopped = true;
    assert.ok(f.runs.every((run) => run.signal.aborted));
    for (const db of [first, second]) {
      const saved = durable(db);
      assert.equal(saved.active, undefined);
      assert.equal(saved.queue.length, 1);
      assert.ok(saved.queue[0].continuation);
    }
  } finally {
    first.close();
    second.close();
  }
});

test('a failed update rollback halts only the project it cannot restore', async (t) => {
  const f = fixture();
  const host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [alpha, beta, gamma] = f.ids;
  for (const id of [beta, gamma]) await host.call(undefined, 'host-projects', { kind: 'open', id });
  for (const id of f.ids) await host.send(id, 'Run in this project');
  await until(() => f.runs.length === 3);
  const second = new DatabaseSync(f.entries[1].project.db);
  const third = new DatabaseSync(f.entries[2].project.db);
  try {
    second.exec(`CREATE TRIGGER fail_restore BEFORE INSERT ON events WHEN NEW.kind='update-cancelled'
      BEGIN SELECT RAISE(ABORT, 'synthetic restore failure'); END`);
    third.exec(`CREATE TRIGGER fail_update BEFORE INSERT ON events WHEN NEW.kind='update'
      BEGIN SELECT RAISE(ABORT, 'synthetic checkpoint failure'); END`);
    host.app.setDraining(true);
    await assert.rejects(host.app.close('update'), /checkpoint failure/);
    host.app.setDraining(false);
    assert.ok(host.app.storageFailureSignal.aborted);
    const failed = f.runs.filter((run) => run.signal.aborted);
    assert.deepEqual(
      failed.map((run) => run.cwd),
      [f.entries[1].project.cwd],
    );
    assert.equal((await host.send(beta, 'Cannot save')).status, 503);
    for (const id of [alpha, gamma]) assert.equal((await host.threads(id))[0].status, 'running');
  } finally {
    second.close();
    third.close();
  }
});

test('an update waits for a move to finish saving its files', async (t) => {
  const f = fixture();
  const host = await f.start();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(async () => {
    release();
    await host.app.close();
    f.end();
  });
  const { body: thread } = await host.send(f.ids[0], 'Take my files too');
  await until(() => f.runs.length === 1);
  const checkpoint = t.mock.method(host.app.library!, 'checkpoint', async () => {
    await gate;
    return undefined;
  });
  const move = host.call(undefined, 'move', { kind: 'hold', thread });
  await until(() => checkpoint.mock.callCount() === 1);
  host.app.setDraining(true);
  assert.equal(host.app.readyToRestart(), false);
  await assert.rejects(host.app.close('update'), /busy/);
  release();
  const reply = await move;
  assert.equal(reply.status, 200);
  await until(() => host.app.readyToRestart());
  host.app.setDraining(false);
  assert.equal(
    (await host.call(undefined, 'move', { kind: 'let-go', thread, lease: reply.body.lease })).status,
    200,
  );
});

test('an update waits for library writes and refuses new in-process writes while draining', async (t) => {
  const f = fixture();
  const host = await f.start();
  const library = host.app.library!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const body = JSON.stringify({ host: randomUUID(), name: 'Second', entries: [] });
  const offer = '/api/library/offer';
  async function* pending() {
    await gate;
    yield Buffer.from(body);
  }
  const started = library.respond(
    'POST',
    offer,
    { read: pending(), json: true },
    new AbortController().signal,
  );
  t.after(async () => {
    release();
    await started;
    await host.app.close();
    f.end();
  });
  host.app.setDraining(true);
  assert.equal(host.app.readyToRestart(), false);
  assert.equal((await library.side.request('POST', offer, body)).status, 503);
  assert.equal((await host.call(undefined, 'library/offer', JSON.parse(body))).status, 503);
  release();
  assert.equal((await started).status, 200);
  await until(() => host.app.readyToRestart());
  host.app.setDraining(false);
  assert.equal((await library.side.request('POST', offer, body)).status, 200);
});

for (const [fault, failed, alreadyFailed] of [
  ['an existing primary storage fault', 0, true],
  ['an existing secondary storage fault', 1, true],
  ['a failed primary checkpoint', 0, false],
  ['a failed secondary checkpoint', 1, false],
] as const) {
  test('a service stop preserves the healthy project despite ' + fault, async (t) => {
    const f = fixture();
    let host = await f.start();
    t.after(async () => {
      await host.app.close();
      f.end();
    });
    const [alpha, beta] = f.ids;
    await host.call(undefined, 'host-projects', { kind: 'open', id: beta });
    await host.send(alpha, 'First project');
    await host.send(beta, 'Second project');
    await until(() => f.runs.length === 2);
    const disk = new DatabaseSync(f.entries[failed].project.db);
    try {
      disk.exec(`CREATE TRIGGER fail_write BEFORE INSERT ON events
        BEGIN SELECT RAISE(ABORT, 'synthetic project failure'); END`);
      if (alreadyFailed) {
        assert.equal((await host.send(f.ids[failed], 'Do not accept this')).status, 503);
        assert.ok(host.app.storageFailureSignal.aborted);
      }
      await host.app.suspend();
      assert.ok(f.runs.every((run) => run.signal.aborted));
      disk.exec('DROP TRIGGER fail_write');
    } finally {
      disk.close();
    }
    host = await f.start();
    const healthy = failed === 0 ? 1 : 0;
    const interrupted = await host.threads(f.ids[failed]);
    assert.deepEqual(
      interrupted.map((thread) => thread.status),
      ['interrupted'],
    );
    assert.notEqual((await host.threads(f.ids[healthy]))[0].status, 'interrupted');
    await until(() => f.runs[2]);
    assert.equal(f.runs[2].cwd, f.entries[healthy].project.cwd);
    finish(f.runs[2]);
    await until(async () => (await host.threads(f.ids[healthy]))[0].status === 'idle');
    assert.equal(f.runs.length, 3);
    assert.equal((await host.threads(f.ids[healthy]))[0].messages.filter((m) => m.role === 'user').length, 1);
  });
}

test('running projects come back after a restart and suspended turns resume', async (t) => {
  const f = fixture();
  const first = await f.start();
  let host = first;
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const [alpha, beta, gamma] = f.ids;
  await first.call(undefined, 'host-projects', { kind: 'open', id: beta });
  await first.call(undefined, 'host-projects', { kind: 'open', id: gamma });
  await first.call(undefined, 'host-projects', { kind: 'close', id: gamma });
  await first.send(alpha, 'Long job in alpha');
  await first.send(beta, 'Long job in beta');
  await until(() => f.runs.length === 2);
  await first.app.suspend();
  assert.ok(f.runs.every((r) => r.signal.aborted));
  host = await f.start();
  assert.equal((await host.call(gamma, 'state')).status, 404);
  await until(() => f.runs.length === 4);
  assert.deepEqual(
    f.runs
      .slice(2)
      .map((r) => r.cwd)
      .sort(),
    f.entries
      .slice(0, 2)
      .map((e) => e.project.cwd)
      .sort(),
  );
  for (const run of f.runs.slice(2)) finish(run);
  for (const id of [alpha, beta]) await until(async () => (await host.threads(id))[0].status === 'idle');
});

test('the desktop leaves a copy of the other computers, without this one, that survives a restart', async (t) => {
  const f = fixture();
  let host = await f.start();
  t.after(async () => {
    await host.app.close();
    f.end();
  });
  const own = (await host.call(undefined, 'host-info')).body.host as string;
  const other = randomUUID();
  const report = {
    name: 'Server',
    computers: [
      {
        host: other,
        name: 'Studio PC',
        seen: 5,
        projects: [{ id: 'c'.repeat(64), name: 'app', repo: 'team/app' }],
      },
      { host: own, name: 'Itself', seen: 5, projects: [] },
    ],
  };
  assert.equal(
    (await host.call(undefined, 'elsewhere', { ...report, computers: [{ path: '/home' }] })).status,
    400,
  );
  assert.equal((await host.call(undefined, 'elsewhere', report)).status, 200);
  const listed = async () => (await host.call(undefined, 'host-projects')).body;
  assert.equal((await listed()).label, 'Server');
  assert.deepEqual((await listed()).elsewhere, [report.computers[0]]);
  await host.app.close();
  host = await f.start();
  assert.deepEqual((await listed()).elsewhere, [report.computers[0]]);
});

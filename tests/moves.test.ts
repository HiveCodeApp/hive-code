import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { openMoves, type MovesOptions } from '../apps/desktop/src/moves.ts';
import { librarySync } from '../apps/server/src/library-sync.ts';
import type { ChatMove } from '../packages/contracts/src/moves.ts';
import { git, pair, repository, until, type Computer } from './library-fixture.ts';

const pcId = 'local';
const serverId = 'a'.repeat(16);

/** The desktop's part, between a PC and a server that each have their own service. */
function setup(t: TestContext) {
  const two = pair();
  const { pc, server } = two;
  const on = (id: string) => (id === pcId ? pc : server);
  const down = new Set<string>();
  const lost = new Set<string>();
  const steps: string[] = [];
  const done: string[] = [];
  const hosts = new Map<string, string>();
  const ends: (() => Promise<void>)[] = [];
  const options: MovesOptions = {
    file: join(two.root, 'moves.json'),
    computers: () =>
      [pcId, serverId].map((id) => ({
        id,
        name: id === pcId ? 'This PC' : 'Studio',
        host: hosts.get(id),
        phase: down.has(id) ? 'offline' : 'connected',
        current: id === pcId,
        working: 0,
        waiting: 0,
      })),
    side: (id) => on(id).http,
    async step(id, request) {
      steps.push(request.kind);
      const reply = await on(id).call('move', request);
      // The request arrived and its answer didn't.
      if (lost.delete(request.kind)) return;
      return reply;
    },
    async project(id, project) {
      const { body } = await on(id).call('placement');
      const found = body.projects.find(
        (p: { id: string; repo?: string }) => p.id === project.id || (p.repo && p.repo === project.repo),
      );
      await on(id).call('host-projects', { kind: 'open', id: found.id });
      return found.id;
    },
    notify: () => {},
    done: ({ thread }) => done.push(thread),
    retryMs: 50,
  };
  let moves: ReturnType<typeof openMoves> | undefined;
  t.after(async () => {
    await moves?.close();
    for (const end of ends) await end();
    await two.end();
  });
  return {
    ...two,
    down,
    lost,
    steps,
    done,
    async begin() {
      hosts.set(pcId, await pc.host());
      hosts.set(serverId, await server.host());
      moves = openMoves(options);
      return moves;
    },
    sync() {
      const abort = new AbortController();
      const sync = librarySync({ local: pc.http, remote: server.http, intervalMs: 60, signal: abort.signal });
      const stop = async () => {
        abort.abort();
        await sync.done;
      };
      ends.push(stop);
      return stop;
    },
    async arrived(id: string) {
      const end = await until(
        () => done.includes(id) || moves!.list().find((m: ChatMove) => m.step === 'failed'),
      );
      assert.equal(end, true, typeof end === 'object' ? end.detail : '');
    },
  };
}
async function garden(computer: Computer, name = 'garden') {
  const path = repository(join(computer.base, 'projects', name), 'team/garden');
  return { path, id: await computer.open(path) };
}
const texts = async (on: Computer, id: string, project?: string) =>
  (await on.thread(id, project))!.messages.map((m) => m.text);
const worktrees = (on: Computer) => {
  const root = join(on.home.root, 'workspaces');
  return readdirSync(root).flatMap((scope) =>
    scope.includes('.') ? [] : readdirSync(join(root, scope)).map((name) => join(root, scope, name)),
  );
};

test('a chat moves in the middle of a turn, with its files, and goes on there', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start({ hold: true }), server.start({ hold: true })]);
  const [there, here] = [await garden(server), await garden(pc)];
  const id = await server.chat('Plant the roses', there.id);
  const run = await until(() => server.runs[0]);
  run.emit({ type: 'text', text: 'Digging the first row.' });
  // A commit, a change, a new file and a private one.
  writeFileSync(join(there.path, 'bed.txt'), 'dug\n');
  git(there.path, 'add', '.');
  git(there.path, 'commit', '-q', '-m', 'Dig');
  writeFileSync(join(there.path, 'kept.txt'), 'changed\n');
  writeFileSync(join(there.path, 'new.txt'), 'new\n');
  writeFileSync(join(there.path, '.env'), 'KEY=private\n');
  await server.command({ kind: 'send', id, prompt: 'Then water them', mode: 'queue' }, there.id);
  const stop = f.sync();
  const moves = await f.begin();
  assert.deepEqual(await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId }), { ok: true });
  // One move at a time, and nothing can be sent in the meantime.
  assert.equal((await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId })).ok, false);
  await f.arrived(id);
  assert.deepEqual(moves.list(), []);
  assert.ok(run.signal.aborted);

  const next = await until(() => pc.runs.at(-1));
  const moved = (await pc.thread(id, here.id))!;
  assert.equal(moved.status, 'running');
  assert.equal(moved.queue.length, 1);
  const all = moved.messages.map((m) => m.text);
  assert.ok(all.some((text) => text.includes('Digging the first row.')));
  const note = all.find((text) => text.startsWith('Moved from Studio to This PC.'))!;
  assert.match(note, /These files stayed on Studio: \.env \(private\)/);
  // Its own worktree, with the commit and the uncommitted work as they were.
  const { cwd } = next;
  assert.notEqual(cwd, here.path);
  assert.equal(readFileSync(join(cwd, 'bed.txt'), 'utf8'), 'dug\n');
  assert.equal(readFileSync(join(cwd, 'kept.txt'), 'utf8'), 'changed\n');
  assert.equal(git(cwd, 'log', '-1', '--format=%s'), 'Dig');
  assert.equal(git(cwd, 'status', '--porcelain'), 'M kept.txt\n?? new.txt');
  assert.ok(!existsSync(join(cwd, '.env')));
  assert.equal(readFileSync(join(here.path, 'kept.txt'), 'utf8'), 'first\n');

  // The old computer keeps a copy to read, and nothing that could run.
  await until(async () => !(await server.thread(id, there.id)));
  assert.equal((await server.copies()).find((c) => c.id === id)?.copy?.host, await pc.host());
  next.finish();
  const last = await until(() => pc.runs.length === 2 && pc.runs[1]);
  last.finish();
  await pc.idle(id, here.id);

  // And back again. The first worktree on the server isn't touched.
  writeFileSync(join(cwd, 'new.txt'), 'newer\n');
  f.done.length = 0;
  await moves.request({ kind: 'move', thread: id, from: pcId, to: serverId });
  await f.arrived(id);
  await server.command({ kind: 'send', id, prompt: 'Go on', mode: 'queue' }, there.id);
  const back = await until(() => server.runs.length === 2 && server.runs[1]);
  assert.equal(readFileSync(join(back.cwd, 'new.txt'), 'utf8'), 'newer\n');
  back.finish();
  await server.idle(id, there.id);
  await until(async () => !(await pc.thread(id, here.id)));

  // A third stay gets a fresh worktree, and the one from the first visit is kept.
  f.done.length = 0;
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  await f.arrived(id);
  assert.equal(worktrees(pc).length, 2);
  assert.equal(readFileSync(join(cwd, 'new.txt'), 'utf8'), 'newer\n');
  await stop();
});

test('lost answers are asked again, and a move that began to cross survives a restart of the app', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const id = await server.chat('Plant the roses');
  await server.idle(id);
  let moves = await f.begin();
  f.lost.add('release').add('take');
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  await f.arrived(id);
  assert.equal(f.steps.filter((s) => s === 'release').length, 2);
  assert.equal(f.steps.filter((s) => s === 'take').length, 2);

  // The PC loses the server right after it let go.
  f.done.length = 0;
  f.lost.add('release');
  f.steps.length = 0;
  const cut = setInterval(() => f.steps.includes('release') && f.down.add(pcId), 1);
  await moves.request({ kind: 'move', thread: id, from: pcId, to: serverId });
  const waiting = await until(() => moves.list().find((m) => m.step === 'waiting'));
  clearInterval(cut);
  assert.equal(waiting.detail, 'Continues when This PC is connected.');
  await moves.close();
  await server.restart();
  moves = await f.begin();
  assert.equal(moves.list()[0].thread, id);
  f.down.clear();
  await f.arrived(id);
  assert.equal((await server.thread(id))!.status, 'idle');
  assert.equal((await pc.command({ kind: 'send', id, prompt: 'No', mode: 'queue' })).status, 409);
});

test('a move that fails before it crosses leaves the chat working where it was', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start({ hold: true, patienceMs: 1500 })]);
  const there = await garden(server);
  await garden(pc);
  const id = await server.chat('Plant the roses', there.id);
  await until(() => server.runs.length);
  const moves = await f.begin();
  f.lost.add('prepare');
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  const failed = await until(() => moves.list().find((m) => m.step === 'failed'));
  assert.equal(failed.detail, 'This PC can’t be reached. The chat stayed where it was.');
  // The same turn goes on in the same place.
  const again = await until(() => server.runs.length === 2 && server.runs[1]);
  assert.equal(again.cwd, there.path);
  await until(async () => !(await pc.sidebar()).threads.some((x) => x.id === id && !x.copy));
  await moves.request({ kind: 'forget-move', thread: id });
  assert.deepEqual(moves.list(), []);

  // A desktop that disappears doesn't keep the chat still for long.
  const asked = await server.call('move', { kind: 'hold', thread: id });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  assert.equal(
    (await server.command({ kind: 'send', id, prompt: 'x', mode: 'queue' }, there.id)).status,
    409,
  );
  await until(() => server.runs.length === 3);
  const host = await pc.host();
  const late = await server.call('move', { kind: 'release', thread: id, to: host, epoch: 1 });
  assert.equal(late.status, 409);
});

test('a chat goes on from its copy, and the computer that comes back keeps what is newer', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start({ hold: true }), server.start({ hold: true, busyMs: 50 })]);
  const there = await garden(server);
  const here = await garden(pc);
  const id = await server.chat('Plant the roses', there.id);
  const quiet = await server.chat('Nothing new here', there.id);
  const runs = await until(() => server.runs.length === 2 && server.runs);
  const run = runs.find((r) => r.prompt.includes('roses'))!;
  run.emit({ type: 'text', text: 'First row.' });
  const stop = f.sync();
  const copies = async (thread: string, text: string) => {
    const reply = await pc.call(`library/copy/${await server.host()}/${thread}`);
    return reply.status === 200 && JSON.stringify(reply.body).includes(text);
  };
  await until(() => copies(id, 'First row.'));
  await until(() => copies(quiet, 'Nothing new here'));
  const moves = await f.begin();
  await stop();
  f.down.add(serverId);
  run.emit({ type: 'text', text: ' Second row.' });

  const asked = await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  assert.ok(!asked.ok && 'copy' in asked && asked.copy > 0);
  assert.equal((await pc.thread(id, here.id)) === undefined, true);
  for (const thread of [id, quiet]) {
    assert.deepEqual(
      await moves.request({ kind: 'move', thread, from: serverId, to: pcId, fromCopy: true }),
      { ok: true },
    );
    await f.arrived(thread);
  }
  await until(() => pc.runs.length === 2);
  const taken = await texts(pc, id, here.id);
  assert.ok(taken.includes('First row.'));
  assert.ok(taken.some((text) => /couldn’t be reached/.test(text)));

  // The server is back. It stops, and the second row stays there as a separate chat.
  f.sync();
  await until(() => run.signal.aborted);
  const own = async () => {
    const { body } = await server.call('state', undefined, there.id);
    return body.threads as { id: string; title: string; status: string; messages: { text: string }[] }[];
  };
  const kept = await until(async () => {
    const list = await own();
    return list.length === 1 && list[0].id !== id && list[0];
  });
  assert.equal(kept.title, 'Plant the roses (from here)');
  assert.equal(kept.status, 'stopped');
  assert.ok(kept.messages.some((m) => m.text.includes('Second row.')));
  assert.equal((await pc.thread(id, here.id))!.status, 'running');
  await wait(300);
  assert.equal(server.runs.length, 2);
});

test('a project kept on its computer, a chat that waits, and a second computer are refused in plain words', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const there = await garden(server);
  const id = await server.chat('Plant the roses', there.id);
  await server.idle(id, there.id);
  await server.call('library/share/' + there.id, { shared: false });
  const moves = await f.begin();
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  const failed = await until(() => moves.list().find((m) => m.step === 'failed'));
  assert.match(failed.detail!, /kept on this computer/);
  const unknown = await server.call('move', { kind: 'hold', thread: crypto.randomUUID() });
  assert.equal(unknown.status, 409);
  assert.equal((await server.call('move', { kind: 'nonsense' })).status, 400);
  const host = await server.host();
  const prepare = { kind: 'prepare', thread: id, from: host, project: 'scratch', fromName: 'a', toName: 'b' };
  assert.equal((await pc.call('move', prepare)).status, 409);
  mkdirSync(join(f.root, 'unused'), { recursive: true });
});

test('where a project can’t have worktrees, the files arrive on a branch of their own', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const [there, here] = [await garden(server), await garden(pc)];
  for (const { path } of [there, here]) {
    // A submodule, which Hive’s own worktrees don’t support.
    git(path, 'update-index', '--add', '--cacheinfo', '160000,' + git(path, 'rev-parse', 'HEAD') + ',vendor');
    git(path, 'commit', '-q', '-m', 'Add a submodule');
  }
  const id = await server.chat('Plant the roses', there.id);
  await server.idle(id, there.id);
  writeFileSync(join(there.path, 'kept.txt'), 'changed\n');
  const before = git(here.path, 'status', '--porcelain') + git(here.path, 'rev-parse', 'HEAD');
  f.sync();
  const moves = await f.begin();
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  await f.arrived(id);
  const note = (await texts(pc, id, here.id)).find((text) => text.startsWith('Moved from Studio'))!;
  const branch = /the files are on the branch (hive\/moved-[\w-]+)\./.exec(note)?.[1];
  assert.ok(branch, note);
  assert.equal(git(here.path, 'show', branch + ':kept.txt'), 'changed');
  assert.equal(git(here.path, 'status', '--porcelain') + git(here.path, 'rev-parse', 'HEAD'), before);
  assert.equal(readFileSync(join(here.path, 'kept.txt'), 'utf8'), 'first\n');
});

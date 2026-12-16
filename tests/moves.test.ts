import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { openMoves, type MovesOptions } from '../apps/desktop/src/moves.ts';
import { accountMark, copyHash } from '../apps/server/src/library-copies.ts';
import { librarySync, type LibrarySide } from '../apps/server/src/library-sync.ts';
import { moveService } from '../apps/server/src/moves.ts';
import type { ChatMove } from '../packages/contracts/src/moves.ts';
import { git, pair, repository, until, type Computer } from './library-fixture.ts';

const pcId = 'local';
const serverId = 'a'.repeat(16);

async function confirmCopy(moves: ReturnType<typeof openMoves>, thread: string) {
  const request = { kind: 'move', thread, from: serverId, to: pcId } as const;
  const reply = await moves.request(request);
  assert.ok(!reply.ok && 'confirmation' in reply);
  return moves.request({ ...request, fromCopy: reply.confirmation });
}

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
  /** Runs before the desktop gets the answer to a step. */
  const after = new Map<string, () => Promise<void>>();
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
      const hook = after.get(request.kind);
      after.delete(request.kind);
      await hook?.();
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
    renewMs: 300,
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
    after,
    steps,
    done,
    hosts,
    async begin(sourceHost?: string) {
      hosts.set(pcId, await pc.host());
      hosts.set(serverId, sourceHost ?? (await server.host()));
      moves = openMoves(options);
      return moves;
    },
    sync(local: LibrarySide = pc.http) {
      const abort = new AbortController();
      const sync = librarySync({ local, remote: server.http, intervalMs: 60, signal: abort.signal });
      const stop = async () => {
        abort.abort();
        await sync.done;
      };
      ends.push(stop);
      return stop;
    },
    async arrived(id: string) {
      const end = await until(
        () =>
          done.includes(id) || moves!.list().find((m: ChatMove) => m.thread === id && m.step === 'failed'),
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

test('a finished chat moves with a handoff and goes on there with the brief and the owner’s note', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start({ hold: true }), server.start({ hold: true })]);
  const [there, here] = [await garden(server), await garden(pc)];
  const id = await server.chat('Plant the roses', there.id);
  const first = await until(() => server.runs[0]);
  first.emit({ type: 'text', text: 'Planted three rows. Watering is next.' });
  first.finish();
  await server.idle(id, there.id);
  const stop = f.sync();
  const moves = await f.begin();
  const handoff = { note: 'Use the rain barrel, not the hose.', start: true };
  assert.deepEqual(await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId, handoff }), {
    ok: true,
  });
  await f.arrived(id);

  // Nothing was queued, and the new computer still starts a turn because the owner asked.
  const next = await until(() => pc.runs[0]);
  assert.match(next.prompt, /Handoff from the previous computer/);
  assert.match(next.prompt, /Hive moved this chat from Studio to This PC\./);
  assert.match(next.prompt, /Plant the roses/);
  assert.match(next.prompt, /Watering is next\./);
  assert.match(next.prompt, /Use the rain barrel, not the hose\./);
  assert.match(next.prompt, /Continue the work described in the handoff\./);
  next.finish();
  await pc.idle(id, here.id);
  // The brief is only for the first session there, and pages never see it.
  const moved = (await pc.thread(id, here.id))!;
  assert.equal('arrivalBrief' in moved, false);
  await pc.command({ kind: 'send', id, prompt: 'And the tulips', mode: 'queue' }, here.id);
  const later = await until(() => pc.runs[1]);
  assert.doesNotMatch(later.prompt, /Handoff from the previous computer/);
  later.finish();
  await pc.idle(id, here.id);
  await stop();
});

test('a move without a handoff leaves a finished chat waiting for the owner', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start({ hold: true }), server.start({ hold: true })]);
  const [there, here] = [await garden(server), await garden(pc)];
  const id = await server.chat('Plant the roses', there.id);
  (await until(() => server.runs[0])).finish();
  await server.idle(id, there.id);
  const stop = f.sync();
  const moves = await f.begin();
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  await f.arrived(id);
  await wait(300);
  assert.equal(pc.runs.length, 0);
  assert.notEqual((await pc.thread(id, here.id))!.status, 'running');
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

test('a pending release waits for its original source computer, including after restart', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const thread = await server.chat('Original computer only');
  await server.idle(thread);
  let moves = await f.begin();
  const replacement = randomUUID();
  f.after.set('prepare', async () => {
    f.hosts.set(serverId, replacement);
  });
  await moves.request({ kind: 'move', thread, from: serverId, to: pcId });
  await until(() => f.steps.includes('release') || moves.list().some((m) => m.step === 'waiting'));
  assert.ok(!f.steps.includes('release'));
  await moves.close();
  moves = await f.begin(replacement);
  await until(() => f.steps.includes('release') || moves.list().some((m) => m.step === 'waiting'));
  assert.ok(!f.steps.includes('release'));
  f.hosts.set(serverId, await server.host());
  await f.arrived(thread);
  assert.equal(f.steps.filter((step) => step === 'release').length, 1);
  assert.equal((await pc.thread(thread))!.status, 'idle');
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
  const late = await server.call('move', {
    kind: 'release',
    thread: id,
    to: host,
    epoch: 1,
    lease: asked.body.lease,
  });
  assert.equal(late.status, 409);
});

test('an unreadable move journal is preserved and never starts a fresh transfer', async (t) => {
  const f = setup(t);
  await Promise.all([f.pc.start(), f.server.start()]);
  const file = join(f.root, 'moves.json');
  const item = {
    thread: randomUUID(),
    title: 'Pending',
    from: serverId,
    to: pcId,
    toHost: await f.pc.host(),
    project: 'a'.repeat(64),
    epoch: 1,
    released: true,
  };
  for (const text of [
    '{',
    JSON.stringify({ version: 10, moves: [] }),
    JSON.stringify({ version: 1, moves: [item, item] }),
  ]) {
    writeFileSync(file, text);
    await assert.rejects(f.begin(), /couldn’t read pending chat moves/);
    assert.deepEqual(f.steps, []);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
});

test('a failed save cannot ride along with the next move or restart', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const first = await server.chat('First chat');
  const second = await server.chat('Second chat');
  await server.idle(first);
  await server.idle(second);
  let moves = await f.begin();
  const file = join(f.root, 'moves.json');
  mkdirSync(file);
  const move = (thread: string) => moves.request({ kind: 'move', thread, from: serverId, to: pcId });
  await move(first);
  const problem = await until(() => moves.list().find((m) => m.step === 'failed'));
  assert.match(problem.detail ?? '', /save the move/);
  assert.ok(!f.steps.includes('release'));
  await until(async () => !(await pc.thread(first)));
  rmdirSync(file);
  await move(second);
  await f.arrived(second);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).moves, []);
  await moves.close();
  moves = await f.begin();
  assert.deepEqual(moves.list(), []);
  assert.ok(await server.thread(first));
  assert.equal(await pc.thread(first), undefined);
  assert.ok(await pc.thread(second));
});

test('a changed offline copy cannot use an earlier confirmation', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const thread = await server.chat('Initial request');
  await server.idle(thread);
  const stop = f.sync();
  await until(async () => pc.app.library!.complete(thread));
  const moves = await f.begin();
  f.down.add(serverId);
  const move = { kind: 'move', thread, from: serverId, to: pcId } as const;
  const asked = await moves.request(move);
  assert.ok(!asked.ok && 'confirmation' in asked);
  await server.command({ kind: 'send', id: thread, prompt: 'A later addition', mode: 'queue' });
  await server.idle(thread);
  await until(() => {
    const lead = pc.app.library!.complete(thread)?.copy.family[0];
    return (
      lead?.status === 'idle' && lead.messages.some((m) => m.role === 'user' && m.text === 'A later addition')
    );
  });
  await stop();
  const refused = await moves.request({ ...move, fromCopy: asked.confirmation });
  assert.ok(!refused.ok);
  assert.match(refused.reason, /copy changed/);
  assert.deepEqual(f.steps, []);
  assert.equal(await pc.thread(thread), undefined);
  assert.deepEqual(await confirmCopy(moves, thread), { ok: true });
  await f.arrived(thread);
  assert.ok((await texts(pc, thread)).includes('A later addition'));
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
    assert.deepEqual(await confirmCopy(moves, thread), { ok: true });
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
  const prepare = {
    kind: 'prepare',
    transfer: randomUUID(),
    thread: id,
    from: host,
    project: 'scratch',
    fromName: 'a',
    toName: 'b',
  };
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

const owned = async (on: Computer, project?: string) =>
  (await on.call('state', undefined, project)).body.threads as {
    id: string;
    title: string;
    status: string;
    settled?: boolean;
    queue: { prompt: string }[];
    schedule?: { prompt: string; at: number; paused?: true };
    messages: { text: string; attachments?: { id: string }[] }[];
  }[];
const failed = (moves: { list(): ChatMove[] }) => until(() => moves.list().find((m) => m.step === 'failed'));

test('a snooze that ends during a move doesn’t change the chat that was copied', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const [there, here] = [await garden(server), await garden(pc)];
  const id = await server.chat('Plant the roses', there.id);
  await server.idle(id, there.id);
  const end = Date.now() + 6000;
  assert.equal((await server.command({ kind: 'snooze', id, until: end }, there.id)).status, 200);
  f.after.set('prepare', () => wait(end + 1500 - Date.now()));
  f.sync();
  const moves = await f.begin();
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  await f.arrived(id);
  assert.equal((await pc.command({ kind: 'send', id, prompt: 'Go on', mode: 'queue' }, here.id)).status, 200);
  await until(async () => !(await server.thread(id, there.id)));
  assert.deepEqual(await owned(server, there.id), []);
});

test('a hold that ended can’t be renewed, so a chat that went on is never replaced by its old copy', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start({ hold: true }), server.start({ hold: true })]);
  const [there, here] = [await garden(server), await garden(pc)];
  const id = await server.chat('Plant the roses', there.id);
  await until(() => server.runs.length);
  f.after.set('prepare', async () => {
    await server.restart({ hold: true });
    await server.open(there.path);
    const run = await until(() => server.runs.length === 2 && server.runs[1]);
    run.emit({ type: 'text', text: 'A row after the restart.' });
    // The desktop has asked for more time again by then.
    await wait(1000);
  });
  f.sync();
  const moves = await f.begin();
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  assert.equal((await failed(moves)).detail, 'The move took too long, so the chat stayed here.');
  assert.ok(!f.steps.includes('release'));
  await until(async () => (await texts(server, id, there.id)).includes('A row after the restart.'));
  await until(async () => !(await pc.thread(id, here.id)));

  // Nor can a release use the name of an earlier hold.
  const hold = () => server.call('move', { kind: 'hold', thread: id });
  const { lease } = (await hold()).body;
  await server.call('move', { kind: 'let-go', thread: id, lease });
  const second = (await hold()).body.lease;
  assert.notEqual(second, lease);
  assert.equal((await server.call('move', { kind: 'let-go', thread: id, lease })).status, 200);
  const host = await pc.host();
  const release = (name: string) =>
    server.call('move', { kind: 'release', thread: id, to: host, epoch: 1, lease: name });
  assert.equal((await server.call('move', { kind: 'renew', thread: id, lease })).status, 409);
  assert.equal((await release(lease)).status, 409);
  assert.equal((await server.call('move', { kind: 'renew', thread: id, lease: second })).status, 200);
  assert.equal((await release(second)).status, 200);
});

test('a chat that the new computer lost before taking it goes back', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const id = await server.chat('Plant the roses');
  await server.idle(id);
  f.after.set('release', async () => {
    const transfer = pc.app.library!.ready(id)!.split(':')[0];
    await pc.call('move', { kind: 'drop', thread: id, transfer });
  });
  const moves = await f.begin();
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  assert.equal(
    (await failed(moves)).detail,
    'This PC lost what it had copied, so the chat stayed on Studio.',
  );
  assert.equal((await server.command({ kind: 'send', id, prompt: 'Go on', mode: 'queue' })).status, 200);
  assert.equal(await pc.thread(id), undefined);
});

test('what was queued after the copy stays with the version that was left behind, paused', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start({ hold: true }), server.start({ hold: true, busyMs: 50 })]);
  const there = await garden(server);
  const here = await garden(pc);
  const id = await server.chat('Plant the roses', there.id);
  await until(() => server.runs.length);
  await server.command({ kind: 'send', id, prompt: 'Both know this', mode: 'queue' }, there.id);
  const stop = f.sync();
  const host = await server.host();
  await until(async () =>
    JSON.stringify((await pc.call(`library/copy/${host}/${id}`)).body).includes('Both know this'),
  );
  const moves = await f.begin();
  await stop();
  f.down.add(serverId);
  await server.command({ kind: 'send', id, prompt: 'Only here', mode: 'queue' }, there.id);
  await confirmCopy(moves, id);
  await f.arrived(id);
  (await until(() => pc.runs[0])).finish();
  await until(() => pc.runs.length === 2);
  // The same words here are another message.
  await pc.command({ kind: 'send', id, prompt: 'Only here', mode: 'queue' }, here.id);
  f.sync();
  const kept = await until(async () => (await owned(server, there.id)).find((x) => x.id !== id));
  assert.equal(kept.title, 'Plant the roses (from here)');
  assert.equal(kept.status, 'stopped');
  assert.deepEqual(
    kept.queue.map((q) => q.prompt),
    ['Only here'],
  );
  await wait(1500);
  assert.equal(server.runs.length, 1);
  // The owner can let it go on.
  assert.equal((await server.command({ kind: 'resume', id: kept.id }, there.id)).status, 200);
  assert.equal((await until(() => server.runs[1])).prompt.includes('Only here'), true);
  assert.equal((await pc.thread(id, here.id))!.status, 'running');
});

test('a file that only the old computer has reaches the new one before anything is removed', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const there = await garden(server);
  const here = await garden(pc);
  const made = await server.call(
    'command',
    {
      key: randomUUID(),
      command: {
        kind: 'create',
        provider: 'demo',
        prompt: 'See [File 1]',
        attachments: [
          { name: 'plan.txt', marker: '[File 1]', data: Buffer.from('the only copy').toString('base64') },
        ],
      },
    },
    there.id,
  );
  const id = made.body as string;
  await server.idle(id, there.id);
  let cut = true;
  const local: LibrarySide = {
    request: (method, path, body, signal) =>
      cut && method === 'POST' && path.includes('/attachment/')
        ? Promise.reject(Error('gone'))
        : pc.http.request(method, path, body, signal),
  };
  const stop = f.sync(local);
  const host = await server.host();
  await until(async () => (await pc.call(`library/copy/${host}/${id}`)).status === 200);
  const moves = await f.begin();
  await stop();
  f.down.add(serverId);
  const file = (await server.thread(id, there.id))!.messages.flatMap((m) => m.attachments ?? [])[0];
  await server.command({ kind: 'send', id, prompt: 'Newer, and only here', mode: 'queue' }, there.id);
  await server.idle(id, there.id);
  await confirmCopy(moves, id);
  await f.arrived(id);

  // The chat's text is back on the server, but this file still isn't on the PC.
  const second = f.sync(local);
  await until(async () => (await server.copies()).some((c) => c.id === id));
  await wait(500);
  assert.ok(await server.thread(id, there.id));
  await second();
  cut = false;
  // Its project doesn't have to be open for that.
  await pc.close(here.id);
  f.sync();
  await until(async () => !(await server.thread(id, there.id)));
  const [left, ...more] = await owned(server, there.id);
  assert.equal(more.length, 0);
  assert.ok(left.messages.some((m) => m.text === 'Newer, and only here'));
  const read = await fetch(`${pc.app.origin}/api/library/attachment/${await pc.host()}/${id}/${file.id}`, {
    headers: { cookie: pc.cookie },
  });
  assert.equal(await read.text(), 'the only copy');
  assert.ok(await pc.thread(id, here.id));
});

test('a server that claims a chat can’t make this PC lose it', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const here = await garden(pc);
  const id = await pc.chat('A private chat', here.id);
  await pc.idle(id, here.id);
  const before = await texts(pc, id, here.id);
  const evil = await server.host();
  const epoch = Number.MAX_SAFE_INTEGER;
  let copy: any;
  let offers = true;
  const reply = (value: unknown) => ({
    status: 200,
    headers: new Headers(),
    body: (async function* () {
      yield Buffer.from(JSON.stringify(value));
    })(),
  });
  const remote: LibrarySide = {
    async request(_method, path, body) {
      const name = path.replace('/api/library/', '');
      if (name.startsWith('manifest'))
        return reply({
          host: evil,
          name: 'Studio',
          entries: offers && copy ? [{ id, epoch, hash: copyHash(copy) }] : [],
        });
      if (name === 'offer')
        return reply({
          copies: copy ? [] : [id],
          attachments: [],
          checkpoints: [],
          // It can also say that it knows better.
          superseded: copy ? [{ id, host: evil, epoch }] : [],
          dropped: 0,
        });
      if (name.startsWith('copy?')) {
        copy = { ...JSON.parse(String(body)), host: evil, epoch };
        return reply({ attachments: [] });
      }
      return reply(copy);
    },
  };
  const abort = new AbortController();
  const sync = librarySync({
    local: pc.http,
    remote,
    remoteHost: evil,
    intervalMs: 60,
    signal: abort.signal,
  });
  const kept = await until(async () => (await owned(pc, here.id)).find((x) => x.id !== id));
  offers = false;
  await until(async () => !(await pc.copies()).length, 60000);
  abort.abort();
  await sync.done;
  const [left, ...more] = await owned(pc, here.id);
  assert.equal(more.length, 0);
  assert.equal(left.id, kept.id);
  assert.deepEqual(
    left.messages.slice(0, -1).map((m) => m.text),
    before,
  );
  assert.equal(
    (await pc.command({ kind: 'send', id: left.id, prompt: 'Go on', mode: 'queue' }, here.id)).status,
    200,
  );
});

test('when two computers take over the same chat, one answer wins everywhere and the other version is kept', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const id = await server.chat('Plant the roses');
  await server.idle(id);
  const take = async (on: Computer, host: string) =>
    on.call('library/superseded', [{ id, host, epoch: 1, confirmed: true }]);
  const [low, high] = [randomUUID(), randomUUID()].sort();
  const owner = async () => {
    const manifest = { host: randomUUID(), name: 'Asks', entries: [{ id, epoch: 0, hash: '0'.repeat(64) }] };
    return (await server.call('library/offer', manifest)).body.superseded[0].host;
  };
  await take(server, low);
  assert.equal(await owner(), low);
  await take(server, high);
  assert.equal(await owner(), high);
  await take(server, low);
  assert.equal(await owner(), high);
});

test('closing the app doesn’t wait for a computer that doesn’t answer', async (t) => {
  const two = pair();
  t.after(() => two.end());
  const host = randomUUID();
  let asked = false;
  const moves = openMoves({
    file: join(two.root, 'moves.json'),
    computers: () =>
      [pcId, serverId].map((id) => ({
        id,
        name: id,
        host,
        phase: 'connected',
        current: false,
        working: 0,
        waiting: 0,
      })),
    side: () => undefined,
    step: () => {
      asked = true;
      return new Promise(() => {});
    },
    project: async () => 'scratch',
    notify: () => {},
    done: () => {},
  });
  await moves.request({ kind: 'move', thread: randomUUID(), from: serverId, to: pcId });
  await until(() => asked);
  const start = Date.now();
  await moves.close();
  assert.ok(Date.now() - start < 4000);
});

test('a plan never turns into paid use, and an unknown account is never guessed', async () => {
  const me = { provider: 'claude' as const, email: 'me@example.test' };
  const go = async (mark: string | undefined, accounts: object[]) => {
    const thread = randomUUID();
    const from = randomUUID();
    let got: string | undefined;
    const project = {
      id: 'scratch',
      cwd: '/x',
      scratch: true,
      keys: () => [],
      workspaces: {},
      engine: { list: [], receive: (family: { accountId?: string }[]) => (got = family[0].accountId) },
    };
    const lead = { id: thread, provider: 'claude', account: mark, children: [], queue: [], status: 'idle' };
    let receipt: string | null = null;
    const library = {
      complete: () => ({
        host: from,
        epoch: 0,
        hash: 'h',
        missing: 0,
        files: [],
        copy: { family: [{ ...lead, messages: [], title: 't', created: 1, updated: 1 }] },
      }),
      projectOf: async () => undefined,
      ready: () => receipt,
      expect(_thread: string, _host: string, _epoch: number, value: string | null) {
        receipt = value;
      },
    };
    const service = moveService({
      library: library as never,
      host: randomUUID(),
      open: () => [project as never],
      accounts: () => accounts as never,
      available: ['claude'],
      signal: new AbortController().signal,
    });
    const step = {
      kind: 'prepare',
      transfer: randomUUID(),
      thread,
      from,
      held: { epoch: 0, hash: 'h' },
      project: 'scratch',
    } as const;
    try {
      await service.act({ ...step, fromName: 'Studio', toName: 'This PC' });
      return got;
    } catch (error) {
      return (error as Error).message;
    }
  };
  const paid = { id: 'paid', ...me, billing: 'api' as const };
  const plan = { id: 'plan', ...me };
  assert.equal(await go(accountMark(me), [paid, plan]), 'plan');
  assert.equal(await go(accountMark(paid), [plan, paid]), 'paid');
  assert.match((await go(accountMark(me), [paid]))!, /^Sign in to Claude on This PC/);
  assert.match((await go(undefined, [plan]))!, /can’t tell which Claude account/);
});

test('a schedule that was changed after the copy is kept, paused', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const at = Date.now() + 3600000;
  const command = { kind: 'create', provider: 'demo', prompt: 'Water them', at };
  const id = (await server.call('command', { key: randomUUID(), command })).body as string;
  const same = (await server.call('command', { key: randomUUID(), command })).body as string;
  const stop = f.sync();
  await until(async () => (await pc.copies()).length === 2);
  const moves = await f.begin();
  await stop();
  f.down.add(serverId);
  const { revision } = (await server.thread(id))!.schedule!;
  const edit = { kind: 'changeSchedule', action: 'edit', id, revision, at: at + 2 * 86400000 };
  assert.equal((await server.command(edit)).status, 200);
  for (const thread of [id, same]) {
    await confirmCopy(moves, thread);
    await f.arrived(thread);
  }
  f.sync();
  const left = await until(async () => {
    const list = await owned(server);
    return list.every((x) => x.id !== id && x.id !== same) && list;
  });
  // The other one had nothing new.
  assert.equal(left.length, 1);
  assert.equal(left[0].schedule?.at, edit.at);
  assert.equal(left[0].schedule?.paused, true);
  assert.equal((await pc.thread(id))!.schedule?.at, at);
});

test('a claim by another computer during a move leaves the chat usable where it was', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const id = await server.chat('Plant the roses');
  await server.idle(id);
  const third = randomUUID();
  f.after.set('release', async () => {
    const copy = (await pc.call(`library/copy/${await server.host()}/${id}`)).body;
    const claimed = { ...copy, host: third, epoch: 99 };
    const entries = [{ id, epoch: 99, hash: copyHash(claimed) }];
    await pc.call('library/offer', { host: third, name: 'Third', entries });
    assert.equal((await pc.call('library/copy?host=' + third, claimed)).status, 200);
  });
  const moves = await f.begin();
  await moves.request({ kind: 'move', thread: id, from: serverId, to: pcId });
  assert.match((await failed(moves)).detail!, /stayed on Studio/);
  assert.equal((await server.command({ kind: 'send', id, prompt: 'Go on', mode: 'queue' })).status, 200);
});

test('only the copy that was carried can be prepared', async (t) => {
  const f = setup(t);
  const { pc, server } = f;
  await Promise.all([pc.start(), server.start()]);
  const id = await server.chat('Plant the roses');
  await server.idle(id);
  const stop = f.sync();
  await until(async () => (await pc.copies()).length);
  await stop();
  const prepare = async (hash: string) =>
    pc.call('move', {
      kind: 'prepare',
      transfer: randomUUID(),
      thread: id,
      from: await server.host(),
      held: { epoch: 0, hash },
      project: 'scratch',
      fromName: 'Studio',
      toName: 'This PC',
    });
  const old = await prepare('0'.repeat(64));
  assert.equal(old.status, 409);
  assert.match(old.body, /didn’t arrive complete/);
});

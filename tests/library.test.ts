import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { Projects } from '../apps/desktop/src/projects.ts';
import { takeCheckpoint } from '../apps/server/src/library-git.ts';
import { openLibrary } from '../apps/server/src/library.ts';
import { librarySync, type LibrarySide } from '../apps/server/src/library-sync.ts';
import type { Thread } from '../packages/contracts/src/index.ts';
import type { LibraryManifest, LibraryWants, ThreadCopy } from '../packages/contracts/src/library.ts';
import { Store } from '../packages/core/src/store.ts';
import { ask, git, pair, repository, until, type Computer } from './library-fixture.ts';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function setup(t: TestContext) {
  const two = pair();
  const stops: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const stop of stops) await stop();
    await two.end();
  });
  return {
    ...two,
    /** The PC in this process and the server over HTTP, as in the desktop app. */
    sync(local: LibrarySide = two.pc.app.library!.side, remote: LibrarySide = two.server.http) {
      const abort = new AbortController();
      let changes = 0;
      const sync = librarySync({
        local,
        remote,
        intervalMs: 60,
        signal: abort.signal,
        onChange: () => changes++,
      });
      const stop = async () => {
        abort.abort();
        await sync.done;
      };
      stops.push(stop);
      return {
        stop,
        sync,
        get changes() {
          return changes;
        },
      };
    },
  };
}
const held = async (on: Computer, host: string, thread: string) =>
  (await ask(on.http, 'GET', `copy/${host}/${thread}`)).json as ThreadCopy;
const manifest = async (on: Computer) => (await ask(on.http, 'GET', 'manifest')).json as LibraryManifest;
const row = (extra: Partial<Thread> = {}): Thread => ({
  id: randomUUID(),
  provider: 'codex',
  title: 'Saved chat',
  created: 10,
  updated: 20,
  children: [],
  queue: [],
  status: 'idle',
  messages: [{ id: randomUUID(), at: 10, role: 'user', text: 'Hello' }],
  ...extra,
});

test('chats travel both ways, from open and closed projects, and only the sidebar shows them', async (t) => {
  const { pc, server, sync } = setup(t);
  const path = repository(join(server.base, 'projects/garden'), 'team/garden');
  await Promise.all([pc.start(), server.start()]);
  const garden = await server.open(path);
  const closed = await server.chat('Plant the roses', garden);
  await server.idle(closed, garden);
  await server.close(garden);
  const open = await server.chat('Water the roses');
  const mine = await pc.chat('Read the mail');
  const job = sync();
  await until(async () => (await pc.copies()).length === 2 && (await server.copies()).length === 1);

  const list = await pc.copies();
  const row = list.find((item) => item.id === closed)!;
  const host = await server.host();
  assert.deepEqual(
    { ...row, created: 0, activityAt: 0, copy: { ...row.copy, seen: 0, computer: '' } },
    {
      id: closed,
      title: 'Plant the roses',
      provider: 'demo',
      status: 'idle',
      project: garden,
      created: 0,
      activityAt: 0,
      copy: { host, computer: '', seen: 0, projectName: 'garden', repo: 'team/garden' },
    },
  );
  assert.ok(row.copy!.computer && Date.now() - row.copy!.seen < 60000);
  assert.ok(!(await pc.sidebar()).projects.some((p) => p.id === garden), 'no project is added');
  assert.equal((await server.sidebar()).projects.find((p) => p.id === garden)!.open, false);
  assert.equal(await pc.thread(open), undefined, 'a copy never becomes a chat here');
  // The desktop builds its own list from the same copies.
  const desktop = new Projects(pc.home);
  assert.deepEqual(
    new Set(desktop.threads(pc.home.scratch, pc.app.copiedThreads()).threads.map((item) => item.id)),
    new Set([closed, open]),
  );
  desktop.close();

  const copy = await held(pc, host, closed);
  assert.equal(copy.epoch, 0);
  assert.deepEqual(
    copy.family[0].messages.map((m) => [m.role, m.text]),
    (await ask(server.http, 'GET', `copy/${host}/${closed}`)).json.family[0].messages.map((m: any) => [
      m.role,
      m.text,
    ]),
  );
  assert.ok(await held(server, await pc.host(), mine));

  // A later message replaces the copy.
  await server.command({ kind: 'send', id: open, prompt: 'And the tulips', mode: 'queue' });
  await until(async () =>
    (await held(pc, host, open)).family[0].messages.some((m) => m.text === 'And the tulips'),
  );
  assert.ok(job.changes > 2);
  assert.equal(job.sync.problem, undefined);
});

test('an idle host reads nothing again and answers with the same list', async (t) => {
  const { server } = setup(t);
  await server.start();
  const id = await server.chat('Hello');
  await server.idle(id);
  const first = await ask(server.http, 'GET', 'manifest');
  const tag = first.headers.get('etag')!;
  const changed = () => statSync(join(server.home.root, 'library.sqlite-wal')).mtimeMs;
  const before = changed();
  const again = await ask(server.http, 'GET', 'manifest?not=' + tag);
  assert.equal(again.status, 304);
  assert.equal(again.bytes.length, 0);
  assert.equal(changed(), before);
  await server.restart();
  assert.deepEqual((await manifest(server)).entries, first.json.entries);
});

test('a copy leaves out accounts, sessions, decisions and private text', async (t) => {
  const { pc, server, sync } = setup(t);
  const path = repository(join(server.base, 'projects/garden'));
  const project = server.home.project(path);
  const key = ['sk', 'a1'.repeat(12)].join('-');
  const account = randomUUID();
  const child = randomUUID();
  const lead = row({
    title: 'Use ' + key,
    accountId: account,
    reviewAccountId: account,
    session: 'session-1',
    status: 'approval',
    approval: { id: randomUUID(), text: 'Run rm?' },
    secretRequest: { id: randomUUID(), action: { kind: 'command', command: 'deploy' }, keys: [] },
    active: { id: randomUUID(), prompt: 'Go on with ' + key, kind: 'chat', at: 12, startedAt: 12 },
    lastFailed: { id: randomUUID(), prompt: 'Hidden failure', kind: 'chat', at: 11 },
    delegatedBrief: 'Brief with ' + key,
    scratchHistory: { accountId: account, provider: 'codex', count: 1 },
    personal: { skip: true },
    reason: `Can’t read ${project.cwd}/notes`,
    reviewers: [{ provider: 'codex', accountId: account, focus: 'Check password=hunter2hunter2' }],
    children: [child, randomUUID()],
    messages: [
      { id: randomUUID(), at: 10, role: 'user', text: 'My key is ' + key, commandId: 'c' },
      { id: randomUUID(), at: 11, role: 'assistant', text: 'Thanks' },
    ],
    queue: [
      {
        id: randomUUID(),
        prompt: 'Then use ' + key,
        kind: 'chat',
        at: 13,
        teamReports: 'Reports with ' + key,
        quotaRetry: { accountId: account, provider: 'codex' },
      },
    ],
  });
  const store = new Store(project.db);
  store.write([lead, row({ id: child, parent: lead.id, title: 'Helper', accountId: account })], 'create');
  store.close();
  await Promise.all([pc.start(), server.start()]);
  // Saved projects are listed newest first. Opening and closing it keeps the rows as they were saved.
  const id = project.db.slice(-71, -7);
  const db = new DatabaseSync(join(server.home.root, 'projects.sqlite'));
  db.prepare('INSERT INTO projects VALUES(?, ?, NULL)').run(id + '.sqlite', project.cwd);
  db.close();
  sync();
  await until(async () => (await pc.copies()).length === 1);
  const host = await server.host();
  const text = JSON.stringify(await held(pc, host, lead.id));
  for (const hidden of [
    key,
    account,
    'session-1',
    'Run rm',
    'deploy',
    'Hidden',
    'hunter2',
    project.cwd,
    '"commandId"',
  ])
    assert.ok(!text.includes(hidden), hidden);
  const copy = JSON.parse(text) as ThreadCopy;
  assert.deepEqual(
    copy.family.map((item) => [item.id, item.status, item.children]),
    [
      [lead.id, 'interrupted', [child]],
      [child, 'idle', []],
    ],
  );
  assert.equal(copy.family[0].messages[1].provider, 'codex');
  // What a takeover needs to go on with, redacted like the rest.
  assert.equal(copy.family[0].turn?.prompt, 'Go on with [redacted]');
  assert.equal(copy.family[0].delegatedBrief, 'Brief with [redacted]');
  assert.deepEqual(
    copy.family[0].queue.map((work) => [work.prompt, work.teamReports]),
    [['Then use [redacted]', 'Reports with [redacted]']],
  );
  assert.equal((await pc.copies())[0].title, 'Use [redacted]');
  const stored = readdirSync(pc.home.root)
    .filter((name) => name.startsWith('library.sqlite'))
    .map((name) => readFileSync(join(pc.home.root, name)).toString('latin1'))
    .join('');
  assert.ok(stored.includes(lead.id) && !stored.includes(key) && !stored.includes(account));
  if (process.platform !== 'win32')
    assert.equal(statSync(join(pc.home.root, 'library.sqlite')).mode & 0o077, 0);
});

test('a turn in progress is copied rarely and its end at once', async (t) => {
  const { pc, server, sync } = setup(t);
  await Promise.all([pc.start(), server.start({ hold: true })]);
  const id = await server.chat('Long work');
  const host = await server.host();
  sync();
  const first = await until(async () => {
    const copy = await held(pc, host, id).catch(() => undefined);
    return copy?.family?.[0].messages.some((m) => /still working/.test(m.text)) && copy;
  });
  assert.equal(first.family[0].status, 'stopped');
  assert.match(first.family[0].reason!, /still working/);
  const [run] = server.runs;
  const { hash } = (await manifest(server)).entries[0];
  for (let i = 0; i < 5; i++) {
    run.emit({ type: 'text', text: 'More text. ' });
    await wait(300);
  }
  assert.match((await server.thread(id))!.messages.at(-1)!.text, /More text/);
  assert.equal((await manifest(server)).entries[0].hash, hash);
  run.finish();
  const start = Date.now();
  const last = await until(async () => {
    const copy = await held(pc, host, id);
    return copy.family[0].status === 'idle' && copy;
  });
  assert.ok(Date.now() - start < 5000);
  assert.match(last.family[0].messages.at(-1)!.text, /More text/);
  assert.ok(!JSON.stringify(last).includes('still working'));
});

test('attachments follow their chat and are only shown as pictures', async (t) => {
  const { pc, server, sync } = setup(t);
  await Promise.all([pc.start(), server.start()]);
  const { body: id } = await server.command({
    kind: 'create',
    provider: 'demo',
    prompt: 'Look at [Image 1] and [File 1]',
    attachments: [
      { marker: '[Image 1]', name: 'dot.png', data: png.toString('base64') },
      { marker: '[File 1]', name: 'page.html', data: Buffer.from('<script>1</script>').toString('base64') },
    ],
  });
  await server.idle(id);
  const host = await server.host();
  const requests: string[] = [];
  const remote: LibrarySide = {
    async request(method, path, body, signal) {
      if (method === 'GET' && path.includes('/attachment/')) {
        requests.push(path);
        if (requests.length === 2) {
          // On reconnect the receiver wants both a newer copy and its missing file.
          await server.command({ kind: 'rename', id, title: 'Updated during transfer' });
          throw Error('reset');
        }
      }
      return server.http.request(method, path, body, signal);
    },
  };
  const job = sync(undefined, remote);
  const files = await until(async () => {
    const copy = await held(pc, host, id).catch(() => undefined);
    return copy?.family?.[0].messages[0]?.attachments;
  });
  const read = (file: string) => ask(pc.http, 'GET', `attachment/${host}/${id}/${file}`);
  const [image, page] = await until(async () => {
    const replies = await Promise.all(files.map((file) => read(file.id)));
    return replies.every((reply) => reply.status === 200) && replies;
  });
  await until(() => !job.sync.problem);
  assert.equal((await held(pc, host, id)).family[0].title, 'Updated during transfer');
  assert.equal(requests.length, 3);
  assert.equal(requests[2], requests[1]);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(image.bytes, png);
  assert.equal(page.headers.get('content-type'), 'application/octet-stream');
  assert.equal(page.headers.get('content-disposition'), 'attachment');
  assert.equal((await read(randomUUID())).status, 404);
  // The same file can't be reached through another chat.
  assert.equal((await ask(pc.http, 'GET', `attachment/${host}/${randomUUID()}/${files[0].id}`)).status, 404);
});

test('copies stay while the other computer is away and continue when it is back', async (t) => {
  const { pc, server, sync } = setup(t);
  await Promise.all([pc.start(), server.start()]);
  const id = await server.chat('First');
  await server.idle(id);
  const job = sync();
  await until(async () => (await pc.copies()).length === 1);
  const host = await server.host();
  await server.stop();
  await until(() => job.sync.problem);
  const { seen } = (await pc.copies())[0].copy!;
  assert.equal((await held(pc, host, id)).family[0].title, 'First');
  await pc.restart();
  assert.equal((await pc.copies())[0].copy!.seen, seen);
  await job.stop();

  await server.start();
  const later = await server.chat('Second');
  const next = sync();
  await until(async () => (await pc.copies()).length === 2);
  assert.ok((await pc.copies()).every((item) => item.copy!.seen > seen));
  assert.ok(await held(pc, host, later));
  next.sync.poke();
  await next.stop();
});

test('a project kept on its computer takes its copies and files back', async (t) => {
  const { pc, server, sync } = setup(t);
  const path = repository(join(server.base, 'projects/garden'));
  await Promise.all([pc.start(), server.start()]);
  const garden = await server.open(path);
  const id = await server.chat('Plant the roses', garden);
  const other = await server.chat('Elsewhere');
  const host = await server.host();
  sync();
  const bare = join(pc.home.root, 'library', host, garden + '.git');
  await until(() => existsSync(bare) && git(bare, 'for-each-ref', '--format=%(refname)'));
  await until(async () => (await pc.copies()).length === 2);

  // Settings names the project the way every tab request does.
  assert.deepEqual((await server.call('library/share', undefined, garden)).body, { shared: true });
  assert.deepEqual((await server.call('library/share', { shared: false }, garden)).body, { shared: false });
  assert.equal((await server.sidebar()).projects.find((p) => p.id === garden)!.shared, false);
  assert.ok(!('shared' in (await server.sidebar()).projects.find((p) => p.id === 'scratch')!));
  assert.equal((await ask(server.http, 'GET', `copy/${host}/${id}`)).status, 404);
  assert.equal((await ask(server.http, 'GET', `checkpoint/${host}/${id}`)).status, 404);
  await until(async () => (await pc.copies()).length === 1);
  assert.equal((await pc.copies())[0].id, other);
  assert.equal((await ask(pc.http, 'GET', `copy/${host}/${id}`)).status, 404);
  await until(() => !existsSync(bare));

  // The choice survives a restart and can be undone.
  await server.restart();
  assert.ok(!(await manifest(server)).entries.some((entry) => entry.id === id));
  await server.call('library/share', { shared: true }, garden);
  await until(async () => (await pc.copies()).length === 2);
  assert.equal((await server.call('library/share/' + 'a'.repeat(64), { shared: false })).status, 404);
  assert.equal((await server.call('library/share/' + garden, { shared: 'no' })).status, 400);
});

test('files arrive in the same repository here, or in a private one', async (t) => {
  const { pc, server, sync, root } = setup(t);
  const there = repository(join(server.base, 'projects/garden'), 'team/garden');
  const here = join(pc.base, 'projects/garden-copy');
  git(root, 'clone', '-q', there, here);
  git(here, 'remote', 'set-url', 'origin', 'git@github.com:Team/Garden.git');
  const alone = repository(join(server.base, 'projects/alone'));
  writeFileSync(join(there, 'draft.txt'), 'not committed\n');
  writeFileSync(join(there, '.env'), 'NAME=value\n');
  writeFileSync(join(alone, 'draft.txt'), 'also here\n');
  await Promise.all([pc.start(), server.start()]);
  const matching = await pc.open(here);
  const garden = await server.open(there);
  const lonely = await server.open(alone);
  const before = { head: git(here, 'rev-parse', 'HEAD'), status: git(here, 'status', '--porcelain') };
  const index = readFileSync(join(there, '.git/index'));
  const first = await server.chat('Plant', garden);
  const second = await server.chat('Alone', lonely);
  sync();
  const host = await server.host();
  const ref = (id: string) => `refs/hive/copies/${host}/${id}`;
  const has = (cwd: string, id: string) =>
    existsSync(cwd) && git(cwd, 'for-each-ref', '--format=%(objectname)', ref(id));
  const bare = join(pc.home.root, 'library', host, lonely + '.git');
  await until(() => has(here, first));
  await until(() => has(bare, second));
  assert.equal(git(here, 'show', ref(first) + ':draft.txt'), 'not committed');
  assert.ok(!git(here, 'ls-tree', '-r', '--name-only', ref(first)).split('\n').includes('.env'));
  assert.equal(git(bare, 'show', ref(second) + ':draft.txt'), 'also here');
  assert.deepEqual(
    { head: git(here, 'rev-parse', 'HEAD'), status: git(here, 'status', '--porcelain') },
    before,
  );
  assert.deepEqual(readFileSync(join(there, '.git/index')), index);
  assert.equal(existsSync(join(pc.home.root, 'library', host, garden + '.git')), false);
  await until(() => !readdirSync(join(pc.home.root, 'library/tmp')).length);

  // Another turn brings only what is new.
  writeFileSync(join(there, 'draft.txt'), 'second draft\n');
  await server.command({ kind: 'send', id: first, prompt: 'Go on', mode: 'queue' }, garden);
  await until(() => git(here, 'show', ref(first) + ':draft.txt') === 'second draft');
  assert.equal((await manifest(pc)).entries.length, 0);
  assert.equal((await pc.sidebar()).projects.find((p) => p.id === matching)!.open, true);
});

test('a released chat can’t run here again, also after a restart', async (t) => {
  const { pc, server, sync } = setup(t);
  await Promise.all([pc.start({ hold: true }), server.start()]);
  const id = await pc.chat('Moves away');
  const stays = await pc.chat('Stays');
  await until(() => pc.runs.length === 2);
  const library = pc.app.library!;
  const host = await server.host();
  assert.equal(library.epochOf(id), 0);
  await pc.command({ kind: 'send', id, prompt: 'Later', mode: 'queue' });
  assert.throws(() => library.release(id, host, 0));
  library.release(id, host, 1);
  library.release(id, host, 1);
  assert.throws(() => library.release(id, randomUUID(), 1));
  assert.throws(() => library.claim(id, 1));
  assert.equal(library.epochOf(id), 1);
  await until(() => pc.runs[0].signal.aborted);
  assert.equal(pc.runs[1].signal.aborted, false);
  for (const command of [
    { kind: 'send', id, prompt: 'Again', mode: 'queue' },
    { kind: 'retry', id },
    { kind: 'resume', id },
  ]) {
    const reply = await pc.command(command);
    assert.equal(reply.status, 409);
    assert.match(reply.body, /another computer/);
  }
  assert.equal((await pc.command({ kind: 'settle', id, settled: true })).status, 200);
  assert.deepEqual(
    (await manifest(pc)).entries.map((entry) => entry.id),
    [stays],
  );

  // A message that was already waiting in the database stays there.
  await pc.stop();
  const store = new Store(pc.home.project().db);
  const saved = store.read().find((item) => item.id === id)!;
  store.write(
    [{ ...saved, status: 'queued', queue: [{ id: randomUUID(), prompt: 'Never', kind: 'chat', at: 1 }] }],
    'send',
  );
  store.close();
  await pc.restart({ hold: true });
  const other = await pc.chat('Runs');
  await until(() => pc.runs.length === 3);
  await wait(700);
  assert.equal(pc.runs.length, 3);
  assert.equal((await pc.thread(id))!.status, 'queued');
  assert.equal((await pc.thread(other))!.status, 'running');

  // It comes back only with a higher epoch.
  pc.app.library!.claim(id, 2);
  pc.app.library!.claim(id, 2);
  await until(() => pc.runs.length === 4);
  assert.equal((await manifest(pc)).entries.find((entry) => entry.id === id)!.epoch, 2);
  sync();
  await until(async () => (await server.copies()).some((item) => item.id === id));
});

test('a host that comes back after a takeover stops its own chat', async (t) => {
  const { pc, server, sync } = setup(t);
  await Promise.all([pc.start({ hold: true }), server.start()]);
  const id = await pc.chat('Was here');
  await until(() => pc.runs.length);
  const job = sync();
  await until(async () => (await server.copies()).length === 1);
  await job.stop();
  // The server can't run a chat it only has a copy of, until the owner takes it over.
  const library = server.app.library!;
  assert.equal(library.released(id), true);
  const move = (body: object) =>
    fetch(server.app.origin + '/api/move', {
      method: 'POST',
      headers: {
        cookie: server.cookie,
        'content-type': 'application/json',
        origin: server.app.origin,
      },
      body: JSON.stringify({ thread: id, ...body }),
    }).then((r) => r.status);
  const names = { project: 'scratch', fromName: 'PC', toName: 'Server' };
  const transfer = randomUUID(),
    confirmedHash = library.complete(id)!.hash;
  const prepare = { kind: 'prepare', from: await pc.host(), transfer, confirmedHash, ...names };
  assert.equal(await move({ ...prepare, confirmedHash: '0'.repeat(64) }), 409);
  assert.equal(await move(prepare), 200);
  assert.equal(await move(prepare), 200);
  const stale = randomUUID();
  assert.equal(await move({ kind: 'drop', transfer: stale }), 200);
  assert.equal(await move({ kind: 'take', epoch: 1, project: names.project, transfer: stale }), 409);
  assert.equal(await move({ kind: 'take', epoch: 1, project: names.project }), 409);
  assert.equal((await server.command({ kind: 'send', id, prompt: 'Go', mode: 'queue' })).status, 409);
  assert.equal(await move({ kind: 'take', epoch: 1, project: names.project, transfer }), 200);
  assert.equal((await server.copies()).length, 0, 'this host owns it now');
  assert.equal(
    (await server.command({ kind: 'send', id, prompt: 'Go on there', mode: 'queue' })).status,
    200,
  );

  sync();
  await until(() => pc.runs[0].signal.aborted);
  assert.equal(pc.app.library!.epochOf(id), 1);
  await until(async () => (await pc.copies()).some((item) => item.id === id));
  // The copy has everything, so this computer lets go of its own version.
  await until(async () => !(await pc.thread(id)));
  assert.equal((await pc.sidebar()).threads.filter((item) => item.id === id).length, 1);
  await until(async () => (await server.thread(id))!.messages.some((m) => m.text === 'Go on there'));
});

test('requests from another host are checked, whatever it claims', async (t) => {
  const { pc, server } = setup(t);
  await Promise.all([pc.start(), server.start()]);
  const mine = await pc.chat('My own chat');
  await pc.idle(mine);
  const theirs = await server.chat('Their chat');
  await server.idle(theirs);
  const me = await pc.host();
  const host = await server.host();
  const post = (path: string, body: unknown) => ask(pc.http, 'POST', path, JSON.stringify(body));
  const entry = (id: string, extra = {}) => ({ id, epoch: 0, hash: 'a'.repeat(64), ...extra });
  const offer = (entries: unknown[], extra = {}) =>
    post('offer', { host, name: 'Server', entries, ...extra });

  const anonymous = await fetch(pc.app.origin + '/api/library/manifest');
  assert.equal(anonymous.status, 401);
  const scoped = await fetch(pc.app.origin + '/api/p/scratch/library/manifest', {
    headers: { cookie: pc.cookie },
  });
  assert.equal(scoped.status, 404);
  const foreign = await fetch(pc.app.origin + '/api/library/offer', {
    method: 'POST',
    headers: { cookie: pc.cookie, 'content-type': 'application/json', origin: 'http://127.0.0.1:1' },
    body: '{}',
  });
  assert.equal(foreign.status, 403);

  assert.equal((await offer([], { host: me })).status, 409);
  for (const bad of [
    [{ ...entry(theirs), extra: 1 }],
    [entry('../../etc')],
    [entry(theirs.toUpperCase())],
    [entry(theirs, { epoch: -1 })],
    [entry(theirs, { hash: 'x' })],
    [entry(theirs, { checkpoint: '--upload-pack=x' })],
    [entry(theirs), entry(theirs)],
  ])
    assert.equal((await offer(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await offer([], { name: 'a\nb' })).status, 400);
  assert.equal((await ask(pc.http, 'POST', 'offer', 'x'.repeat(8 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await ask(pc.http, 'POST', 'offer', '{')).status, 400);

  const copy = (await ask(server.http, 'GET', `copy/${host}/${theirs}`)).json as ThreadCopy;
  assert.equal((await post('copy?host=' + host, copy)).status, 409, 'not offered yet');
  // Claiming this host's chat with a high epoch changes nothing.
  const wants = (await offer([entry(theirs), entry(mine, { epoch: 9 })])).json as LibraryWants;
  assert.deepEqual(wants.copies, [theirs]);
  const steal = { ...copy, epoch: 9, family: [{ ...copy.family[0], id: mine }] };
  assert.equal((await post('copy?host=' + host, steal)).status, 409);
  const within = { ...copy.family[0], id: mine, parent: theirs };
  assert.equal((await post('copy?host=' + host, { ...copy, family: [...copy.family, within] })).status, 409);
  assert.equal((await pc.thread(mine))!.title, 'My own chat');
  assert.equal(pc.app.library!.epochOf(mine), 0);

  assert.equal((await post('copy?host=' + me, copy)).status, 409);
  assert.equal((await post('copy', copy)).status, 400);
  for (const bad of [
    { ...copy, version: 2 },
    { ...copy, family: [] },
    { ...copy, family: [{ ...copy.family[0], parent: mine }] },
    { ...copy, family: [{ ...copy.family[0], children: [randomUUID()] }] },
    { ...copy, family: [{ ...copy.family[0], status: 'running' }] },
    { ...copy, project: { id: '../x', name: 'x' } },
    { ...copy, project: { ...copy.project, repo: '--x/../y' } },
  ])
    assert.equal((await post('copy?host=' + host, bad)).status, 400);
  // Unknown fields don't get in with an otherwise good copy.
  const extra = { ...copy, family: [{ ...copy.family[0], session: 'x', approval: { id: 'x', text: 'x' } }] };
  assert.equal((await post('copy?host=' + host, extra)).status, 200);
  assert.ok(!('session' in (await held(pc, host, theirs)).family[0]));
  assert.ok(!('approval' in (await held(pc, host, theirs)).family[0]));

  assert.equal(
    (await ask(pc.http, 'POST', `checkpoint/${host}/${theirs}`, Buffer.from('not a bundle'))).status,
    422,
  );
  assert.equal((await ask(pc.http, 'POST', `checkpoint/${host}/${theirs}`, '{}')).status, 415);
  assert.equal((await ask(pc.http, 'POST', `checkpoint/${host}/${mine}`, Buffer.from('x'))).status, 404);
  assert.equal((await ask(pc.http, 'POST', `attachment/${host}/${theirs}/${randomUUID()}`, png)).status, 404);
  for (const path of ['copy/x/y', `copy/${host}/../../state`, 'nothing', `checkpoint/${host}/${theirs}/x`])
    assert.equal((await ask(pc.http, 'GET', path)).status, 404, path);
  assert.equal((await post('superseded', [{ id: mine, host: me, epoch: 5 }])).status, 200);
  assert.equal(pc.app.library!.epochOf(mine), 0);
  assert.equal((await post('manifest', {})).status, 405);

  // Another host can't take a copy over with the same epoch, only with a higher one.
  const third = randomUUID();
  const claim = async (epoch: number) =>
    (await post('offer', { host: third, name: 'Third', entries: [entry(theirs, { epoch })] }))
      .json as LibraryWants;
  assert.deepEqual((await claim(0)).copies, []);
  assert.deepEqual((await claim(1)).copies, [theirs]);
  assert.equal((await offer([])).json.dropped, 1);
  assert.equal((await ask(pc.http, 'GET', `copy/${host}/${theirs}`)).status, 404);
});

test('the sync refuses another host and the same home, and never overlaps itself', async (t) => {
  const { pc, server } = setup(t);
  await Promise.all([pc.start(), server.start()]);
  await server.chat('Hello');
  const abort = new AbortController();
  const local = pc.app.library!.side;
  const wrong = librarySync({
    local,
    remote: server.http,
    remoteHost: randomUUID(),
    intervalMs: 20,
    signal: abort.signal,
  });
  const same = librarySync({ local, remote: pc.http, intervalMs: 20, signal: abort.signal });
  await until(() => wrong.problem && same.problem);
  assert.match(wrong.problem!, /Another Hive/);
  assert.match(same.problem!, /same Hive home/);
  assert.equal((await pc.copies()).length, 0);
  abort.abort();
  await Promise.all([wrong.done, same.done]);

  // A request that hangs holds the round, and stopping ends it at once.
  const stop = new AbortController();
  let offers = 0,
    most = 0;
  const slow: LibrarySide = {
    async request(method, path, body, signal) {
      if (!path.endsWith('/offer')) return server.http.request(method, path, body, signal);
      most = Math.max(most, ++offers);
      await new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason)));
      throw Error('unreachable');
    },
  };
  const job = librarySync({ local, remote: slow, intervalMs: 10, signal: stop.signal });
  await until(() => offers);
  job.poke();
  await wait(150);
  assert.equal(most, 1);
  stop.abort();
  await job.done;
});

test('an unreadable library stops Hive instead of forgetting what moved', async (t) => {
  const { pc } = setup(t);
  const { root } = pc.home;
  const open = () => openLibrary({ root, host: randomUUID(), open: () => [] });
  const library = open()!;
  const id = randomUUID();
  library.release(id, randomUUID(), 3);
  await library.close();
  const again = open()!;
  assert.equal(again.released(id), true);
  assert.equal(again.epochOf(id), 3);
  await again.close();
  const db = new DatabaseSync(join(root, 'library.sqlite'));
  db.exec('PRAGMA user_version=99');
  db.close();
  assert.throws(open, /library\.sqlite/);
  for (const name of readdirSync(root).filter((item) => item.startsWith('library.sqlite')))
    rmSync(join(root, name));
  writeFileSync(join(root, 'library.sqlite'), 'damaged '.repeat(1000), { mode: 0o600 });
  assert.throws(open, /library\.sqlite/);
  rmSync(join(root, 'library.sqlite'));
});

test('an isolated folder is the one that is recorded', async (t) => {
  const { pc, root } = setup(t);
  const project = repository(join(pc.base, 'projects/garden'));
  const tree = join(root, 'tree');
  git(project, 'worktree', 'add', '-q', '--detach', tree, 'HEAD');
  writeFileSync(join(tree, 'only-here.txt'), 'x\n');
  const now = Date.now();
  const thread = row({ isolated: true, provider: 'demo', updated: now });
  const list = [thread];
  const library = openLibrary({
    root: pc.home.root,
    host: randomUUID(),
    settleMs: 20,
    open: () => [
      {
        id: 'a'.repeat(64),
        cwd: project,
        db: join(root, 'none.sqlite'),
        engine: { list, revision: 1, attachment: () => undefined },
        folder: (id) => (id === thread.id ? tree : null),
      },
    ],
  })!;
  const commit = (await library.checkpoint(thread.id))!;
  assert.ok(git(project, 'ls-tree', '-r', '--name-only', commit).includes('only-here.txt'));
  assert.equal(git(project, 'rev-parse', 'refs/hive/checkpoints/' + thread.id), commit);
  assert.equal(existsSync(join(project, 'only-here.txt')), false);
  assert.equal(await library.checkpoint(randomUUID()), undefined);
  await library.close();
  const gone = new AbortController();
  gone.abort();
  await assert.rejects(takeCheckpoint(project, thread.id, join(root, 'tmp'), gone.signal));
});

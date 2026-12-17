import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { background } from '../apps/desktop/src/background.ts';
import { openHome } from '../apps/server/src/runtime.ts';
import { secretService } from '../apps/server/src/secrets.ts';
import { serve } from '../apps/server/src/server.ts';
import type { Command, Provider, Thread } from '../packages/contracts/src/index.ts';
import type { SavedSecrets } from '../packages/contracts/src/secrets.ts';
import { createBackup, restoreBackup } from '../packages/core/src/backup.ts';
import { demo, type Adapter, type AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

// A scripted provider stands in for a CLI and speaks MCP to the real endpoint.
// Every value is synthetic. No account, model or outside service is involved.
const value = 'synthetic-value-7f3a9c';
const posix = process.platform !== 'win32';
const key = (name = 'DEMO_KEY') => ({ name, label: 'Demo key', reason: 'Check the fixture' });

async function until<T>(read: () => T | undefined | false): Promise<T> {
  const deadline = Date.now() + (posix ? 5000 : 30000);
  while (Date.now() < deadline) {
    const result = read();
    if (result) return result;
    await sleep(10);
  }
  assert.fail('Timed out');
}

type Access = { url: string; token: string };
let nextId = 1;
function post({ url, token }: Access, method: string, params?: unknown, extra: RequestInit = {}) {
  return fetch(url, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
    ...extra,
  });
}
async function call(access: Access, name: string, args: unknown, signal?: AbortSignal) {
  const response = await post(access, 'tools/call', { name, arguments: args }, { signal });
  const body = await response.text();
  const data = /^data: (.*)$/m.exec(body)?.[1] ?? body;
  const { result } = JSON.parse(data) as { result: { content: [{ text: string }]; isError?: true } };
  return { text: result.content[0].text, isError: !!result.isError };
}
const run = (access: Access, command: string, secrets = [key()], signal?: AbortSignal) =>
  call(access, 'run_with_secrets', { command, secrets }, signal);

function fixture(t: TestContext, script: Adapter, provider: Provider = 'codex') {
  const root = mkdtempSync(join(tmpdir(), 'hive-keys-'));
  const cwd = join(root, 'project');
  const home = join(root, 'home');
  mkdirSync(cwd);
  mkdirSync(home, { mode: 0o700 });
  const db = join(root, 'test.db');
  const open = () => {
    const service = secretService({ root: home, project: cwd, engine: () => engine, keepAliveMs: 20 });
    const engine: Engine = new Engine({
      db,
      cwd,
      available: ['codex', 'demo'],
      run: script,
      keys: service.open,
      permission: () => 'auto',
      blocked: () => null,
    });
    return { engine, service };
  };
  let host = open();
  t.after(async () => {
    await host.engine.close();
    await host.service.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const command = (c: Command) => host.engine.command(randomUUID(), c);
  const thread = (id: string) => host.engine.list.find((item) => item.id === id)!;
  return {
    root,
    cwd,
    home,
    db,
    command,
    thread,
    get engine() {
      return host.engine;
    },
    start(prompt = 'work') {
      const id = command({ kind: 'create', provider, prompt });
      host.engine.tick();
      return id;
    },
    asked: (id: string) => until(() => thread(id).secretRequest),
    act(body: unknown) {
      return host.service.request('POST', body);
    },
    saved: () => host.service.request('GET', undefined).body as SavedSecrets,
    answer(id: string, values: Record<string, string>, save: string[] = []) {
      const request = thread(id).secretRequest!.id;
      return host.service.request('POST', { kind: 'answer', thread: id, request, values, save });
    },
    idle: (id: string) => until(() => host.engine.liveCount === 0 && thread(id)),
    async restart(update = false) {
      if (update) {
        host.engine.setDraining(true);
        await host.engine.closeForUpdate();
      } else await host.engine.close();
      await host.service.close();
      host = open();
    },
    // Everything Hive wrote, apart from the project the command ran in.
    stored() {
      const files = [root, home, join(home, 'secrets')].flatMap((folder) =>
        existsSync(folder)
          ? readdirSync(folder, { withFileTypes: true })
              .filter((file) => file.isFile())
              .map((file) => readFileSync(join(folder, file.name)))
          : [],
      );
      return Buffer.concat(files);
    },
  };
}
function absent(where: Buffer | string, text = value) {
  const bytes = Buffer.from(where);
  for (const form of [text, Buffer.from(text).toString('base64').slice(0, -3)])
    assert.equal(bytes.includes(form), false);
}

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

test('a key reaches the command and never the agent, the thread or the database', async (t) => {
  const replies: string[] = [];
  const h = fixture(t, async ({ keys, emit }) => {
    const result = await run(
      keys!,
      posix ? 'printf %s "$DEMO_KEY" > got; echo "$DEMO_KEY"' : 'echo $env:DEMO_KEY',
    );
    replies.push(result.text);
    emit({ type: 'text', text: result.text });
  });
  const id = h.start();
  const request = await h.asked(id);
  assert.equal(h.thread(id).status, 'approval');
  assert.equal(h.thread(id).approval, undefined);
  assert.deepEqual(request.keys, [{ ...key(), saved: false }]);
  assert.equal(request.action.kind, 'command');
  const result = h.answer(id, { DEMO_KEY: value }, ['DEMO_KEY']);
  assert.equal(result.status, 200);
  absent(JSON.stringify(result));
  const done = await h.idle(id);
  assert.equal(done.status, 'idle');
  assert.equal(done.secretRequest, undefined);
  if (posix) assert.equal(readFileSync(join(h.cwd, 'got'), 'utf8'), value);
  assert.match(replies[0], /^Exit code 0\.\nstdout:\n\[removed\]/);
  assert.ok(done.messages.some((m) => m.text === 'Allowed once with DEMO_KEY.'));
  absent(JSON.stringify([replies, h.engine.snapshotThreads()]));
  // Raw bytes, including the write-ahead log and the encrypted store.
  absent(h.stored());
  assert.ok(h.stored().includes('DEMO_KEY'));
});

test('a saved key still asks, can be reused without typing and can be forgotten', async (t) => {
  const texts: string[] = [];
  const h = fixture(t, async ({ keys }) => {
    texts.push((await run(keys!, posix ? 'echo "${#DEMO_KEY}"' : 'echo $env:DEMO_KEY.Length')).text);
  });
  const first = h.start();
  await h.asked(first);
  assert.equal(h.answer(first, { DEMO_KEY: value }, ['DEMO_KEY']).status, 200);
  await h.idle(first);
  assert.deepEqual(
    h.saved().saved.map((item) => item.name),
    ['DEMO_KEY'],
  );
  assert.equal(h.saved().protection, 'file');

  const second = h.start();
  assert.equal((await h.asked(second)).keys[0].saved, true);
  assert.equal(h.answer(second, {}).status, 200);
  await h.idle(second);
  for (const text of texts) assert.ok(text.includes(`stdout:\n${value.length}`), text);

  // Forgetting while another request waits also corrects what that request shows.
  const third = h.start();
  await h.asked(third);
  assert.equal(h.act({ kind: 'forget', name: 'DEMO_KEY' }).status, 200);
  assert.equal(h.thread(third).secretRequest!.keys[0].saved, false);
  assert.deepEqual(h.saved().saved, []);
  assert.deepEqual(h.answer(third, {}), { status: 409, body: 'Enter every key.' });
  assert.equal(
    h.act({ kind: 'decline', thread: third, request: h.thread(third).secretRequest!.id }).status,
    200,
  );
  await h.idle(third);
  assert.match(texts[2], /declined/);
});

test('declining or stopping runs nothing and leaves nothing to answer', async (t) => {
  const texts: string[] = [];
  const h = fixture(t, async ({ keys }) => {
    texts.push((await run(keys!, 'echo ran > ran').catch(() => ({ text: 'closed' }))).text);
  });
  const declined = h.start();
  const request = await h.asked(declined);
  h.act({ kind: 'decline', thread: declined, request: request.id });
  await h.idle(declined);
  assert.match(texts[0], /^The user declined\. Nothing ran\./);
  assert.ok(h.thread(declined).messages.some((m) => m.text === 'Key request declined.'));

  const stopped = h.start();
  await h.asked(stopped);
  const late = { kind: 'answer', thread: stopped, request: h.thread(stopped).secretRequest!.id, save: [] };
  h.command({ kind: 'stop', id: stopped });
  assert.equal(h.thread(stopped).secretRequest, undefined);
  assert.equal(h.thread(stopped).status, 'stopped');
  const reply = h.act({ ...late, values: { DEMO_KEY: value } });
  assert.equal(reply.status, 409);
  absent(JSON.stringify(reply));
  await h.idle(stopped);
  assert.match(texts[1], /withdrawn/);
  assert.equal(existsSync(join(h.cwd, 'ran')), false);
  absent(h.stored());
});

test('stopping a turn ends the command it started', { skip: !posix }, async (t) => {
  const h = fixture(t, async ({ keys }) => {
    await run(keys!, 'echo $$ > pid; sleep 60');
  });
  const id = h.start();
  await h.asked(id);
  h.answer(id, { DEMO_KEY: value });
  const pid = await until(
    () => existsSync(join(h.cwd, 'pid')) && readFileSync(join(h.cwd, 'pid'), 'utf8').trim(),
  );
  assert.equal(h.thread(id).status, 'running');
  h.command({ kind: 'stop', id });
  await h.idle(id);
  assert.throws(() => process.kill(-Number(pid), 0));
});

test('a CLI that gives up withdraws its request', async (t) => {
  const give = new AbortController();
  let after: Access | undefined;
  const h = fixture(t, async ({ keys, signal }) => {
    after = keys;
    await run(keys!, 'echo hi', [key()], give.signal).catch(() => undefined);
    await until(() => signal.aborted);
  });
  const id = h.start();
  await h.asked(id);
  give.abort();
  await until(() => h.thread(id).status === 'running');
  assert.equal(h.thread(id).secretRequest, undefined);
  h.command({ kind: 'stop', id });
  await h.idle(id);
  assert.equal((await post(after!, 'tools/list')).status, 401);
});

test('two requests wait in line, beside an ordinary approval', async (t) => {
  const order: string[] = [];
  const h = fixture(t, async ({ keys, approve }) => {
    const ask = async (name: string) => {
      const { text } = await run(keys!, posix ? `echo "$${name}" | wc -c` : `echo ${name}`, [key(name)]);
      order.push(name + ' ' + /^.*\./.exec(text)![0]);
    };
    const first = ask('FIRST_KEY');
    await until(() => h.thread(id).secretRequest);
    const approval = approve('Edit a file?').then((yes) => order.push('approval ' + yes));
    const second = ask('SECOND_KEY');
    await Promise.all([first, second, approval]);
  });
  const id = h.start();
  const first = await h.asked(id);
  assert.equal(first.keys[0].name, 'FIRST_KEY');
  // Let the others join the line behind it.
  await sleep(150);
  // An ordinary answer can't allow a key request, and neither can a wrong ID.
  for (const approval of [first.id, randomUUID()])
    assert.throws(() => h.command({ kind: 'decide', id, approval, accept: true }), /expired/);
  assert.equal(h.act({ kind: 'decline', thread: id, request: randomUUID() }).status, 409);
  assert.equal(h.thread(id).secretRequest, first);

  h.answer(id, { FIRST_KEY: value });
  const approval = h.thread(id).approval!;
  assert.equal(approval.text, 'Edit a file?');
  assert.equal(h.thread(id).secretRequest, undefined);
  // A key answer can't decide an ordinary approval either.
  assert.equal(h.act({ kind: 'decline', thread: id, request: approval.id }).status, 409);
  h.command({ kind: 'decide', id, approval: approval.id, accept: true });
  assert.equal(h.thread(id).secretRequest!.keys[0].name, 'SECOND_KEY');
  assert.equal(h.thread(id).status, 'approval');
  h.answer(id, { SECOND_KEY: value });
  await h.idle(id);
  assert.deepEqual(order.sort(), ['FIRST_KEY Exit code 0.', 'SECOND_KEY Exit code 0.', 'approval true']);
});

test('switching to Auto answers approvals but never a key request', async (t) => {
  let current: AdapterInput['currentPermission'];
  const h = fixture(t, async ({ keys, approve, currentPermission }) => {
    current = currentPermission;
    const asked = run(keys!, 'echo hi');
    await until(() => h.thread(id).secretRequest);
    await Promise.all([asked, approve('Edit?', undefined, () => true)]);
  });
  const id = h.start();
  await h.asked(id);
  await h.engine.setTurnPermission(id, h.thread(id).active!.id, 'ask');
  await sleep(30);
  await h.engine.setTurnPermission(id, h.thread(id).active!.id, 'auto');
  assert.equal(current!(), 'auto');
  assert.equal(h.thread(id).status, 'approval');
  assert.ok(h.thread(id).secretRequest);
  h.answer(id, { DEMO_KEY: value });
  await h.idle(id);
  assert.equal(h.thread(id).messages.filter((m) => m.text === 'Approved once.').length, 1);
});

test('the endpoint takes only its own live token, from a local program', async (t) => {
  let access: Access | undefined;
  const release = signal();
  const h = fixture(t, async ({ keys }) => {
    access = keys;
    await release.promise;
  });
  const id = h.start();
  const live = await until(() => access);
  assert.match(live.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  const status = async (token: string, headers = {}) =>
    (
      await fetch(live.url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      })
    ).status;
  assert.equal(await status(live.token), 200);
  assert.equal(await status('x'.repeat(43)), 401);
  assert.equal(await status(''), 401);
  assert.equal(await status(live.token, { origin: 'http://127.0.0.1' }), 403);
  // fetch can't set Host, which a rebound name would change.
  const rebound = await new Promise((done, fail) => {
    const url = new URL(live.url);
    httpRequest(
      { port: url.port, host: '127.0.0.1', path: '/mcp', method: 'POST', headers: { host: 'evil.invalid' } },
      (res) => done(res.resume().statusCode),
    )
      .once('error', fail)
      .end();
  });
  assert.equal(rebound, 403);
  const listed = await (await post(live, 'tools/list')).json();
  assert.deepEqual(
    listed.result.tools.map((tool: { name: string }) => tool.name),
    ['run_with_secrets', 'save_secrets_to_env_file'],
  );
  const hello = await (await post(live, 'initialize', { protocolVersion: '2025-06-18' })).json();
  assert.equal(hello.result.protocolVersion, '2025-06-18');
  assert.equal((await (await post(live, 'server/discover')).json()).error.code, -32601);
  assert.equal((await fetch(live.url, { headers: { authorization: 'Bearer ' + live.token } })).status, 405);
  release.resolve();
  await h.idle(id);
  assert.equal(await status(live.token), 401);
});

test('unusable requests are refused before the owner sees them', async (t) => {
  const texts: string[] = [];
  const h = fixture(t, async ({ keys }) => {
    const file = (name: string) => call(keys!, 'save_secrets_to_env_file', { file: name, secrets: [key()] });
    for (const result of [
      run(keys!, 'true', [key('PATH')]),
      run(keys!, 'true', [key('LD_PRELOAD')]),
      run(keys!, 'true', [key(), key()]),
      run(keys!, 'echo safe ‮ reversed'),
      run(keys!, 'curl -u sk_' + 'live_a1B2c3D4e5F6g7H8i9J0 https://api.invalid'),
      file('../.env'),
      file('settings.txt'),
      call(keys!, 'other', {}),
    ]) {
      const { text, isError } = await result;
      assert.ok(isError, text);
      texts.push(text);
    }
  });
  // Nothing here is ignored.
  mkdirSync(join(h.cwd, '.git'));
  const id = h.start();
  await h.idle(id);
  assert.match(texts[0], /not reserved/);
  assert.match(texts[3], /invisible/);
  assert.match(texts[4], /looks like a key/);
  assert.match(texts[5], /relative path/);
  assert.match(texts[6], /Git does not ignore/);
  assert.ok(!h.thread(id).messages.some((m) => /Allowed|declined/.test(m.text)));
});

test('an env file is written by Hive after the owner answers', async (t) => {
  let text = '';
  const h = fixture(t, async ({ keys }) => {
    text = (await call(keys!, 'save_secrets_to_env_file', { file: './.env', secrets: [key()] })).text;
  });
  writeFileSync(join(h.cwd, '.env'), 'PORT=1\nDEMO_KEY=old\n');
  const id = h.start();
  assert.deepEqual((await h.asked(id)).action, { kind: 'file', file: '.env' });
  h.answer(id, { DEMO_KEY: value });
  await h.idle(id);
  assert.equal(text, 'Saved DEMO_KEY to .env.');
  assert.equal(readFileSync(join(h.cwd, '.env'), 'utf8'), `PORT=1\nDEMO_KEY=${value}\n`);
  absent(h.stored());
});

test('reviewers and turns on this host without keys get no tools', async (t) => {
  const seen: [boolean | undefined, boolean][] = [];
  const h = fixture(t, async ({ keys, readOnly, emit }) => {
    seen.push([readOnly, !!keys]);
    emit({ type: 'text', text: 'REVIEW: check it' });
  });
  h.command({ kind: 'create', provider: 'codex', prompt: 'work', peer: 'codex' });
  for (let i = 0; i < 6; i++) {
    h.engine.tick();
    await sleep(20);
  }
  assert.ok(seen.some(([readOnly]) => readOnly) && seen.some(([readOnly]) => !readOnly));
  for (const [readOnly, offered] of seen) assert.equal(offered, !readOnly);
});

test('a failed key decision denies the request and any approval waiting behind it', async (t) => {
  const answers: boolean[] = [];
  const h = fixture(
    t,
    async ({ demoKey, approve }) => {
      const secret = demoKey!('command');
      const ordinary = approve('Apply a simulated edit?');
      answers.push(await ordinary);
      await secret;
    },
    'demo',
  );
  const id = h.start();
  const question = await h.asked(id);
  const db = new DatabaseSync(h.db);
  try {
    db.exec(`CREATE TRIGGER fail_answer AFTER INSERT ON events WHEN NEW.kind='decide'
      BEGIN SELECT RAISE(ABORT, 'synthetic save error'); END`);
    const reply = h.answer(id, { DEMO_API_KEY: value });
    assert.equal(reply.status, 500);
    absent(JSON.stringify(reply));
    assert.equal(h.engine.writeFailed, true);
    const interrupted = await h.idle(id);
    assert.equal(interrupted.status, 'interrupted');
    assert.equal(interrupted.secretRequest, undefined);
    assert.equal(interrupted.approval, undefined);
    assert.deepEqual(answers, [false]);
    assert.equal(db.prepare("SELECT 1 FROM events WHERE kind='decide'").get(), undefined);
    absent(h.stored());
  } finally {
    db.close();
  }
  await h.restart();
  assert.equal(h.thread(id).lastFailed?.requireAsk, true);
  assert.equal(h.act({ kind: 'decline', thread: id, request: question.id }).status, 409);
  assert.equal(h.engine.liveCount, 0);
});

test('a restart, an update and a restored backup drop a waiting request', async (t) => {
  const h = fixture(t, async ({ demoKey }) => void (await demoKey!('command')), 'demo');
  const id = h.start();
  const request = await h.asked(id);
  const copy = join(h.root, 'copy.hive');
  const restored = join(h.root, 'restored.db');
  createBackup(h.db, copy);
  restoreBackup(copy, restored);
  const other = new Engine({
    db: restored,
    cwd: h.cwd,
    available: ['demo'],
    run: demo(1),
    blocked: () => null,
  });
  assert.equal(other.list[0].status, 'interrupted');
  assert.equal(other.list[0].secretRequest, undefined);
  await other.close();

  await h.restart(true);
  assert.equal(h.thread(id).status, 'queued');
  assert.equal(h.thread(id).secretRequest, undefined);
  assert.equal(h.thread(id).queue[0].continuation!.pendingApproval, true);
  assert.ok(h.thread(id).messages.some((m) => m.text.includes('Key request for DEMO_API_KEY')));
  h.engine.tick();
  assert.notEqual((await h.asked(id)).id, request.id);

  await h.restart();
  const t2: Thread = h.thread(id);
  assert.equal(t2.status, 'interrupted');
  assert.equal(t2.secretRequest, undefined);
});

test('a snoozed thread comes back and the desktop alerts once', async (t) => {
  const release = signal();
  const h = fixture(
    t,
    async ({ demoKey }) => {
      await release.promise;
      await demoKey!('file');
    },
    'demo',
  );
  const id = h.start();
  h.command({ kind: 'snooze', id, until: Date.now() + 60000 });
  const alerts: string[] = [];
  const watch = background(h.root, (message) => alerts.push(message));
  watch.save({ keepRunning: false, notifications: true });
  watch.observe(h.engine.list, false);
  release.resolve();
  await h.asked(id);
  assert.equal(h.thread(id).snoozedUntil, undefined);
  watch.observe(h.engine.list, false);
  watch.observe(h.engine.list, false);
  assert.equal(alerts.length, 1);
});

test('the owner route needs a session, and no reply, event or state repeats a value', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-keys-http-'));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const home = openHome(join(root, 'home'));
  const app = await serve({
    ...home.project(cwd),
    accountRoot: home.root,
    port: 0,
    limit: 2,
    available: ['demo'],
    discover: async () => {
      throw Error('Offline fixture');
    },
    sampleGpu: async () => [],
    sampleHost: () => syntheticSample(),
  });
  const stop = new AbortController();
  t.after(async () => {
    stop.abort();
    await app.close();
    home.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const cookie = 'hive=' + app.createSession();
  let heard = '';
  const http = async (path: string, body?: unknown, headers: Record<string, string> = { cookie }) => {
    const response = await fetch(app.origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin: app.origin, 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await response.text();
    heard += text;
    return { status: response.status, body: JSON.parse(text) };
  };
  void (async () => {
    const events = await fetch(app.origin + '/api/events', { headers: { cookie }, signal: stop.signal });
    const reader = events.body!.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read())
      heard += Buffer.from(part.value).toString();
  })().catch(() => undefined);

  assert.equal((await http('/api/secrets', undefined, {})).status, 401);
  assert.equal((await http('/api/secrets', { kind: 'forget', name: 'DEMO_KEY' }, {})).status, 401);
  assert.deepEqual((await http('/api/secrets')).body, { saved: [], protection: 'file' });

  const create = { kind: 'create', provider: 'demo', prompt: '/key' };
  const id: string = (await http('/api/command', { key: randomUUID(), command: create })).body;
  const waiting = async (): Promise<Thread> => {
    for (let i = 0; i < 200; i++) {
      const found = (await http('/api/state')).body.threads.find((item: Thread) => item.id === id);
      if (found?.secretRequest) return found;
      await sleep(25);
    }
    assert.fail('No request');
  };
  const { secretRequest, status, approval } = await waiting();
  assert.equal(status, 'approval');
  assert.equal(approval, undefined);
  const answer = { kind: 'answer', thread: id, request: secretRequest!.id, save: ['DEMO_API_KEY'] };
  for (const bad of [
    { ...answer, values: { DEMO_API_KEY: value + '\0' } },
    { ...answer, values: { [value]: value } },
    { ...answer, values: { DEMO_API_KEY: value }, [value]: 1 },
    { ...answer, values: { OTHER_KEY: value } },
    { ...answer, request: randomUUID(), values: { DEMO_API_KEY: value } },
    '{"kind":"answer","values":"' + value,
  ]) {
    const refused = await http('/api/secrets', bad);
    assert.ok(refused.status === 400 || refused.status === 409, String(refused.status));
  }
  const done = await http('/api/secrets', { ...answer, values: { DEMO_API_KEY: value } });
  assert.equal(done.status, 200);
  assert.deepEqual(
    done.body.saved.map((item: { name: string }) => item.name),
    ['DEMO_API_KEY'],
  );
  // Sending it twice can't answer a later request.
  assert.equal((await http('/api/secrets', { ...answer, values: { DEMO_API_KEY: value } })).status, 409);
  let finished: Thread | undefined;
  for (let i = 0; i < 200 && finished?.status !== 'idle'; i++) {
    await sleep(25);
    finished = (await http('/api/state')).body.threads[0];
  }
  assert.match(finished!.messages.at(-1)!.text, /simulation, so nothing ran/);
  assert.deepEqual(readdirSync(cwd), []);
  absent(heard);
  for (const file of readdirSync(home.root, { recursive: true, withFileTypes: true }))
    if (file.isFile()) absent(readFileSync(join(file.parentPath, file.name)));
});

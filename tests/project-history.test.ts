import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate } from 'node:timers/promises';
import type { Thread } from '../packages/contracts/src/index.ts';
import { Store } from '../packages/core/src/store.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { moveProjectChats } from '../packages/core/src/move-project-chats.ts';
import { Projects } from '../apps/desktop/src/projects.ts';
import { openHome } from '../apps/server/src/runtime.ts';

const ref = { id: randomUUID(), name: 'note.txt', marker: '[File 1]', size: 2, type: 'text/plain' };
const file = { ref, data: Buffer.from('ok') };
function chat(extra: Partial<Thread> = {}): Thread {
  return {
    id: randomUUID(),
    provider: 'codex',
    accountId: randomUUID(),
    created: 1,
    updated: 2,
    title: 'Topic',
    messages: [
      { id: randomUUID(), role: 'user', at: 1, text: 'Continue project Team/Orbit' },
      { id: randomUUID(), role: 'assistant', at: 2, text: 'Earlier reply' },
    ],
    status: 'idle',
    session: 'old-session',
    queue: [],
    children: [],
    scratch: true,
    ...extra,
  };
}
test('move whole families, keep attachments and continue on the new checkout only', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-move-'));
  ctx.after(() => rmSync(cwd, { recursive: true, force: true }));
  const a = join(cwd, 'a.sqlite'),
    b = join(cwd, 'b.sqlite');
  const original = new Store(a);
  const lead = chat({ settled: true });
  const child = chat({ parent: lead.id });
  lead.children.push(child.id);
  lead.messages[0].attachments = [ref];
  child.messages[0].attachments = [ref];
  const mixed = chat();
  mixed.messages.push({ role: 'system', text: 'gh repo clone other/thing', id: randomUUID(), at: 3 });
  const retained = [
    mixed,
    chat({ status: 'running' }),
    chat({ status: 'queued' }),
    chat({ schedule: { at: 50, prompt: 'later' } }),
    chat({ isolated: true }),
    chat({ movingTo: 'another.sqlite' }),
    chat({ transferId: randomUUID() }),
    chat({ accountId: undefined }),
    chat({ children: [randomUUID()] }),
    chat({ scratch: undefined, messages: [] }),
  ];
  original.write([lead, child, ...retained], 'create', undefined, undefined, [file]);
  original.close();
  assert.equal(moveProjectChats(a, b, 'team/Orbit'), 1);
  assert.equal(moveProjectChats(a, b, 'Team/Orbit'), 0);
  const before = new Store(a);
  assert.deepEqual(
    before.read().map((t) => t.id),
    retained.map((t) => t.id),
  );
  assert.equal(before.attachment(ref.id), undefined);
  before.close();
  const after = new Store(b);
  assert.deepEqual(
    after.read().map((t) => t.id),
    [lead.id, child.id],
  );
  assert.equal(after.read()[0].settled, true);
  assert.equal(after.read()[0].scratch, undefined);
  assert.equal(Buffer.from(after.attachment(ref.id)!.data).toString(), 'ok');
  after.close();
  const calls: string[] = [];
  const engine = new Engine({
    cwd,
    db: b,
    available: ['codex'],
    blocked: () => null,
    run: async (input) => {
      assert.equal(input.cwd, cwd);
      assert.notEqual(input.sessionId, 'old-session');
      calls.push(input.prompt);
      input.emit({ type: 'session', text: 'new-session' });
    },
  });
  try {
    for (const prompt of ['Next', 'Again']) {
      engine.command(randomUUID(), { kind: 'send', id: lead.id, prompt, mode: 'queue' });
      engine.tick();
      await setImmediate();
    }
    assert.match(calls[0], /Earlier reply/);
    assert.ok(calls[0].endsWith('Next'));
    assert.equal(calls[1], 'Again');
  } finally {
    await engine.close();
  }
});

test('missing attachments roll back both sides and context opt-out prevents moves', (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-rollback-'));
  ctx.after(() => rmSync(cwd, { recursive: true, force: true }));
  const a = join(cwd, 'a.sqlite'),
    b = join(cwd, 'b.sqlite');
  const source = new Store(a);
  const broken = chat();
  broken.messages[0].attachments = [ref];
  source.write([chat(), broken], 'create');
  source.close();
  assert.throws(() => moveProjectChats(a, b, 'team/Orbit'), /Missing attachment/);
  const dest = new Store(b);
  assert.equal(dest.read().length, 0);
  dest.saveContext({ enabled: false, version: 0, notes: '' });
  dest.close();
  assert.equal(moveProjectChats(a, b, 'team/Orbit'), 0);
  const check = new Store(a);
  assert.equal(check.read().length, 2);
  check.close();
});

test('folder search, read-only agent selection and native creation stay inside known choices', async (ctx) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hive-find-')));
  const home = openHome(join(root, 'state'));
  // Windows library paths can use a different spelling from the native realpath result.
  const library = process.platform === 'win32' ? root.replace('hive-find-', 'HIVE-FIND-') : root;
  const projects = new Projects(home, [library]);
  ctx.after(() => {
    projects.close();
    home.close();
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, 'Code', 'Orbit');
  mkdirSync(path, { recursive: true });
  mkdirSync(join(root, '.private', 'Orbit'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'Orbit'), { recursive: true });
  const results = await projects.search.search('orbit');
  assert.equal(results.length, 1);
  const choice = await projects.search.suggest('Find orbit', [], async (prompt) => {
    assert.ok(!prompt.includes(root));
    assert.ok(prompt.includes('Orbit'));
    return '0';
  });
  const never = async () => assert.fail('Unexpected file picker');
  assert.equal(
    realpathSync.native((await projects.resolve(choice!.request, never))!.cwd),
    realpathSync.native(path),
  );
  await assert.rejects(projects.resolve({ kind: 'local', id: root }, never));
  assert.equal(await projects.search.suggest('foo', [], async () => 'NEW ../unsafe'), undefined);
  assert.equal(await projects.search.suggest('foo', [], async () => '44'), undefined);
  const create = await projects.search.suggest('foo', [], async () => 'NEW Example App');
  assert.equal(await projects.resolve(create!.request, async () => undefined), undefined);
  const project = await projects.resolve(create!.request, async () => root);
  assert.equal(project?.cwd, join(root, 'Example App'));
  await projects.remember(project!);
  assert.equal(projects.list(home.scratch, []).saved[0].name, 'Example App');
  await assert.rejects(
    projects.resolve(create!.request, async () => root),
    /Cannot create/,
  );
  await assert.rejects(projects.resolve({ kind: 'create', name: '..' }, never));
});

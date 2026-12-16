import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import type { Thread } from '../packages/contracts/src/index.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { recentProjects, recentRepositories } from '../packages/core/src/recent-projects.ts';

const now = Date.now();
function chat(text: string, overrides: Partial<Thread> = {}): Thread {
  return {
    id: randomUUID(),
    provider: 'codex',
    accountId: 'one',
    scratch: true,
    title: 'New thread',
    created: now,
    updated: now,
    status: 'idle',
    children: [],
    queue: [],
    messages: [{ role: 'system', text, id: randomUUID(), at: now }],
    ...overrides,
  };
}

test('the picker includes the open chat once and exposes only names and counts for its account', () => {
  const history = [
    chat('gh repo clone team/Open; gh repo clone team/open'),
    chat('gh repo clone team/Open'),
    chat('gh repo clone other/private', { accountId: 'two' }),
    chat('gh repo clone other/agent', { provider: 'claude' }),
  ];
  assert.deepEqual(recentRepositories(history, { provider: 'codex', accountId: 'one' }, now), [
    { repo: 'team/open', chats: 2 },
  ]);
  assert.deepEqual(recentRepositories(history, { provider: 'codex' }, now), []);
});

test('an unfamiliar nickname still gets recent project leads before broad search', () => {
  const current = chat('gh repo clone team/current');
  const hints = recentProjects(
    [
      current,
      chat('gh repo view team/magic-ball; gh api repos/team/magic-ball/contents'),
      chat('gh repo clone team/reference'),
      chat('Command: git clone --depth 12 https://github.com/team/Studio.git copy', { scratch: undefined }),
      chat('gh api repos/team/studio/actions/runs/1; gh api repos/team/studio/actions/runs/2'),
    ],
    current,
    'Fix the ledges in the rolling game',
    now,
  );
  assert.match(hints, /- team\/Studio \(2 recent chats\)\n- team\/reference \(1 recent chat\)/);
  assert.doesNotMatch(hints, /magic-ball|current|copy|gh api/);
  assert.match(hints, /before broad searches/);
  assert.match(hints, /README/);
});

test('relevant chats beat unrelated activity, without copying chat text or failed finds', () => {
  const older = chat('gh repo clone studio/orbit', { updated: now - 10000 });
  older.messages.push({
    id: randomUUID(),
    at: now,
    role: 'user',
    text: 'Improve the floating bridges. Private detail.',
  });
  const failed = chat('Command: gh repo clone studio/invalid');
  failed.messages[0].commandId = 'c1';
  failed.messages.push({
    id: randomUUID(),
    at: now,
    role: 'system',
    commandId: 'c1',
    text: 'Command exited with 1',
  });
  const hints = recentProjects(
    [
      chat('gh repo clone studio/unrelated'),
      chat('gh repo clone studio/other'),
      chat('gh repo clone studio/third'),
      older,
      failed,
    ],
    chat(''),
    'Change how the floating bridges move',
    now,
  );
  assert.match(hints, /\n- studio\/orbit .*\n- studio\/unrelated /);
  assert.doesNotMatch(hints, /Private detail|floating|invalid|third/);
});

test('omit different accounts, reviewers, transfers, demo, stale or mixed history and secrets', () => {
  const unrelated: Partial<Thread>[] = [
    { accountId: 'two' },
    { provider: 'claude' },
    { parent: 'lead' },
    { transferId: 'remote' },
    { provider: 'demo' },
    { updated: now - 31 * 86400000 },
    { isolated: true },
    { retired: true },
  ];
  const history = unrelated.map((fields) => chat('gh repo clone org/private', fields));
  history.push(chat('gh repo clone org/ghp_123456789012345678901234'));
  const mixed = chat('gh repo clone team/private');
  mixed.messages.push({
    id: randomUUID(),
    at: now,
    role: 'system',
    text: 'Connected to a new account. Earlier messages stay here.',
  });
  assert.equal(recentProjects([...history, mixed], chat(''), 'continue', now), '');
  assert.equal(
    recentProjects([chat('gh repo clone org/private')], chat('', { scratch: undefined }), 'continue', now),
    '',
  );
});

test('first scratch dispatch uses saved work across restarts, skips follow-ups and respects opt-out', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-recent-'));
  const calls: string[] = [];
  const open = () =>
    new Engine({
      db: join(cwd, 'test.sqlite'),
      cwd,
      scratchWorkspace: (id) => join(cwd, id),
      available: ['codex'],
      blocked: () => null,
      autoTitles: () => false,
      run: async ({ prompt, emit }) => {
        calls.push(prompt);
        emit({ type: 'text', text: 'Published https://github.com/team/product/actions/runs/123' });
      },
    });
  let engine = open();
  ctx.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const start = async (prompt: string) => {
    const id = engine.command(randomUUID(), { kind: 'create', provider: 'codex', prompt });
    engine.tick();
    await setImmediate();
    return id;
  };
  await start('Build the app');
  await engine.close();
  engine = open();
  const id = await start('Check the game');
  assert.match(calls[1], /team\/product/);
  assert.ok(calls[1].endsWith('Check the game'));
  assert.equal(engine.list.find((t) => t.id === id)?.messages[0].text, 'Check the game');
  engine.command(randomUUID(), { kind: 'send', id, mode: 'queue', prompt: 'Follow up' });
  engine.tick();
  await setImmediate();
  engine.saveProjectContext({ enabled: false, version: 0, notes: '' });
  await start('Another task');
  assert.deepEqual(calls.slice(2), ['Follow up', 'Another task']);
});

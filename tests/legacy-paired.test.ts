// Hive once paired machines through a shared sync folder and sent tasks between them.
// Projects saved by those builds still hold their markers. They must open, keep
// every message and leave nothing that can run or wait on another machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import type { Adapter } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { Store } from '../packages/core/src/store.ts';
import type { Provider } from '../packages/contracts/src/index.ts';

const legacyKeys = [
  'handoff',
  'paired',
  'pairedRound',
  'transferId',
  'pairedReports',
  'automaticHandoff',
  'handoffRoute',
  'handoffBase',
];

const message = (role: 'user' | 'assistant' | 'system', text: string, at: number) => ({
  id: randomUUID(),
  at,
  role,
  text,
});
const proof = { transfer: randomUUID(), revision: 'a'.repeat(40), provider: 'codex' };
const work = (prompt: string, extra: object = {}) => ({
  id: randomUUID(),
  prompt,
  kind: 'chat',
  at: 1,
  ...extra,
});
const thread = (title: string, extra: object) => ({
  id: randomUUID(),
  title,
  provider: 'demo',
  children: [],
  created: 1,
  updated: 2,
  status: 'idle',
  queue: [],
  messages: [message('user', title, 1)],
  ...extra,
});

function legacyProject(cwd: string) {
  const db = join(cwd, 'project.db');
  new Store(db).close();
  const delivered = thread('Sent to the studio PC', {
    handoff: undefined,
    transferId: proof.transfer,
    paired: { role: 'sender', proof, digest: 'd'.repeat(64), use: 'gpu', delivered: true },
    messages: [
      message('user', 'Sent to the studio PC', 1),
      message('system', 'Sending one task to a paired computer.', 2),
      message('assistant', 'Rendered on the other machine.', 3),
    ],
  });
  const sending = thread('Still with the worker', {
    status: 'running',
    handoff: 'sender',
    transferId: randomUUID(),
    paired: { role: 'sender', proof: { ...proof, transfer: randomUUID() } },
  });
  const working = thread('Running for the sender', {
    status: 'running',
    handoff: 'worker',
    transferId: randomUUID(),
    isolated: true,
    active: {
      ...work('Run the tests', {
        automaticHandoff: true,
        handoffRoute: { faster: 'gpu' },
        handoffBase: 'a'.repeat(40),
      }),
      startedAt: 2,
    },
    approval: { id: randomUUID(), text: 'Run the migration?' },
  });
  const round = work('Summarize the agents', { pairedReports: true });
  const lead = thread('Swarm lead', {
    status: 'waiting',
    chatMode: 'swarm',
    workingSwarm: true,
    preparing: round,
    lastFailed: work('Earlier round', { pairedReports: true }),
  });
  const child = thread('Paired worker', {
    parent: lead.id,
    status: 'running',
    handoff: 'sender',
    pairedRound: round.id,
    transferId: randomUUID(),
    focus: 'Paired worker',
  });
  Object.assign(lead, { children: [child.id], reviewBatch: [child.id], lastReviewBatch: [child.id] });
  const raw = new DatabaseSync(db);
  const insert = raw.prepare('INSERT INTO threads VALUES(?,?)');
  for (const t of [delivered, sending, working, lead, child]) insert.run(t.id, JSON.stringify(t));
  // Builds with paired teams raised the schema to 10.
  raw.exec('PRAGMA user_version=10');
  raw.close();
  return { db, delivered, sending, working, lead, child };
}

test('chats saved with paired machines load with their messages, and nothing waits on another machine', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-legacy-paired-'));
  const saved = legacyProject(cwd);
  const prompts: string[] = [];
  const run: Adapter = async ({ prompt, emit }) => {
    prompts.push(prompt);
    emit({ type: 'text', text: 'Done here.' });
  };
  const engine = new Engine({
    cwd,
    db: saved.db,
    available: ['demo'] as Provider[],
    autoTitles: () => false,
    run,
    blocked: () => null,
  });
  ctx.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const find = (id: string) => engine.list.find((t) => t.id === id)!;

  for (const t of engine.list) {
    const text = JSON.stringify(t);
    for (const key of legacyKeys) assert.doesNotMatch(text, new RegExp('"' + key + '"'), t.title + ' ' + key);
  }
  for (const t of engine.snapshotThreads())
    for (const key of legacyKeys) assert.ok(!(key in t), t.title + ' ' + key);

  const delivered = find(saved.delivered.id);
  assert.equal(delivered.status, 'idle');
  assert.deepEqual(delivered.messages, saved.delivered.messages);

  for (const id of [saved.sending.id, saved.working.id, saved.child.id]) {
    const t = find(id);
    assert.equal(t.status, 'stopped', t.title);
    assert.deepEqual(t.queue, []);
    assert.equal(t.active, undefined);
    assert.equal(t.approval, undefined);
    assert.equal(t.lastFailed, undefined);
  }
  assert.deepEqual(find(saved.working.id).messages, saved.working.messages);
  assert.equal(find(saved.working.id).isolated, true);

  // The team lead gets its round back: its only agent has ended.
  const lead = find(saved.lead.id);
  assert.equal(lead.lastFailed?.prompt, 'Earlier round');

  // A stopped chat takes a follow-up here.
  engine.command(randomUUID(), { kind: 'send', id: saved.sending.id, prompt: 'Try it here', mode: 'queue' });
  for (let i = 0; i < 200 && find(saved.sending.id).status !== 'idle'; i++) {
    engine.tick();
    await sleep(5);
  }
  assert.equal(find(saved.sending.id).status, 'idle');
  assert.ok(prompts.some((p) => p.endsWith('Try it here')));
  assert.deepEqual(
    find(saved.sending.id).messages.slice(0, saved.sending.messages.length),
    saved.sending.messages,
  );
});

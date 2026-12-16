import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { command, type Command, type Thread } from '../packages/contracts/src/index.ts';
import { contextPrefix } from '../packages/contracts/src/project-context.ts';
import { Engine } from '../packages/core/src/engine.ts';

const create = { kind: 'create', provider: 'codex', prompt: 'Check the change.' } as const;
const overview = 'Guides: AGENTS.md';
const notes = 'Use the local test fixtures.';
const profile = {
  version: 0,
  enabled: true,
  name: 'Reviewer',
  instructions: 'Inspect the storage layer.',
  decision: 'Keep the SQLite driver.',
};

function fixture(ctx: TestContext, scratch = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-task-context-'));
  const prompts: string[] = [];
  const script: ('quota' | 'pause' | 'failure')[] = [];
  let scans = 0;
  const open = () =>
    new Engine({
      cwd,
      db: join(cwd, 'test.sqlite'),
      scratchWorkspace: scratch ? () => cwd : undefined,
      available: ['codex', 'claude', 'demo'],
      autoTitles: () => false,
      blocked: () => null,
      projectOverview: async () => {
        scans++;
        return overview;
      },
      run: async ({ prompt, approve }) => {
        prompts.push(prompt);
        const action = script.shift();
        if (action === 'quota') throw Error('Usage limit reached');
        if (action === 'failure') throw Error('Provider failed');
        if (action === 'pause') await approve('Continue?');
      },
    });
  let engine = open();
  ctx.after(async () => {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  engine.saveProjectContext({ enabled: true, notes, version: 0 });
  if (!scratch) engine.saveSpecialist(profile);
  const thread = (id: string) => engine.list.find((t) => t.id === id)!;
  return {
    prompts,
    script,
    thread,
    get scans() {
      return scans;
    },
    get engine() {
      return engine;
    },
    send: (c: Command, key = randomUUID()) => engine.command(key, command.parse(c)),
    async restart(update = false) {
      if (update) {
        engine.setDraining(true);
        await engine.closeForUpdate();
      } else await engine.close();
      engine = open();
    },
    async dispatch(id: string, expected: Thread['status'] = 'idle') {
      engine.tick();
      for (let i = 0; i < 300 && thread(id).status !== expected; i++) await wait(5);
      assert.equal(thread(id).status, expected);
    },
  };
}

test('context choices apply only to new unscheduled Normal chats in a live project', (ctx) => {
  const h = fixture(ctx);
  const scratch = fixture(ctx, true);
  const reviewers = [{ provider: 'claude' as const, focus: 'Check coverage' }];
  const unsupported: Partial<Extract<Command, { kind: 'create' }>>[] = [
    { provider: 'demo' },
    { at: Date.now() + 60000 },
    { peer: 'claude' },
    { reviewAccountId: randomUUID() },
    { reviewers },
    { chatMode: 'review', reviewers },
    { chatMode: 'swarm', reviewers },
    { chatMode: 'zerg', reviewers },
    { chatMode: 'persistent' },
  ];
  assert.equal(command.safeParse({ ...create, contextChoice: 'enable' }).success, false);
  for (const contextChoice of ['none', 'notes'] as const) {
    const request = { ...create, contextChoice };
    assert.throws(() => scratch.send(request));
    assert.throws(() => scratch.send({ ...request, isolated: true }));
    for (const extra of unsupported) assert.throws(() => h.send({ ...request, ...extra }));
  }
  assert.equal(h.engine.list.length + scratch.engine.list.length, 0);
});

test('the choice is part of the receipt and never changes or overrides project defaults', async (ctx) => {
  const h = fixture(ctx);
  const key = randomUUID();
  const request = { ...create, contextChoice: 'none' } as const;
  const id = h.send(request, key);
  assert.equal(h.send(request, key), id);
  assert.throws(() => h.send({ ...request, contextChoice: 'notes' }, key), /Request ID/);
  await h.dispatch(id);
  assert.equal(h.prompts[0], create.prompt);
  assert.equal(h.scans, 0);
  assert.equal(h.engine.projectContext.enabled, true);
  assert.equal(h.engine.specialist.enabled, true);
  const defaultId = h.send(create);
  await h.dispatch(defaultId);
  assert.ok(h.prompts[1].includes(profile.instructions));
  assert.ok(h.prompts[1].endsWith(contextPrefix(overview, notes) + create.prompt));
  assert.equal(h.thread(defaultId).specialistVersion, 1);

  h.engine.saveProjectContext({ ...h.engine.projectContext, enabled: false });
  const disabled = h.send({ ...create, contextChoice: 'notes' });
  h.engine.saveProjectContext({ ...h.engine.projectContext, enabled: true });
  await h.dispatch(disabled);
  const queued = h.send({ ...create, contextChoice: 'notes' });
  h.engine.saveProjectContext({ ...h.engine.projectContext, enabled: false });
  await h.dispatch(queued);
  assert.deepEqual(h.prompts.slice(2), [create.prompt, create.prompt]);
  assert.equal(h.scans, 1);
});

for (const contextChoice of ['none', 'notes'] as const) {
  test(contextChoice + ' survives a queued restart and a desktop update without a session', async (ctx) => {
    const h = fixture(ctx);
    h.script.push('pause');
    const id = h.send({ ...create, chatMode: 'normal', contextChoice });
    h.send({ kind: 'send', id, mode: 'queue', prompt: 'Follow up' });
    await h.restart();
    await h.dispatch(id, 'approval');
    await h.restart(true);
    assert.ok(h.thread(id).queue[0].continuation);
    assert.equal(h.thread(id).session, undefined);
    assert.equal(h.thread(id).contextPending, contextChoice === 'notes' ? true : undefined);
    assert.equal(h.thread(id).queue[0].specialistVersion, undefined);
    await h.dispatch(id, 'queued');
    await h.dispatch(id);
    const prefix = contextChoice === 'notes' ? contextPrefix(overview, notes) : '';
    assert.equal(h.prompts[0], prefix + create.prompt);
    assert.ok(h.prompts[1].startsWith(prefix + 'Hive paused'));
    assert.ok(h.prompts[1].endsWith(create.prompt));
    assert.equal(h.prompts[2], 'Follow up');
    assert.equal(h.scans, contextChoice === 'notes' ? 2 : 0);
    assert.equal(h.thread(id).specialistVersion, undefined);
    for (const text of [notes, overview, profile.instructions, profile.decision])
      assert.ok(!JSON.stringify(h.thread(id)).includes(text));
  });

  test(contextChoice + ' limits a quota retry and ordinary retry never reuses context', async (ctx) => {
    const h = fixture(ctx);
    h.script.push('quota', 'failure');
    const id = h.send({ ...create, provider: 'claude', contextChoice });
    await h.dispatch(id, 'blocked');
    await h.restart();
    h.send({ kind: 'resume', id });
    await h.dispatch(id, 'failed');
    h.send({ kind: 'retry', id });
    await h.dispatch(id);
    const expected = (contextChoice === 'notes' ? contextPrefix(overview, notes) : '') + create.prompt;
    assert.deepEqual(h.prompts, [expected, expected, create.prompt]);
  });
}

test('deleting or stopping the initial request cannot give its notes to another turn', async (ctx) => {
  const h = fixture(ctx);
  for (const action of ['deleteQueued', 'stop'] as const) {
    const id = h.send({ ...create, contextChoice: 'notes' });
    if (action === 'deleteQueued') {
      h.send({ kind: 'send', id, mode: 'queue', prompt: 'Different task' });
      h.send({ kind: action, id, item: h.thread(id).queue[0].id });
    } else {
      h.send({ kind: action, id });
      h.send({ kind: 'send', id, mode: 'queue', prompt: 'Different task' });
    }
    await h.dispatch(id);
  }
  assert.deepEqual(h.prompts, ['Different task', 'Different task']);
  assert.equal(h.scans, 0);
});

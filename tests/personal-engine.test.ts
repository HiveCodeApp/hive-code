import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { command, type Command, type Reviewer } from '../packages/contracts/src/index.ts';
import {
  memorySchema,
  specialistBookSchema,
  type MemoryInput,
  type MemoryScope,
  type ProfileInput,
  type ProfileRef,
} from '../packages/contracts/src/personal.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { sharedMemory } from '../packages/core/src/personal.ts';

type Config = ConstructorParameters<typeof Engine>[0];
type Defaults = Parameters<Engine['command']>[2];
type Create = Extract<Command, { kind: 'create' }>;
type Send = Extract<Command, { kind: 'send' }>;
const projectNote = 'Project marker amber fir.';
const globalNote = 'Global marker copper pine.';
const agentNote = 'Specialist marker blue juniper.';
const threadNote = 'Thread marker silver birch.';
const swarmNote = 'Swarm marker red maple.';
const example: ProfileInput = {
  name: 'Release reviewer',
  instructions: 'Follow the crimson cedar checklist.',
  skills: 'Use the oak release guide.',
  enabled: true,
  memory: true,
  access: 'ask',
  maxAgents: 0,
};
const privateText = [
  projectNote,
  globalNote,
  agentNote,
  threadNote,
  swarmNote,
  example.instructions,
  example.skills,
];
function hasOnly(text: string, ...included: string[]) {
  for (const marker of privateText)
    assert.equal(text.split(marker).length - 1, Number(included.includes(marker)), marker);
}

// Projects share only the explicit global book. All provider calls terminate here.
function home(ctx: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hive-personal-engine-'));
  const globalMemory = sharedMemory(join(dir, 'global.sqlite'));
  const engines = new Set<Engine>();
  ctx.after(async () => {
    for (const engine of engines) await engine.close();
    globalMemory.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return function project(options: Partial<Config> = {}) {
    const cwd = mkdtempSync(join(dir, 'project-'));
    const calls: AdapterInput[] = [];
    let now = 1000;
    const config: Config = {
      db: join(cwd, 'project.sqlite'),
      cwd,
      globalMemory,
      workspace: async (id) => join(cwd, id),
      available: ['codex', 'claude', 'demo'],
      blocked: () => null,
      permission: () => 'auto',
      autoTitles: () => false,
      now: () => now,
      ...options,
      run: async (input) => {
        calls.push(input);
        if (options.run) return options.run(input);
        input.emit({ type: 'text', text: 'Done' });
      },
    };
    let engine = new Engine(config);
    engines.add(engine);
    const run = (request: Command, defaults?: Defaults) =>
      engine.command(randomUUID(), command.parse(request), defaults);
    const memory = (section: 'memory' | 'global' = 'memory') =>
      memorySchema.parse(engine.readPersonal(section));
    const profiles = () => specialistBookSchema.parse(engine.readPersonal('specialists'));
    return {
      calls,
      file: config.db,
      get engine() {
        return engine;
      },
      profiles,
      memory,
      create: (prompt: string, options: Partial<Create> = {}, defaults?: Defaults) =>
        run({ kind: 'create', provider: 'codex', prompt, ...options }, defaults),
      send: (id: string, prompt: string, options: Partial<Send> = {}, defaults?: Defaults) =>
        run({ kind: 'send', id, prompt, mode: 'queue', ...options }, defaults),
      thread: (id: string) => engine.list.find((item) => item.id === id)!,
      profile(patch: Partial<ProfileInput> = {}, id?: string): ProfileRef {
        const book = specialistBookSchema.parse(
          engine.savePersonal('specialists', {
            kind: 'write',
            version: profiles().version,
            id,
            value: { ...example, ...patch },
          }),
        );
        const item = id ? book.items.find((item) => item.id === id)! : book.items.at(-1)!;
        return { id: item.id, revision: item.revision };
      },
      note(scope: MemoryScope, text: string, target?: string, extra: Partial<MemoryInput> = {}) {
        const section = scope === 'global' ? 'global' : 'memory';
        const next = engine.savePersonal(section, {
          kind: 'write',
          version: memory(section).version,
          value: { scope, target, text, enabled: true, pinned: false, ...extra },
        });
        return memorySchema.parse(next).items.at(-1)!;
      },
      advance(ms: number) {
        now += ms;
      },
      async restart(changes: Partial<Config> = {}) {
        await engine.close();
        engines.delete(engine);
        Object.assign(config, changes);
        engine = new Engine(config);
        engines.add(engine);
      },
      checkPrivate() {
        hasOnly(JSON.stringify([engine.list, engine.personalInfo]));
        const db = new DatabaseSync(config.db, { readOnly: true });
        try {
          for (const table of ['threads', 'events', 'receipts'])
            hasOnly(JSON.stringify(db.prepare('SELECT * FROM ' + table).all()));
        } finally {
          db.close();
        }
      },
      async drain() {
        for (let i = 0; i < 40; i++) {
          engine.tick();
          await settle();
          if (!engine.list.some((t) => t.active || t.queue.length || t.status === 'waiting')) return;
        }
        assert.fail('Scripted provider work did not settle.');
      },
    };
  };
}

test('invalid optional memory is unavailable to settings and never blocks or feeds other work', async (ctx) => {
  const h = home(ctx)();
  h.note('project', projectNote);
  const selected = h.profile();
  h.create('Queued before damage', { profile: selected });
  const corrupt = new DatabaseSync(h.file);
  try {
    corrupt.exec("UPDATE project_personal SET data='{}' WHERE kind IN ('memory','specialists')");
  } finally {
    corrupt.close();
  }
  assert.throws(() => h.memory());
  assert.throws(() => h.create('No new grant', { profile: selected }));
  h.create('Independent task');
  await h.drain();
  assert.equal(h.calls.length, 2);
  for (const call of h.calls) hasOnly(call.prompt);
  assert.equal(h.calls[0].permission, 'ask');
});

test('only enabled specialist metadata is public and invalid or stale writes leave books intact', (ctx) => {
  const h = home(ctx)();
  const ref = h.profile();
  const disabled = h.profile({ name: 'Other', enabled: false });
  h.note('agent', agentNote, ref.id);
  assert.equal(h.profiles().items.length, 2);
  assert.deepEqual(
    h.engine.personalInfo?.profiles.map((p) => p.id),
    [ref.id],
  );
  assert.throws(() => h.create('Disabled', { profile: disabled }));
  const before = h.profiles();
  assert.throws(() => h.profile({ name: ' RELEASE REVIEWER ' }));
  assert.throws(() => h.profile({ skills: 'password=example' }, ref.id), /credentials/);
  assert.throws(() => h.profile({ maxAgents: 33 }, ref.id));
  assert.throws(() => h.engine.savePersonal('specialists', { kind: 'forget', id: ref.id, version: 1 }));
  assert.deepEqual(h.profiles(), before);
  assert.equal(h.memory().items[0].text, agentNote);
  for (const scope of ['thread', 'swarm', 'agent'] as const)
    assert.throws(() => h.note(scope, 'Unbound note', randomUUID()));
  assert.throws(() => h.note('project', 'password=example'), /credentials/);
  assert.throws(() => h.note('global', 'Global cannot target a profile', ref.id));
  assert.throws(() => h.note('global', 'Incorrect scope', undefined, { scope: 'project' }));
  assert.throws(() => h.note('project', 'Incorrect scope', undefined, { scope: 'global' }));
  assert.equal(h.memory('global').version, 0);
  assert.equal(h.memory().version, 1);
  h.checkPrivate();
});

test('project and global notes reach a new Normal chat once, with explicit specialist selection only', async (ctx) => {
  const project = home(ctx);
  const a = project();
  const b = project();
  const profile = a.profile();
  a.note('project', projectNote);
  a.note('global', globalNote);
  a.note('agent', agentNote, profile.id);
  const plain = a.create('Plain chat');
  const selected = a.create('Selected chat', { profile, chatMode: 'normal' });
  a.checkPrivate();
  await a.restart();
  await a.drain();
  const first = a.calls.find((c) => c.prompt.endsWith('Plain chat'))!;
  const chosen = a.calls.find((c) => c.prompt.endsWith('Selected chat'))!;
  hasOnly(first.prompt, projectNote, globalNote);
  hasOnly(chosen.prompt, projectNote, globalNote, agentNote, example.instructions, example.skills);
  assert.equal(first.permission, 'auto');
  assert.equal(chosen.permission, 'ask');
  a.note('thread', threadNote, selected);
  a.send(plain, 'Plain follow-up');
  a.send(selected, 'Selected follow-up');
  await a.drain();
  hasOnly(a.calls.find((c) => c.prompt.endsWith('Plain follow-up'))!.prompt);
  hasOnly(a.calls.find((c) => c.prompt.endsWith('Selected follow-up'))!.prompt, threadNote);
  a.checkPrivate();
  assert.deepEqual(b.memory().items, []);
  assert.deepEqual(b.profiles().items, []);
  assert.throws(() => b.create('Unavailable profile', { profile }));
  assert.throws(() => b.note('thread', threadNote, selected));
  b.create('Other project');
  await b.drain();
  hasOnly(b.calls[0].prompt, globalNote);
  b.checkPrivate();
});

test('editing a queued grant never substitutes newer text, and forgetting erases only linked notes', async (ctx) => {
  const h = home(ctx)();
  const first = h.profile();
  const other = h.profile({ name: 'Second' });
  const note = h.note('project', projectNote);
  h.note('agent', agentNote, first.id);
  const retained = h.note('agent', 'Other specialist only', other.id);
  h.create('Before edits', { profile: first });
  const next = h.profile({ instructions: 'Revised instructions.' }, first.id);
  assert.equal(next.revision, first.revision + 1);
  assert.throws(() => h.create('Stale selection', { profile: first }));
  h.engine.savePersonal('memory', {
    kind: 'write',
    version: h.memory().version,
    id: note.id,
    value: { scope: 'project', text: 'Revised note.', enabled: true, pinned: false },
  });
  await h.restart();
  await h.drain();
  hasOnly(h.calls[0].prompt);
  assert.doesNotMatch(h.calls[0].prompt, /Revised|Other specialist/);
  h.create('Before forgetting', { profile: next });
  const version = h.memory().version;
  h.engine.savePersonal('specialists', { kind: 'forget', version: h.profiles().version, id: next.id });
  assert.equal(h.memory().version, version + 1);
  assert.deepEqual(
    h.memory().items.map((i) => i.id),
    [note.id, retained.id],
  );
  assert.throws(() => h.create('Deleted selection', { profile: next }));
  await h.drain();
  hasOnly(h.calls[1].prompt);
  assert.match(h.calls[1].prompt, /Revised note/);
  assert.doesNotMatch(h.calls[1].prompt, /Revised instructions|Other specialist/);
  assert.equal(h.calls[1].permission, 'ask');
  h.checkPrivate();
});

test('toggling a book off and back on revokes queued grants, and profile memory is optional', async (ctx) => {
  const h = home(ctx)();
  const profile = h.profile({ memory: false });
  h.note('project', projectNote);
  h.note('global', globalNote);
  h.note('agent', agentNote, profile.id);
  h.create('Queued before toggles');
  for (const section of ['global', 'memory'] as const)
    for (const enabled of [false, true])
      h.engine.savePersonal(section, { kind: 'toggle', version: h.memory(section).version, enabled });
  await h.drain();
  hasOnly(h.calls[0].prompt);
  h.create('Current books', { profile });
  await h.drain();
  hasOnly(h.calls[1].prompt, projectNote, globalNote, example.instructions, example.skills);
  h.create('Before clearing');
  h.engine.savePersonal('memory', { kind: 'clear', version: h.memory().version });
  await h.drain();
  hasOnly(h.calls[2].prompt, globalNote);
  h.checkPrivate();
});

test('a specialist account and model must match explicitly, including on a worker', async (ctx) => {
  const h = home(ctx)();
  const match = { provider: 'claude' as const, accountId: randomUUID(), model: 'review-model' };
  const profile = h.profile({ preference: match });
  for (const wrong of [
    { ...match, provider: 'codex' as const },
    { ...match, accountId: randomUUID() },
    { ...match, model: undefined },
    { ...match, model: 'other-model' },
  ]) {
    assert.throws(() => h.create('Wrong lead', { ...wrong, profile }), /matching specialist/);
    assert.throws(
      () =>
        h.create('Wrong worker', { chatMode: 'zerg', reviewers: [{ ...wrong, profile, focus: 'Check' }] }),
      /matching specialist/,
    );
  }
  assert.equal(h.engine.list.length, 0);
  h.create('Exact match', { ...match, profile });
  await h.drain();
  assert.equal(h.calls[0].provider, match.provider);
  assert.equal(h.calls[0].accountId, match.accountId);
  assert.equal(h.calls[0].model, match.model);
  hasOnly(h.calls[0].prompt, example.instructions, example.skills);
});

test('Ask and read-only policies survive restart, profile deletion and a live Auto request', async (ctx) => {
  const project = home(ctx);
  for (const access of ['ask', 'read-only'] as const) {
    let finish!: () => void;
    let changes = 0;
    const h = project({
      run: async ({ signal, emit, onPermissionChange }) => {
        onPermissionChange?.(async () => {
          changes++;
        });
        await new Promise<void>((resolve) => {
          finish = resolve;
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        emit({ type: 'text', text: 'Done' });
      },
    });
    const profile = h.profile({ access });
    const id = h.create('Restricted', { profile });
    await h.restart();
    for (let turn = 0; turn < 2; turn++) {
      if (turn) h.send(id, 'Still restricted');
      h.engine.tick();
      await settle();
      const active = h.thread(id).active!;
      const call = h.calls[turn];
      assert.equal(call.permission, 'ask');
      assert.equal(call.readOnly, access === 'read-only');
      await assert.rejects(h.engine.setTurnPermission(id, active.id, 'auto'));
      assert.equal(call.currentPermission?.(), 'ask');
      assert.equal(changes, 0);
      if (access === 'read-only') {
        const attempt = call.approve('Edit a file');
        assert.equal(h.thread(id).approval, undefined);
        assert.equal(await attempt, false);
      }
      finish();
      await h.drain();
      if (!turn)
        h.engine.savePersonal('specialists', {
          kind: 'forget',
          version: h.profiles().version,
          id: profile.id,
        });
    }
    hasOnly(h.calls[1].prompt);
  }
});

test('an Ask specialist pins its entire team, including a follow-up queued before a worker starts', async (ctx) => {
  let blocked = true;
  const h = home(ctx)({
    blocked: () => (blocked ? 'Waiting for capacity' : null),
    run: async (input) => {
      await new Promise<void>((done) => input.signal.addEventListener('abort', () => done(), { once: true }));
    },
  });
  const profile = h.profile({ access: 'ask', maxAgents: 1 });
  const lead = h.create('Parallel review', {
    profile,
    chatMode: 'swarm',
    reviewers: [{ provider: 'claude', focus: 'Test' }],
  });
  h.engine.tick();
  const id = h.thread(lead).children[0];
  assert.equal(h.thread(id).status, 'queued');
  h.send(id, 'Check this second case too');
  assert.equal(h.thread(id).queue[1].requireAsk, true);
  await h.restart();
  blocked = false;
  h.engine.tick();
  await settle();
  const active = h.thread(id).active!;
  assert.equal(active.permission, 'ask');
  await assert.rejects(h.engine.setTurnPermission(id, active.id, 'auto'), /restricted/);
  assert.equal(h.calls[0].currentPermission?.(), 'ask');
});

test('quota before and after session startup restores only unsent preferences', async (ctx) => {
  for (const session of [false, true]) {
    let first = true;
    const h = home(ctx)({
      run: async (input) => {
        if (first) {
          first = false;
          if (session) input.emit({ type: 'session', text: 'held-session' });
          throw Error('Usage limit reached');
        }
        input.emit({ type: 'text', text: 'Done' });
      },
    });
    h.note('project', projectNote);
    const id = h.create('First turn', { profile: h.profile() });
    h.engine.tick();
    await settle();
    assert.equal(h.thread(id).status, 'blocked');
    await h.restart();
    h.engine.command(randomUUID(), { kind: 'resume', id });
    await h.drain();
    assert.equal(h.calls[0].prompt.includes(projectNote), true);
    assert.equal(h.calls[1].prompt.includes(projectNote), !session);
    assert.equal(h.calls[1].prompt.includes(example.instructions), !session);
  }
});

test('team limits apply to creation and mode changes, even after a profile edit', async (ctx) => {
  const h = home(ctx)();
  const solo = h.profile();
  const one = h.profile({ name: 'Lead', maxAgents: 1 });
  const reader = h.profile({ name: 'Reader', access: 'read-only', maxAgents: 3 });
  const first: Reviewer = { provider: 'claude', focus: 'Review' };
  const second: Reviewer = { provider: 'codex', focus: 'Test' };
  for (const profile of [solo, reader]) {
    assert.throws(() => h.create('Review', { profile, chatMode: 'review', reviewers: [first] }), /limit/);
    assert.throws(() => h.create('Swarm', { profile, chatMode: 'swarm', reviewers: [first] }), /limit/);
  }
  assert.throws(
    () => h.create('Zerg', { profile: one, chatMode: 'zerg', reviewers: [first, second] }),
    /limit/,
  );
  const id = h.create('Start solo', { profile: one });
  await h.drain();
  assert.equal(h.thread(id).children.length, 0);
  h.profile({ name: 'Lead', maxAgents: 2 }, one.id);
  const before = JSON.stringify(h.thread(id));
  assert.throws(() => h.send(id, 'Too many', { chatMode: 'swarm', reviewers: [first, second] }), /limit/);
  assert.equal(JSON.stringify(h.thread(id)), before);
  h.send(id, 'One agent', { chatMode: 'swarm', reviewers: [first] });
  await h.drain();
  assert.equal(h.thread(id).children.length, 1);
});

test('Swarm and Zerg scope specialist text to its worker and distinguish thread notes from team notes', async (ctx) => {
  const project = home(ctx);
  for (const chatMode of ['swarm', 'zerg'] as const) {
    const h = project();
    const profile = h.profile({ access: 'read-only' });
    h.note('project', projectNote);
    h.note('agent', agentNote, profile.id);
    const specialist: Reviewer = { provider: 'claude', focus: 'Inspect', model: 'worker-1', profile };
    const other: Reviewer = { provider: 'claude', focus: 'Test', model: 'worker-2' };
    assert.throws(() => h.create('Review', { chatMode: 'review', reviewers: [specialist] }));
    const id = h.create('First round', { chatMode, reviewers: [specialist, other] });
    await h.drain();
    const inspect = (model: string) => h.calls.find((call) => call.model === model)!;
    const lead = () => h.calls.find((call) => call.provider === 'codex')!;
    assert.equal(h.calls.length, 3);
    assert.equal(inspect('worker-1').readOnly, true);
    assert.equal(inspect('worker-1').permission, 'ask');
    hasOnly(inspect('worker-1').prompt, agentNote, example.instructions, example.skills);
    hasOnly(inspect('worker-2').prompt);
    hasOnly(lead().prompt);
    h.note('swarm', swarmNote, id);
    h.note('thread', threadNote, id);
    assert.throws(() => h.note('thread', threadNote, h.thread(id).children[0]));
    h.calls.length = 0;
    h.send(id, 'Second round');
    await h.restart();
    await h.drain();
    assert.equal(h.calls.length, 3);
    hasOnly(inspect('worker-1').prompt, swarmNote, agentNote, example.instructions, example.skills);
    hasOnly(inspect('worker-2').prompt, swarmNote);
    hasOnly(lead().prompt, swarmNote, threadNote);
    h.calls.length = 0;
    h.create('Different team', { chatMode, reviewers: [other] });
    await h.drain();
    for (const call of h.calls) hasOnly(call.prompt);
    h.checkPrivate();
  }
});

test('demo, scheduled, guarded, opted-out and context-disabled work cannot receive saved preferences', async (ctx) => {
  const h = home(ctx)();
  const profile = h.profile();
  h.note('project', projectNote);
  h.note('global', globalNote);
  h.note('agent', agentNote, profile.id);
  const phone = { guard: () => {}, requireAsk: true as const };
  assert.throws(() => h.create('Demo profile', { provider: 'demo', profile }));
  assert.throws(() => h.create('Scheduled profile', { at: 2000, profile }));
  assert.throws(() => h.create('Phone profile', { profile }, phone));
  assert.throws(() =>
    h.create(
      'Phone team',
      { chatMode: 'swarm', reviewers: [{ provider: 'claude', focus: 'Check', profile }] },
      phone,
    ),
  );
  h.create('Demo', { provider: 'demo' });
  h.create('Scheduled', { at: 2000 });
  const guarded = h.create('Phone', {}, phone);
  const omitted = h.create('Omit context', { contextChoice: 'none' });
  h.advance(1000);
  await h.drain();
  assert.equal(h.calls.length, 4);
  assert.throws(() => h.note('thread', threadNote, omitted));
  h.note('thread', threadNote, guarded);
  h.send(guarded, 'Phone follow-up', {}, phone);
  h.send(omitted, 'Still omitted');
  h.create('Queued before disabling', { profile });
  h.engine.saveProjectContext({ ...h.engine.projectContext, enabled: false });
  assert.throws(() => h.create('Unavailable', { profile }));
  h.create('Context disabled');
  await h.drain();
  assert.equal(h.calls.length, 8);
  for (const call of h.calls) hasOnly(call.prompt);
  h.checkPrivate();
});

test('scratch work omits saved text even for an isolated task queued in a project', async (ctx) => {
  const h = home(ctx)();
  const profile = h.profile();
  h.note('project', projectNote);
  h.note('global', globalNote);
  h.create('Previously queued', { profile, isolated: true });
  await h.restart({ scratchWorkspace: (id) => join(tmpdir(), id) });
  assert.equal(h.engine.personalInfo, undefined);
  assert.throws(() => h.engine.readPersonal('global'));
  assert.throws(() => h.engine.savePersonal('memory', { kind: 'clear', version: 1 }));
  assert.throws(() => h.create('Scratch specialist', { profile }));
  h.create('Scratch task');
  h.create('Isolated scratch task', { isolated: true });
  await h.drain();
  assert.equal(h.calls.length, 3);
  for (const call of h.calls) hasOnly(call.prompt);
  h.checkPrivate();
});

test('paired requests and their local follow-ups stay outside memory scopes', async (ctx) => {
  const h = home(ctx)({
    hardware: () => ({
      local: true,
      id: 'local',
      ageMs: 0,
      agents: 0,
      gpus: [],
      cpuPercent: 8,
      memoryAvailable: 12 * 1024 ** 3,
      memoryTotal: 16 * 1024 ** 3,
      diskAvailable: 80 * 1024 ** 3,
      diskTotal: 120 * 1024 ** 3,
      gpuBusy: false,
      onBattery: null,
    }),
  });
  h.note('project', projectNote);
  h.note('global', globalNote);
  for (const role of ['worker', 'sender'] as const) {
    const { id } = h.engine.beginHandoff(role, randomUUID(), {
      provider: 'codex',
      prompt: 'Review this document',
      compute: 'cpu',
      revision: 'a'.repeat(40),
    });
    await settle();
    h.engine.finishHandoff(id, 'Done', true, role === 'sender' ? 'Remote response' : undefined);
    assert.throws(() => h.note('thread', threadNote, id));
    h.send(id, 'Follow up locally');
    await h.drain();
  }
  assert.equal(h.calls.length, 3);
  for (const call of h.calls) hasOnly(call.prompt);
  h.checkPrivate();
});

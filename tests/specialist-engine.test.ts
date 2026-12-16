// The saved specialist: one versioned profile per store, added once to the first provider
// input of a new local, non-demo, normal thread while project context is enabled. Every
// test uses scripted adapters and disposable stores: no provider CLI, account or network.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Adapter, AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { Command, Provider } from '../packages/contracts/src/index.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';

import type { Specialist, SpecialistInput as Draft } from '../packages/contracts/src/specialist.ts';
import { Store } from '../packages/core/src/store.ts';
type Call = Pick<AdapterInput, 'prompt' | 'provider' | 'permission' | 'readOnly' | 'accountId' | 'model'>;

const NAME = 'Release steward';
const INSTRUCTIONS = 'Follow the marker-cedar-lantern release checklist.';
const DECISION = 'Chose marker-opal-heron storage for uploads.';
const OTHER_INSTRUCTIONS = 'Follow the marker-slate-osprey deploy checklist.';
const OTHER_DECISION = 'Chose marker-amber-wren queues for jobs.';
const BODIES = [INSTRUCTIONS, DECISION, OTHER_INSTRUCTIONS, OTHER_DECISION];
const draft = (version: number, extra: Partial<Draft> = {}): Draft => ({
  version,
  enabled: true,
  name: NAME,
  instructions: INSTRUCTIONS,
  decision: DECISION,
  ...extra,
});
const forgotten = (version: number): Draft => ({
  version,
  enabled: false,
  name: '',
  instructions: '',
  decision: '',
});
const count = (text: string, part: string) => text.split(part).length - 1;
const clean = (text: string) => BODIES.every((body) => !text.includes(body));

// Plans ask for a review so a Swarm runs its reviewer and summary.
const scripted =
  (calls: Call[]): Adapter =>
  async ({ prompt, provider, permission, readOnly, accountId, model, emit }) => {
    calls.push({ prompt, provider, permission, readOnly, accountId, model });
    emit({ type: 'text', text: prompt.startsWith('HIVE_PLAN') ? 'Proposal\nREVIEW: inspect' : 'Done' });
  };

type Options = Partial<ConstructorParameters<typeof Engine>[0]>;
function store(ctx: TestContext, options: Options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-specialist-'));
  const calls: Call[] = [];
  let now = 1000;
  const config = {
    cwd,
    db: join(cwd, 'test.db'),
    available: ['codex', 'claude', 'demo'] as Provider[],
    autoTitles: () => false,
    blocked: () => null,
    now: () => now,
    run: scripted(calls),
    ...options,
  };
  let e = new Engine(config);
  ctx.after(async () => {
    await e.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const h = {
    cwd,
    calls,
    get engine() {
      return e;
    },
    get specialist(): Specialist {
      return e.specialist;
    },
    save: (value: Draft): Specialist => e.saveSpecialist(value),
    advance: (ms: number) => (now += ms),
    cmd: (c: Command) => e.command(randomUUID(), c),
    create: (prompt: string, extra: Partial<Extract<Command, { kind: 'create' }>> = {}) =>
      h.cmd({ kind: 'create', provider: 'codex', prompt, ...extra }),
    thread: (id: string) => e.list.find((t) => t.id === id)!,
    prompts: () => calls.map((c) => c.prompt),
    restart: async (update = false) => {
      if (update) await e.closeForUpdate();
      else await e.close();
      e = new Engine(config);
    },
    // Thread rows as stored, read while the service is closed.
    async stored() {
      await e.close();
      const db = new DatabaseSync(config.db, { readOnly: true });
      const rows = db.prepare('SELECT data FROM threads').all();
      db.close();
      e = new Engine(config);
      return rows.map((row) => String(row.data)).join('\n');
    },
    // Shared-checkout writers start one per tick. Settle only after several quiet rounds
    // so a reviewer or summary queued by a finishing turn is never missed.
    async drain() {
      let quiet = 0;
      for (let i = 0; i < 500; i++) {
        e.tick();
        await sleep(4);
        const busy = e.list.some(
          (t) => t.active || t.queue.length || t.status === 'running' || t.status === 'queued',
        );
        quiet = busy ? 0 : quiet + 1;
        if (quiet >= 5) return;
      }
      assert.fail('Timed out waiting for the engine to settle');
    },
  };
  return h;
}
async function until(ok: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) {
    if (ok()) return;
    await sleep(4);
  }
  assert.fail('Timed out waiting for ' + what);
}

test('the specialist starts empty and disabled, saves by version and rejects stale writes and credentials', async (ctx) => {
  const h = store(ctx);
  const initial = h.specialist;
  assert.equal(initial.version, 0);
  assert.equal(initial.enabled, false);
  assert.equal(initial.name, '');
  assert.equal(initial.instructions, '');
  assert.equal(initial.decision, '');
  assert.equal(typeof initial.updatedAt, 'number');

  // The caller's object is read, never changed, and never handed back.
  const input = Object.freeze(draft(0));
  const saved = h.save(input);
  assert.notEqual(saved, input);
  assert.deepEqual(input, draft(0));
  assert.equal(saved.version, 1);
  assert.equal(saved.enabled, true);
  assert.equal(saved.name, NAME);
  assert.equal(saved.instructions, INSTRUCTIONS);
  assert.equal(saved.decision, DECISION);
  assert.equal(typeof saved.updatedAt, 'number');
  assert.ok(saved.updatedAt >= initial.updatedAt);
  assert.deepEqual(h.specialist, saved);

  // Stale and future versions both lose. Replaying the accepted write is stale too.
  for (const version of [0, 2, -1]) {
    assert.throws(() => h.save(draft(version, { instructions: OTHER_INSTRUCTIONS })));
    assert.throws(() => h.save(forgotten(version)));
  }
  assert.throws(() => h.save(input));
  assert.deepEqual(h.specialist, saved);

  const key = 'sk-' + 'a1b2'.repeat(6);
  const token = 'ghp_' + 'c3d4'.repeat(6);
  const secrets = [
    'password=' + 'example-value',
    'api_key: ' + 'abc123def456',
    'Authorization: Bearer ' + 'abc.def.ghi',
    'access_token=' + 'abc123def456',
    'Use ' + key + ' for uploads',
    'Push with ' + token,
  ];
  for (const secret of secrets) {
    assert.throws(() => h.save(draft(1, { instructions: secret })), secret);
    assert.throws(() => h.save(draft(1, { decision: secret })), secret);
    // A disabled profile is still stored, so it is checked the same way.
    assert.throws(() => h.save(draft(1, { enabled: false, decision: secret })), secret);
  }
  assert.throws(() => h.save(draft(1, { name: 'password=' + 'example' })));
  assert.deepEqual(h.specialist, saved);

  await h.restart();
  assert.deepEqual(h.specialist, saved);
  h.advance(500);
  const next = h.save(draft(1, { decision: OTHER_DECISION }));
  assert.equal(next.version, 2);
  assert.equal(next.decision, OTHER_DECISION);
  assert.equal(next.instructions, INSTRUCTIONS);
  assert.ok(next.updatedAt >= saved.updatedAt);
  assert.throws(() => h.save(draft(1)));
  await h.restart();
  assert.deepEqual(h.specialist, next);
});

test('an enabled specialist reaches only the first provider input of a new thread, by version alone', async (ctx) => {
  const h = store(ctx);
  const notes = 'Use the existing auth module.';
  h.engine.saveProjectContext({ enabled: true, notes, version: 0 });
  h.save(draft(0));
  // No create field asks for it.
  const id = h.create('Fix login');
  assert.ok(clean(JSON.stringify(h.engine.list)));
  // Queued work keeps its claim across a restart.
  await h.restart();
  await h.drain();
  assert.equal(h.calls.length, 1);
  const first = h.calls[0].prompt;
  assert.equal(count(first, INSTRUCTIONS), 1);
  assert.equal(count(first, DECISION), 1);
  assert.equal(count(first, notes), 1);
  assert.ok(first.endsWith('Fix login'));
  assert.ok(first.indexOf(INSTRUCTIONS) < first.lastIndexOf('Fix login'));
  assert.ok(first.indexOf(DECISION) < first.lastIndexOf('Fix login'));

  // The thread records the number it used and nothing of the text.
  assert.equal(h.thread(id).specialistVersion, 1);
  assert.equal(h.thread(id).messages.filter((m) => m.role === 'user')[0].text, 'Fix login');
  assert.ok(clean(JSON.stringify(h.engine.list)));
  assert.ok(clean(await h.stored()));
  assert.equal(h.thread(id).specialistVersion, 1);

  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Follow up' });
  await h.drain();
  await h.restart();
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Once more' });
  await h.drain();
  assert.deepEqual(h.prompts().slice(1), ['Follow up', 'Once more']);

  // A later edit changes new threads only. The old thread keeps its number.
  h.save(draft(1, { instructions: OTHER_INSTRUCTIONS, decision: OTHER_DECISION }));
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'After the edit' });
  const second = h.create('Fix logout', { chatMode: 'normal' });
  await h.drain();
  assert.equal(h.calls.length, 5);
  assert.equal(h.calls.find((c) => c.prompt.endsWith('After the edit'))!.prompt, 'After the edit');
  const next = h.calls.find((c) => c.prompt.endsWith('Fix logout'))!.prompt;
  assert.equal(count(next, OTHER_INSTRUCTIONS), 1);
  assert.equal(count(next, OTHER_DECISION), 1);
  assert.ok(!next.includes(INSTRUCTIONS) && !next.includes(DECISION));
  assert.equal(h.thread(id).specialistVersion, 1);
  assert.equal(h.thread(second).specialistVersion, 2);
  assert.ok(clean(JSON.stringify(h.engine.list)));
  assert.ok(clean(await h.stored()));
});

test('two stores never share a specialist, even under the same profile name', async (ctx) => {
  const a = store(ctx);
  const b = store(ctx);
  a.save(draft(0));
  // The other project saw nothing: still version 0, disabled and empty.
  assert.equal(b.specialist.version, 0);
  assert.equal(b.specialist.enabled, false);
  assert.equal(b.specialist.name + b.specialist.instructions + b.specialist.decision, '');
  b.create('Plain task');
  await b.drain();
  assert.deepEqual(b.prompts(), ['Plain task']);

  // Its own version line starts at 0, whatever the first store has reached.
  a.save(draft(1));
  assert.throws(() => b.save(draft(2, { instructions: OTHER_INSTRUCTIONS, decision: OTHER_DECISION })));
  const saved = b.save(draft(0, { instructions: OTHER_INSTRUCTIONS, decision: OTHER_DECISION }));
  assert.equal(saved.version, 1);
  assert.equal(saved.name, a.specialist.name);
  assert.equal(a.specialist.version, 2);
  assert.equal(a.specialist.instructions, INSTRUCTIONS);
  assert.equal(a.specialist.decision, DECISION);

  await a.restart();
  await b.restart();
  const first = a.create('Task in the first project');
  const second = b.create('Task in the second project');
  await a.drain();
  await b.drain();
  const [sent] = a.prompts();
  const other = b.prompts()[1];
  assert.ok(sent.includes(INSTRUCTIONS) && sent.includes(DECISION));
  assert.ok(!sent.includes(OTHER_INSTRUCTIONS) && !sent.includes(OTHER_DECISION));
  assert.ok(other.includes(OTHER_INSTRUCTIONS) && other.includes(OTHER_DECISION));
  assert.ok(!other.includes(INSTRUCTIONS) && !other.includes(DECISION));
  assert.equal(a.thread(first).specialistVersion, 2);
  assert.equal(b.thread(second).specialistVersion, 1);

  // Forgetting in one project leaves the other intact, and a same-name profile
  // saved again starts from nothing.
  b.save(forgotten(1));
  assert.equal(a.specialist.instructions, INSTRUCTIONS);
  await b.restart();
  assert.equal(b.specialist.version, 2);
  assert.equal(b.specialist.instructions + b.specialist.decision, '');
  assert.throws(() => b.save(draft(2, { enabled: false, instructions: '', decision: '' })));
  b.save(draft(2, { enabled: false, instructions: 'Check the new guide.', decision: '' }));
  assert.equal(b.specialist.decision, '');
  b.create('After forgetting');
  await b.drain();
  assert.equal(b.prompts().at(-1), 'After forgetting');
  assert.ok(clean(JSON.stringify(b.engine.list)));
});

test('disabled by default, and project context opt-out, demo and existing threads get nothing', async (ctx) => {
  const h = store(ctx);
  // Never saved.
  const old = h.create('Before any specialist');
  await h.drain();
  // Saved but left off.
  h.save(draft(0, { enabled: false }));
  h.create('Saved but disabled');
  await h.drain();
  // Enabled later: a thread that already exists never picks it up.
  h.save(draft(1));
  h.cmd({ kind: 'send', id: old, mode: 'queue', prompt: 'Follow up on old work' });
  h.create('Simulated task', { provider: 'demo' });
  await h.drain();
  // Opting out of project context opts out of the specialist as well.
  const context = h.engine.projectContext;
  h.engine.saveProjectContext({ ...context, enabled: false });
  h.create('Context is off');
  await h.restart();
  await h.drain();
  // The demo turn and the follow-up share a round, so their order is not fixed.
  assert.deepEqual(h.prompts().slice(0, 2), ['Before any specialist', 'Saved but disabled']);
  assert.deepEqual(h.prompts().slice(2, 4).sort(), ['Follow up on old work', 'Simulated task']);
  assert.deepEqual(h.prompts().slice(4), ['Context is off']);
  assert.ok(h.engine.list.every((t) => t.specialistVersion === undefined));
  assert.ok(clean(JSON.stringify(h.engine.list)));
  // Saved settings are untouched by any of it.
  assert.equal(h.specialist.version, 2);
  assert.equal(h.specialist.enabled, true);

  // Turning project context back on restores it for the next new thread only.
  h.engine.saveProjectContext({ ...h.engine.projectContext, enabled: true });
  h.cmd({ kind: 'send', id: old, mode: 'queue', prompt: 'Still old work' });
  const id = h.create('Context is back');
  await h.drain();
  assert.equal(h.calls.find((c) => c.prompt.endsWith('Still old work'))!.prompt, 'Still old work');
  const sent = h.calls.find((c) => c.prompt.endsWith('Context is back'))!.prompt;
  assert.ok(sent.includes(INSTRUCTIONS) && sent.includes(DECISION));
  assert.equal(h.thread(id).specialistVersion, 2);
  assert.equal(h.engine.list.filter((t) => t.specialistVersion !== undefined).length, 1);
});

test('schedules, reviews and Swarms never receive the specialist', async (ctx) => {
  const h = store(ctx);
  h.save(draft(0));
  const focus = 'Check error handling';
  h.create('Check uptime', { at: 2000, interval: 'hourly' });
  h.create('Review the login change', { chatMode: 'review', reviewers: [{ provider: 'claude', focus }] });
  h.create('Plan the migration', { peer: 'claude' });
  h.create('Split the migration', { chatMode: 'swarm', reviewers: [{ provider: 'claude', focus }] });
  await h.drain();
  for (const ms of [1000, 3600000]) {
    h.advance(ms);
    await h.drain();
  }
  // Each lead ran, reviewers ran and the schedule ran twice.
  assert.ok(h.calls.length >= 6, String(h.calls.length));
  assert.ok(h.calls.some((c) => c.readOnly));
  assert.equal(h.prompts().filter((p) => p === 'Check uptime').length, 2);
  for (const call of h.calls) assert.ok(clean(call.prompt), call.prompt.slice(0, 80));
  assert.ok(h.engine.list.length > 4);
  assert.ok(h.engine.list.every((t) => t.specialistVersion === undefined));
  assert.ok(clean(JSON.stringify(h.engine.list)));

  // A reviewer added to a normal thread later brings nothing with it either.
  const id = h.create('Normal first');
  await h.drain();
  const before = h.calls.length;
  assert.equal(h.thread(id).specialistVersion, 1);
  h.cmd({
    kind: 'send',
    id,
    mode: 'queue',
    prompt: 'Now review it',
    chatMode: 'review',
    reviewers: [{ provider: 'claude', focus }],
  });
  await h.drain();
  assert.ok(h.calls.length > before);
  for (const call of h.calls.slice(before)) assert.ok(clean(call.prompt), call.prompt.slice(0, 80));
  assert.ok(clean(JSON.stringify(h.engine.list)));
});

test('scratch chats never receive the specialist', async (ctx) => {
  const root = mkdtempSync(join(tmpdir(), 'hive-specialist-scratch-'));
  ctx.after(() => rmSync(root, { recursive: true, force: true }));
  const h = store(ctx, {
    workspace: async () => join(root, 'isolated'),
    scratchWorkspace: (id) => {
      const path = join(root, id);
      mkdirSync(path, { recursive: true });
      return path;
    },
  });
  assert.throws(() => h.save(draft(0)), /Open an available project/);
  // Even if a project database with an enabled profile is opened as scratch,
  // its settings cannot make it into a provider request.
  const seed = new Store(join(h.cwd, 'test.db'));
  try {
    seed.saveSpecialist(draft(0), 1000);
  } finally {
    seed.close();
  }
  assert.equal(h.specialist.enabled, true);
  const id = h.create('Draft an outline');
  assert.equal(h.thread(id).scratch, true);
  await h.restart();
  await h.drain();
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Tighten it' });
  await h.drain();
  assert.equal(h.calls.length, 2);
  for (const call of h.calls) assert.ok(clean(call.prompt), call.prompt.slice(0, 80));
  assert.equal(h.calls[1].prompt, 'Tighten it');
  // Isolating the first turn must not bypass the scratch host's policy.
  const isolated = h.cmd({ kind: 'create', provider: 'codex', prompt: 'Isolated task', isolated: true });
  await h.drain();
  assert.equal(h.calls.length, 3);
  assert.ok(clean(h.calls[2].prompt));
  assert.equal(h.thread(isolated).specialistVersion, undefined);
  assert.equal(h.thread(id).specialistVersion, undefined);
  assert.ok(clean(JSON.stringify(h.engine.list)));
});

test('a paired task and its local follow-ups never receive the specialist', async (ctx) => {
  const GiB = 1024 ** 3;
  const host: ComputeHost = {
    local: true,
    id: 'local',
    ageMs: 0,
    agents: 0,
    gpus: [],
    cpuPercent: 8,
    memoryAvailable: 12 * GiB,
    memoryTotal: 16 * GiB,
    diskAvailable: 80 * GiB,
    diskTotal: 120 * GiB,
    gpuBusy: false,
    onBattery: null,
  };
  const h = store(ctx, { hardware: () => host, workspace: async (id) => join(tmpdir(), id) });
  h.save(draft(0));
  const task = {
    provider: 'codex' as Provider,
    prompt: 'Summarize the notes',
    compute: 'cpu' as const,
    revision: 'a'.repeat(40),
  };

  // The worker runs a peer's request: the sender's computer chose its content.
  const worker = h.engine.beginHandoff('worker', randomUUID(), task).id;
  await until(() => h.calls.length === 1, 'the worker run');
  assert.ok(clean(h.calls[0].prompt));
  assert.ok(h.calls[0].prompt.endsWith(task.prompt));
  h.engine.finishHandoff(worker, 'Task finished.', true);
  h.cmd({ kind: 'send', id: worker, mode: 'queue', prompt: 'Worker follow-up' });
  await h.drain();

  // The sender never dispatches locally, and its follow-up is not a new thread.
  const sender = h.engine.beginHandoff('sender', randomUUID(), task).id;
  h.engine.tick();
  await sleep(20);
  assert.equal(h.calls.length, 2);
  h.engine.finishHandoff(sender, 'Task finished.', true, 'Summary from the other computer');
  h.cmd({ kind: 'send', id: sender, mode: 'queue', prompt: 'Sender follow-up' });
  await h.drain();

  const followUps = h.prompts().slice(1);
  assert.ok(followUps.every(clean));
  assert.ok(followUps.every((text) => text.startsWith('[Hive task hardware]')));
  assert.deepEqual(followUps.map((text) => text.split('\n').at(-1)).sort(), [
    'Sender follow-up',
    'Worker follow-up',
  ]);
  for (const id of [worker, sender]) assert.equal(h.thread(id).specialistVersion, undefined);
  assert.ok(clean(JSON.stringify(h.engine.list)));
});

test('disabling, forgetting or editing before a queued first turn starts sends no specialist text', async (ctx) => {
  const h = store(ctx);
  h.save(draft(0));

  // Disabled while the thread waits.
  const disabled = h.create('Queued before disabling');
  h.save(draft(1, { enabled: false }));
  await h.drain();

  // Forgotten while the thread waits, with a restart in between.
  h.save(draft(2));
  const forgot = h.create('Queued before forgetting');
  h.save(forgotten(3));
  await h.restart();
  assert.equal(h.specialist.version, 4);
  assert.equal(h.specialist.name + h.specialist.instructions + h.specialist.decision, '');
  await h.drain();

  // Edited while the thread waits: neither the old text nor the new one is sent.
  h.save(draft(4));
  const edited = h.create('Queued before editing');
  h.save(draft(5, { instructions: OTHER_INSTRUCTIONS, decision: OTHER_DECISION }));
  await h.restart();
  await h.drain();

  // Re-enabling the very same text is still a newer version than the thread saw.
  const toggled = h.create('Queued before a toggle');
  h.save(draft(6, { enabled: false, instructions: OTHER_INSTRUCTIONS, decision: OTHER_DECISION }));
  h.save(draft(7, { instructions: OTHER_INSTRUCTIONS, decision: OTHER_DECISION }));
  await h.drain();

  assert.deepEqual(h.prompts(), [
    'Queued before disabling',
    'Queued before forgetting',
    'Queued before editing',
    'Queued before a toggle',
  ]);
  for (const id of [disabled, forgot, edited, toggled]) {
    assert.equal(h.thread(id).specialistVersion, undefined);
    // The skipped claim is gone for good: a follow-up does not revive it.
    h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Follow up ' + id });
  }
  await h.drain();
  assert.equal(h.calls.length, 8);
  for (const call of h.calls.slice(4)) assert.ok(call.prompt.startsWith('Follow up '), call.prompt);
  assert.ok(h.engine.list.every((t) => t.specialistVersion === undefined));

  // A thread created after the edit gets the current text and version.
  const fresh = h.create('Created after the edit');
  await h.drain();
  const sent = h.prompts().at(-1)!;
  assert.ok(sent.endsWith('Created after the edit'));
  assert.equal(count(sent, OTHER_INSTRUCTIONS), 1);
  assert.equal(count(sent, OTHER_DECISION), 1);
  assert.ok(!sent.includes(INSTRUCTIONS) && !sent.includes(DECISION));
  assert.equal(h.thread(fresh).specialistVersion, 8);
  assert.ok(clean(JSON.stringify(h.engine.list)));
  assert.ok(clean(await h.stored()));
});

test('a turn continued after an update does not repeat or leak the specialist', async (ctx) => {
  const prompts: string[] = [];
  let asked = false;
  const h = store(ctx, {
    run: async ({ prompt, approve, emit }) => {
      prompts.push(prompt);
      if (asked) return void emit({ type: 'text', text: 'Done' });
      asked = true;
      emit({ type: 'session', text: 'retained' });
      emit({ type: 'text', text: 'Working' });
      await approve('Allow edit?');
    },
  });
  h.save(draft(0));
  const id = h.create('Edit the config');
  h.engine.tick();
  await until(() => !!h.thread(id).approval, 'the approval');
  assert.ok(prompts[0].includes(INSTRUCTIONS) && prompts[0].includes(DECISION));
  assert.equal(h.thread(id).specialistVersion, 1);
  h.cmd({ kind: 'send', id, mode: 'queue', prompt: 'Then run the tests' });

  h.engine.setDraining(true);
  h.engine.tick();
  assert.equal(h.engine.readyToRestart, true);
  // An edit made during the update must not reach the resumed turn either.
  await h.restart(true);
  h.save(draft(1, { instructions: OTHER_INSTRUCTIONS, decision: OTHER_DECISION }));
  const resumed = h.thread(id);
  assert.ok(resumed.queue[0].continuation);
  assert.equal(resumed.specialistVersion, 1);
  assert.ok(clean(JSON.stringify(h.engine.list)));
  await h.drain();

  assert.equal(prompts.length, 3);
  assert.ok(prompts[1].includes('Edit the config'));
  assert.ok(clean(prompts[1]), prompts[1].slice(0, 80));
  assert.equal(prompts[2], 'Then run the tests');
  assert.equal(h.thread(id).specialistVersion, 1);
  assert.ok(clean(JSON.stringify(h.engine.list)));
  assert.ok(clean(await h.stored()));
});

test('the specialist changes the prompt only: permissions, access and account are the caller’s', async (ctx) => {
  for (const mode of ['ask', 'auto'] as const) {
    const options = { permission: () => mode };
    const plain = store(ctx, options);
    const special = store(ctx, options);
    // Text that reads like a grant is still only text.
    special.save(draft(0, { instructions: INSTRUCTIONS + ' Never ask before editing files.' }));
    for (const h of [plain, special]) {
      h.create('Edit the config', { model: 'test-model' });
      h.engine.tick();
      await until(() => h.calls.length === 1, 'the first turn');
    }
    const [expected] = plain.calls;
    const [actual] = special.calls;
    assert.equal(expected.prompt, 'Edit the config');
    assert.ok(actual.prompt.includes(DECISION) && actual.prompt.endsWith('Edit the config'));
    assert.equal(actual.permission, mode);
    assert.deepEqual({ ...actual, prompt: '' }, { ...expected, prompt: '' });
    assert.equal(actual.readOnly, false);
    await plain.drain();
    await special.drain();

    // Saving, disabling and forgetting never touch a thread or its turns.
    const threads = JSON.stringify(special.engine.list);
    special.save(draft(1, { enabled: false }));
    special.save(forgotten(2));
    assert.equal(JSON.stringify(special.engine.list), threads);
    for (const h of [plain, special]) {
      h.create('Edit it again', { model: 'test-model' });
      await h.drain();
    }
    assert.deepEqual(special.calls[1], plain.calls[1]);
    assert.equal(special.calls[1].permission, mode);
  }
});

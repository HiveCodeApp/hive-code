// A paired task whose service died mid-flight. Each test begins a handoff the way the
// authenticated task service does, closes the Engine without the service ever finishing
// the handoff, then opens a new Engine on the same database. A scripted adapter stands
// in for the demo provider: no provider CLI, account or network is involved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Adapter } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { Command, Provider, Thread } from '../packages/contracts/src/index.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';

const GiB = 1024 ** 3;
const PROMPT = 'Summarize the notes for marker-zebra-quartz';
const QUESTION = 'Run the migration for marker-amber-falcon?';
const INTERRUPTED = 'Machine connection interrupted.';
const CANCELLED = 'Approval cancelled when the machine connection ended.';
const USED = /already used/;
const task = { provider: 'demo' as Provider, prompt: PROMPT, compute: 'auto' as const };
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

async function until(ok: () => boolean, what: string) {
  for (let i = 0; i < 500; i++) {
    if (ok()) return;
    await sleep(4);
  }
  assert.fail('Timed out waiting for ' + what);
}

type Script = { calls: number; aborted: number; edits: number; answers: boolean[] };
/** Runs until aborted. A prompt that mentions approval asks once first. */
function scripted(seen: Script): Adapter {
  return async ({ prompt, approve, emit, signal }) => {
    seen.calls++;
    emit({ type: 'text', text: 'partial' });
    if (prompt.includes('approval')) {
      const yes = await approve(QUESTION);
      seen.answers.push(yes);
      if (yes) seen.edits++;
    }
    if (!signal.aborted)
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    seen.aborted++;
    signal.throwIfAborted();
  };
}

function harness(ctx: { after: (fn: () => Promise<void>) => void }) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-task-recovery-'));
  const seen: Script = { calls: 0, aborted: 0, edits: 0, answers: [] };
  const config = {
    cwd,
    db: join(cwd, 'test.db'),
    available: ['demo'] as Provider[],
    autoTitles: () => false,
    hardware: () => host,
    run: scripted(seen),
    blocked: () => null,
    now: () => 1000,
  };
  let e = new Engine(config);
  ctx.after(async () => {
    await e.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  return {
    seen,
    get engine() {
      return e;
    },
    thread: (id: string) => e.list.find((t) => t.id === id)!,
    cmd: (c: Command) => e.command(randomUUID(), c),
    /** The service never calls finishHandoff: the engine just goes away and comes back. */
    restart: async () => {
      await e.close();
      e = new Engine(config);
    },
  };
}
type Harness = ReturnType<typeof harness>;
const system = (t: Thread, start: string) =>
  t.messages.filter((m) => m.role === 'system' && m.text.startsWith(start));

/** Recovered state shared by both roles: a closed record with nothing left to run. */
function assertInterrupted(t: Thread, transfer: string) {
  assert.equal(t.status, 'interrupted');
  assert.equal(t.handoff, undefined);
  assert.equal(t.transferId, transfer);
  assert.equal(t.active, undefined);
  assert.equal(t.approval, undefined);
  assert.equal(t.canSteer, undefined);
  assert.equal(t.lastFailed, undefined);
  assert.equal(t.reason, undefined);
  assert.deepEqual(t.queue, []);
  const [notice, ...extra] = system(t, INTERRUPTED);
  assert.equal(extra.length, 0);
  assert.match(notice.text, /partial work/);
  assert.equal(t.messages.at(-1), notice);
}

/** Ticks and waits: nothing may be dispatched, retried or changed on its own. */
async function assertQuiet(h: Harness, id: string, calls: number) {
  const before = structuredClone(h.thread(id));
  const revision = h.engine.revision;
  h.engine.tick();
  await sleep(30);
  h.engine.tick();
  assert.equal(h.seen.calls, calls);
  assert.deepEqual(h.thread(id), before);
  assert.equal(h.engine.revision, revision);
  assert.ok(h.engine.list.every((t) => !t.queue.length && !t.active && t.status !== 'queued'));
  assert.throws(() => h.cmd({ kind: 'retry', id }), /Cannot retry/);
  assert.deepEqual(h.thread(id), before);
}

function assertUsed(h: Harness, transfer: string) {
  const threads = h.engine.list.length,
    revision = h.engine.revision,
    calls = h.seen.calls;
  for (const role of ['sender', 'worker'] as const)
    assert.throws(() => h.engine.beginHandoff(role, transfer, task), USED);
  assert.equal(h.engine.list.length, threads);
  assert.equal(h.engine.revision, revision);
  assert.equal(h.seen.calls, calls);
}

test('a sender handoff cut off by a restart is recovered as interrupted', async (ctx) => {
  const h = harness(ctx);
  const transfer = randomUUID();
  const id = h.engine.beginHandoff('sender', transfer, task).id;
  let t = h.thread(id);
  assert.equal(t.status, 'running');
  assert.equal(t.handoff, 'sender');
  // A sender is a record only: no local queue item and no provider run.
  assert.deepEqual(t.queue, []);
  assert.equal(t.active, undefined);
  assert.equal(h.seen.calls, 0);
  assert.throws(() => h.cmd({ kind: 'retry', id }), /Wait for the paired task/);
  assertUsed(h, transfer);

  await h.restart();
  t = h.thread(id);
  assertInterrupted(t, transfer);
  assert.equal(t.messages.filter((m) => m.role === 'user' && m.text === PROMPT).length, 1);
  assert.equal(t.messages.filter((m) => m.role === 'assistant').length, 0);
  // The task is never run locally in the worker's place.
  await assertQuiet(h, id, 0);
});

test('a worker handoff cut off mid-run is recovered as interrupted and never re-run', async (ctx) => {
  const h = harness(ctx);
  const transfer = randomUUID();
  const id = h.engine.beginHandoff('worker', transfer, task).id;
  let t = h.thread(id);
  assert.equal(t.handoff, 'worker');
  assert.equal(t.status, 'running');
  assert.equal(t.active?.prompt, PROMPT);
  assert.deepEqual(t.queue, []);
  await until(() => h.seen.calls === 1, 'the worker run');
  assertUsed(h, transfer);

  await h.restart();
  // Closing aborted the one run. Nothing replaced it.
  assert.equal(h.seen.aborted, 1);
  t = h.thread(id);
  assertInterrupted(t, transfer);
  assert.equal(system(t, 'Service interrupted.').length, 0);
  // The peer's request is shown once, as history. It is not kept as a turn to retry.
  assert.equal(t.messages.filter((m) => m.role === 'user' && m.text === PROMPT).length, 1);
  assert.equal(t.messages.filter((m) => m.role === 'user').length, 1);
  await assertQuiet(h, id, 1);
  assert.equal(h.seen.aborted, 1);
});

test('a worker approval pending at the restart is cancelled, never answered', async (ctx) => {
  const h = harness(ctx);
  const transfer = randomUUID();
  const id = h.engine.beginHandoff('worker', transfer, { ...task, prompt: PROMPT + ' with approval' }).id;
  await until(() => h.thread(id).status === 'approval', 'the approval');
  const approval = h.thread(id).approval!;
  assert.equal(approval.text, QUESTION);
  assert.equal(h.thread(id).handoff, 'worker');

  await h.restart();
  // The dying process saw a refusal, not consent.
  assert.deepEqual(h.seen.answers, [false]);
  const t = h.thread(id);
  assertInterrupted(t, transfer);
  const [cancelled, ...extra] = system(t, CANCELLED);
  assert.equal(extra.length, 0);
  assert.ok(t.messages.indexOf(cancelled) < t.messages.indexOf(system(t, INTERRUPTED)[0]));
  assert.ok(t.messages.every((m) => !m.text.includes(approval.id)));
  assert.equal(system(t, 'Approved once.').length, 0);

  // The old request can no longer be answered either way, and answering starts nothing.
  const before = structuredClone(t);
  for (const accept of [true, false]) {
    const key = randomUUID(),
      decide: Command = { kind: 'decide', id, approval: approval.id, accept };
    assert.throws(() => h.engine.command(key, decide), /Decision expired/);
    assert.throws(() => h.engine.command(key, decide), /Decision expired/);
  }
  assert.deepEqual(h.thread(id), before);
  await assertQuiet(h, id, 1);
  assert.equal(h.seen.edits, 0);
  assert.deepEqual(h.seen.answers, [false]);
});

test('a transfer ID stays spent across restarts, for either role', async (ctx) => {
  const h = harness(ctx);
  const sent = randomUUID(),
    worked = randomUUID();
  const sender = h.engine.beginHandoff('sender', sent, task).id;
  const worker = h.engine.beginHandoff('worker', worked, task).id;
  await until(() => h.seen.calls === 1, 'the worker run');

  for (let i = 0; i < 2; i++) {
    await h.restart();
    assertUsed(h, sent);
    assertUsed(h, worked);
    assert.deepEqual(h.engine.list.map((t) => t.id).sort(), [sender, worker].sort());
    assertInterrupted(h.thread(sender), sent);
    assertInterrupted(h.thread(worker), worked);
  }
  assert.equal(h.seen.calls, 1);

  // A grant that was never used still works, once.
  const fresh = randomUUID();
  const next = h.engine.beginHandoff('sender', fresh, task).id;
  assert.notEqual(next, sender);
  assert.equal(h.thread(next).status, 'running');
  assertUsed(h, fresh);
  assert.equal(h.thread(sender).status, 'interrupted');
  assert.equal(h.seen.calls, 1);
});

test('a second restart records nothing new for a recovered handoff', async (ctx) => {
  const h = harness(ctx);
  const sent = randomUUID(),
    worked = randomUUID();
  const sender = h.engine.beginHandoff('sender', sent, task).id;
  const worker = h.engine.beginHandoff('worker', worked, { ...task, prompt: PROMPT + ' with approval' }).id;
  await until(() => h.thread(worker).status === 'approval', 'the approval');
  await h.restart();
  const first = structuredClone([h.thread(sender), h.thread(worker)]);
  const revision = h.engine.revision;

  for (let i = 0; i < 2; i++) {
    await h.restart();
    h.engine.tick();
    await sleep(20);
    assert.deepEqual([h.thread(sender), h.thread(worker)], first);
    assert.equal(h.engine.revision, revision);
    assert.equal(system(h.thread(worker), CANCELLED).length, 1);
  }
  assert.equal(h.seen.calls, 1);
  assert.equal(h.seen.edits, 0);
});

test('a handoff the service finished is left alone by a restart, with its ID still spent', async (ctx) => {
  const h = harness(ctx);
  const transfer = randomUUID();
  const id = h.engine.beginHandoff('sender', transfer, task).id;
  h.engine.finishHandoff(id, 'Task finished on the paired computer.', true, 'Finished marker-amber-falcon');
  // Compare what is stored: keys that are undefined in memory are absent after a reload.
  const done = JSON.parse(JSON.stringify(h.thread(id))) as Thread;
  assert.equal(done.status, 'idle');

  await h.restart();
  assert.deepEqual(h.thread(id), done);
  assert.equal(system(h.thread(id), INTERRUPTED).length, 0);
  assertUsed(h, transfer);
  assert.equal(h.seen.calls, 0);
});

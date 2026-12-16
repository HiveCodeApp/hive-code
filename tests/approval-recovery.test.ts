import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { demo, type Adapter } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { Command, Provider, Thread } from '../packages/contracts/src/index.ts';
import type { Permission } from '../packages/providers/src/types.ts';

const QUESTION = 'Allow a simulated edit in the demo workspace?';
const EXPIRED = 'Expired approval request';
const INTERRUPTED = 'Service interrupted.';
const create = (prompt: string): Command => ({ kind: 'create', prompt, provider: 'demo' });

async function until(ok: () => boolean) {
  for (let i = 0; i < 250; i++) {
    if (ok()) return;
    await sleep(4);
  }
  assert.fail('Timed out');
}
function harness(
  ctx: { after: (fn: () => Promise<void>) => void },
  run: Adapter = demo(1),
  permission?: () => Permission,
) {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-approval-recovery-'));
  const config = {
    cwd,
    db: join(cwd, 'test.db'),
    available: ['demo', 'claude'] as Provider[],
    permission,
    run,
    blocked: (n: number) => (n ? 'slot full' : null),
    now: () => 1000,
  };
  let e = new Engine(config);
  ctx.after(async () => {
    await e.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  return {
    get engine() {
      return e;
    },
    thread: (id: string) => e.list.find((t) => t.id === id)!,
    cmd: (c: Command) => e.command(randomUUID(), c),
    restart: async (updating = false) => {
      if (updating) {
        e.setDraining(true);
        await e.closeForUpdate();
      } else await e.close();
      e = new Engine(config);
    },
  };
}
const system = (t: Thread, start: string) =>
  t.messages.filter((m) => m.role === 'system' && m.text.startsWith(start));

// Start a turn that stops at the demo approval, then restart underneath it.
async function interruptAtApproval(h: ReturnType<typeof harness>) {
  const id = h.cmd(create('/approval'));
  h.engine.tick();
  const pending = h.thread(id);
  assert.equal(pending.status, 'approval');
  assert.equal(pending.approval?.text, QUESTION);
  const approval = pending.approval!.id;
  await h.restart();
  return { id, approval };
}

test('a pending approval survives a restart only as a redacted historical system message', async (ctx) => {
  const secret = 'sk-' + 'a'.repeat(24);
  let calls = 0;
  const h = harness(ctx, async ({ approve, signal }) => {
    calls++;
    await approve(
      'Run the deploy script?\npassword=hunter2hunter2 with ' + secret + '\u202e' + 'x'.repeat(900),
    );
    signal.throwIfAborted();
  });
  const id = h.cmd(create('deploy'));
  h.engine.tick();
  const approval = h.thread(id).approval!.id;
  await h.restart();

  const t = h.thread(id);
  assert.equal(t.status, 'interrupted');
  assert.equal(t.approval, undefined);
  assert.equal(t.active, undefined);
  assert.equal(t.canSteer, undefined);
  assert.equal(t.lastFailed?.prompt, 'deploy');

  const [record, ...extra] = system(t, EXPIRED);
  assert.equal(extra.length, 0);
  assert.match(record.text, /Run the deploy script\?/);
  assert.match(record.text, /neither approved nor denied/);
  assert.match(record.text, /can no longer be answered/);
  assert.match(record.text, /Inspect the project for partial work before retrying/);
  // Safe details only: secrets, control characters, the request ID and unbounded text stay out.
  assert.ok(!record.text.includes(secret));
  assert.ok(!record.text.includes('hunter2'));
  assert.ok(!record.text.includes(approval));
  assert.ok(!/[\p{Cc}\p{Cf}]/u.test(record.text));
  assert.ok(record.text.length < 800);
  // The record precedes the interruption notice and is the only trace of the request.
  const [notice] = system(t, INTERRUPTED);
  assert.ok(t.messages.indexOf(record) < t.messages.indexOf(notice));
  assert.equal(system(t, INTERRUPTED).length, 1);

  // Nothing is dispatched or answered on the provider's behalf after recovery.
  h.engine.tick();
  await sleep(20);
  assert.equal(calls, 1);
  assert.equal(h.thread(id).status, 'interrupted');
});

test('recovery leaves the turn retryable without resurrecting the request', async (ctx) => {
  let edits = 0;
  const h = harness(
    ctx,
    demo(1, () => {
      edits++;
    }),
  );
  const { id } = await interruptAtApproval(h);
  const t = h.thread(id);
  assert.equal(t.status, 'interrupted');
  assert.equal(t.approval, undefined);
  assert.equal(t.lastFailed?.prompt, '/approval');
  assert.deepEqual(t.queue, []);
  assert.equal(system(t, EXPIRED).length, 1);
  assert.ok(system(t, EXPIRED)[0].text.includes(QUESTION));
  h.engine.tick();
  await sleep(20);
  assert.equal(h.thread(id).status, 'interrupted');
  assert.equal(edits, 0);
});

test('a stale answer to a recovered approval is rejected and has no effect', async (ctx) => {
  let edits = 0;
  const h = harness(
    ctx,
    demo(1, () => {
      edits++;
    }),
  );
  const { id, approval } = await interruptAtApproval(h);
  const before = structuredClone(h.thread(id));
  for (const accept of [true, false]) {
    const key = randomUUID(),
      decide: Command = { kind: 'decide', id, approval, accept };
    assert.throws(() => h.engine.command(key, decide), /Decision expired/);
    // A rejected answer leaves no receipt, so repeating the request cannot succeed either.
    assert.throws(() => h.engine.command(key, decide), /Decision expired/);
  }
  h.engine.tick();
  await sleep(20);
  assert.deepEqual(h.thread(id), before);
  assert.equal(edits, 0);
});

test('a second restart records nothing new and still rejects the old answer', async (ctx) => {
  let edits = 0;
  const h = harness(
    ctx,
    demo(1, () => {
      edits++;
    }),
  );
  const { id, approval } = await interruptAtApproval(h);
  const first = structuredClone(h.thread(id));
  const revision = h.engine.revision;
  for (let i = 0; i < 2; i++) {
    await h.restart();
    h.engine.tick();
    assert.deepEqual(h.thread(id), first);
    assert.equal(h.engine.revision, revision);
    assert.equal(system(h.thread(id), EXPIRED).length, 1);
    assert.equal(system(h.thread(id), INTERRUPTED).length, 1);
    assert.throws(() => h.cmd({ kind: 'decide', id, approval, accept: true }), /Decision expired/);
  }
  assert.equal(edits, 0);
});

test('a manual retry asks a fresh question and applies its decision exactly once', async (ctx) => {
  let edits = 0;
  const h = harness(
    ctx,
    demo(1, () => {
      edits++;
    }),
  );
  const { id, approval: stale } = await interruptAtApproval(h);
  const retryKey = randomUUID(),
    retry: Command = { kind: 'retry', id };
  h.engine.command(retryKey, retry);
  assert.equal(h.thread(id).status, 'queued');
  h.engine.tick();
  const t = h.thread(id);
  assert.equal(t.status, 'approval');
  assert.equal(t.approval?.text, QUESTION);
  assert.notEqual(t.approval!.id, stale);
  // The old request still cannot answer the new question.
  assert.throws(() => h.cmd({ kind: 'decide', id, approval: stale, accept: true }), /Decision expired/);
  assert.equal(t.status, 'approval');
  assert.equal(edits, 0);

  const fresh = t.approval!.id;
  h.cmd({ kind: 'decide', id, approval: fresh, accept: true });
  assert.throws(() => h.cmd({ kind: 'decide', id, approval: fresh, accept: true }), /Decision expired/);
  await until(() => t.status === 'idle');
  assert.equal(edits, 1);
  // History keeps the expired request next to the new decision.
  assert.equal(system(t, EXPIRED).length, 1);
  assert.equal(system(t, 'Approved once.').length, 1);

  // Replaying the retry request, before or after another restart, starts nothing.
  assert.equal(h.engine.command(retryKey, retry), id);
  await h.restart();
  assert.equal(h.engine.command(retryKey, retry), id);
  h.engine.tick();
  await sleep(20);
  assert.equal(h.thread(id).status, 'idle');
  assert.equal(system(h.thread(id), EXPIRED).length, 1);
  assert.equal(system(h.thread(id), INTERRUPTED).length, 1);
  assert.throws(() => h.cmd({ kind: 'retry', id }), /Cannot retry/);
  assert.equal(edits, 1);
});

for (const initial of ['ask', 'auto'] as const) {
  const mandatory = initial === 'auto';
  const scenario = mandatory ? 'a mandatory approval in Auto' : 'an ordinary edit in Ask';
  test('a crash during ' + scenario + ' forces Ask on retry despite an Auto default', async (ctx) => {
    let mode: Permission = initial;
    const observed: [Permission | undefined, Permission | undefined][] = [];
    let edits = 0;
    const h = harness(
      ctx,
      async ({ permission, currentPermission, approve, signal }) => {
        const live = currentPermission?.() ?? permission;
        observed.push([permission, live]);
        // A routine edit would run immediately in Auto. A mandatory request
        // asks even in Auto, so also check both modes seen by the adapter.
        if (mandatory || live !== 'auto') {
          if (!(await approve('Apply this edit?', undefined, () => !mandatory))) return;
        }
        signal.throwIfAborted();
        edits++;
      },
      () => mode,
    );
    const id = h.cmd({ kind: 'create', provider: 'claude', accountId: randomUUID(), prompt: 'Edit README' });
    h.engine.tick();
    await until(() => !!h.thread(id).approval);
    const stale = h.thread(id).approval!.id;
    assert.deepEqual(observed, [[initial, initial]]);

    // A second window may have switched the machine to Auto before the crash.
    mode = 'auto';
    await h.restart();
    assert.equal(h.thread(id).status, 'interrupted');
    assert.equal(h.thread(id).approval, undefined);
    assert.equal(edits, 0);
    h.cmd({ kind: 'retry', id });
    // The queued restriction must also survive a restart before admission.
    await h.restart();
    h.engine.tick();
    await until(() => observed.length === 2);
    assert.deepEqual(observed[1], ['ask', 'ask']);
    const fresh = h.thread(id).approval?.id;
    assert.ok(fresh && fresh !== stale);
    assert.throws(() => h.cmd({ kind: 'decide', id, approval: stale, accept: true }), /Decision expired/);
    assert.equal(h.thread(id).approval?.id, fresh);
    assert.equal(edits, 0);

    h.cmd({ kind: 'decide', id, approval: fresh, accept: true });
    await until(() => h.thread(id).status === 'idle');
    assert.equal(edits, 1);
    assert.equal(system(h.thread(id), EXPIRED).length, 1);
  });
}

test('a retried turn interrupted at its new approval gets its own record', async (ctx) => {
  const h = harness(ctx);
  const { id, approval: first } = await interruptAtApproval(h);
  h.cmd({ kind: 'retry', id });
  h.engine.tick();
  const second = h.thread(id).approval!.id;
  await h.restart();
  const t = h.thread(id);
  assert.equal(t.status, 'interrupted');
  assert.equal(system(t, EXPIRED).length, 2);
  assert.equal(system(t, INTERRUPTED).length, 2);
  for (const approval of [first, second])
    assert.throws(() => h.cmd({ kind: 'decide', id, approval, accept: true }), /Decision expired/);
});

test('an interruption without a pending approval records no expired request', async (ctx) => {
  let edits = 0;
  const h = harness(ctx, async ({ prompt, approve, signal, emit }) => {
    emit({ type: 'text', text: 'working' });
    if (prompt === 'decided') {
      if (!(await approve('Apply the edit?'))) return;
      edits++;
    }
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
  });

  // A turn that never asked.
  const plain = h.cmd(create('plain'));
  h.engine.tick();
  await until(() => h.thread(plain).messages.some((m) => m.role === 'assistant'));
  assert.equal(h.thread(plain).status, 'running');
  await h.restart();
  let t = h.thread(plain);
  assert.equal(t.status, 'interrupted');
  assert.equal(t.lastFailed?.prompt, 'plain');
  assert.equal(system(t, EXPIRED).length, 0);
  assert.equal(system(t, INTERRUPTED).length, 1);
  h.cmd({ kind: 'stop', id: plain });

  // A turn whose approval was already answered has no open question left.
  const decided = h.cmd(create('decided'));
  h.engine.tick();
  await until(() => h.thread(decided).status === 'approval');
  const approval = h.thread(decided).approval!.id;
  h.cmd({ kind: 'decide', id: decided, approval, accept: true });
  await until(() => edits === 1);
  assert.equal(h.thread(decided).status, 'running');
  await h.restart();
  t = h.thread(decided);
  assert.equal(t.status, 'interrupted');
  assert.equal(system(t, EXPIRED).length, 0);
  assert.equal(system(t, 'Approved once.').length, 1);
  assert.equal(system(t, INTERRUPTED).length, 1);
  assert.throws(() => h.cmd({ kind: 'decide', id: decided, approval, accept: true }), /Decision expired/);
  h.engine.tick();
  await sleep(20);
  assert.equal(edits, 1);
});

test('a desktop update keeps the expired question while resuming with a fresh request', async (ctx) => {
  const h = harness(ctx);
  const id = h.cmd(create('/approval'));
  h.engine.tick();
  const old = h.thread(id).approval!.id;
  await h.restart(true);
  const t = h.thread(id);
  assert.equal(t.status, 'queued');
  assert.equal(t.approval, undefined);
  assert.equal(system(t, EXPIRED).length, 1);
  assert.ok(system(t, EXPIRED)[0].text.includes(QUESTION));
  assert.equal(system(t, INTERRUPTED).length, 0);
  h.engine.tick();
  await until(() => !!t.approval);
  assert.notEqual(h.thread(id).approval!.id, old);
  assert.throws(() => h.cmd({ kind: 'decide', id, approval: old, accept: true }), /expired/);
  assert.equal(system(t, EXPIRED).length, 1);
});

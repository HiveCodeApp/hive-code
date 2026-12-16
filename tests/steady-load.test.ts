import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { command, type Command } from '../packages/contracts/src/index.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';

test('three busy Swarms share capacity with independent chats through Stop and an update', async (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-steady-load-'));
  const codex = { provider: 'codex', accountId: randomUUID() } as const;
  const claude = { provider: 'claude', accountId: randomUUID() } as const;
  const turns: AdapterInput[] = [];
  const held = new Map<AdapterInput, () => void>();
  const steers: [string, string][] = [];
  let now = 1000;
  let peak = 0;
  let permission: 'ask' | 'auto' = 'ask';
  const open = () =>
    new Engine({
      db: join(cwd, 'project.sqlite'),
      cwd,
      available: ['codex', 'claude'],
      connected: (provider, id) => [codex, claude].some((a) => a.provider === provider && a.accountId === id),
      autoTitles: () => false,
      parallelShared: () => true,
      permission: () => permission,
      now: () => now,
      blocked: (active) => (active >= 3 ? 'At capacity' : null),
      run: async (input) => {
        const model = input.model!;
        turns.push(input);
        input.onSteer(async (text) => {
          steers.push([model, text]);
        });
        if (!input.sessionId) input.emit({ type: 'session', text: 'session-' + model });
        input.emit({ type: 'status', text: 'Checking ' + model });
        await new Promise<void>((release) => {
          held.set(input, release);
          peak = Math.max(peak, held.size);
          // Hold one process past cancellation to exercise the teardown window.
          if (model !== 'gamma-0') input.signal.addEventListener('abort', () => release(), { once: true });
        });
        held.delete(input);
        if (input.signal.aborted) input.emit({ type: 'text', text: 'Obsolete answer' });
        else {
          input.emit({ type: 'text', text: 'Result ' });
          input.emit({ type: 'text', text: model });
        }
      },
    });
  let engine = open();
  ctx.after(async () => {
    for (const release of held.values()) release();
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  const tick = async () => {
    engine.tick();
    await settle();
    assert.equal(engine.liveCount, held.size);
    assert.ok(peak <= 3, 'a cancelled or waiting adapter still owns its slot until it exits');
    now++;
  };
  const send = (body: Command, key = randomUUID()) => engine.command(key, command.parse(body));
  const thread = (id: string) => engine.list.find((t) => t.id === id)!;
  const current = (model: string) => Array.from(held.keys()).find((input) => input.model === model);
  const swarm = (name: string) =>
    send({
      ...codex,
      kind: 'create',
      model: name,
      prompt: 'Check ' + name,
      chatMode: 'swarm',
      reviewers: Array.from({ length: 12 }, (_, i) => ({
        ...(i % 2 ? codex : claude),
        model: name + '-' + i,
        focus: name + '-' + i,
        after: i === 11 ? [1, 2] : undefined,
      })),
    });
  const alpha = swarm('alpha');
  const beta = swarm('beta');
  const gamma = swarm('gamma');
  await tick();
  const a = thread(alpha).children;
  const b = thread(beta).children;
  assert.equal(engine.list.length, 39);
  assert.deepEqual(new Set(turns.map((t) => t.model)), new Set(['alpha-0', 'beta-0', 'gamma-0']));

  const decision = current('alpha-0')!.approve('Apply the change?');
  const expired = thread(a[0]).approval!.id;
  const key = randomUUID();
  const broadcast: Command = {
    kind: 'broadcast',
    id: beta,
    targets: b.slice(0, 2),
    prompt: 'Include edges.',
  };
  send(broadcast, key);
  send({ kind: 'stop', id: a[1] });
  send({ kind: 'stop', id: gamma });
  const first = send({ ...claude, kind: 'create', model: 'first', prompt: 'Explain this change.' });
  send({ ...codex, kind: 'create', model: 'second', prompt: 'Check the notes.' });
  await tick();
  assert.deepEqual(steers, [['beta-0', broadcast.prompt]]);
  assert.equal(
    thread(a[11]).status,
    'stopped',
    'skip the dependent even while the other source needs approval',
  );
  assert.ok(thread(gamma).children.every((id) => thread(id).status === 'stopped'));
  const stopping = current('gamma-0')!;
  assert.ok(stopping.signal.aborted);
  assert.equal(thread(first).status, 'queued');
  engine.setDraining(true);
  held.get(stopping)!();
  await settle();
  await tick();
  assert.equal(held.size, 2);
  assert.equal(thread(first).status, 'queued', 'staging a patch pauses dispatch when a slot opens');
  assert.ok(thread(thread(gamma).children[0]).messages.every((m) => !m.text.includes('Obsolete answer')));
  engine.setDraining(false);
  await tick();
  assert.equal(thread(first).status, 'running', 'give an independent chat a turn ahead of a second sibling');

  engine.setDraining(true);
  await tick();
  assert.equal(turns.length, 4);
  await engine.closeForUpdate();
  assert.equal(await decision, false);
  assert.equal(held.size, 0);
  permission = 'auto';
  engine = open();
  assert.equal(thread(a[0]).queue[0].continuation?.pendingApproval, true);
  assert.equal(send(broadcast, key), beta, 'a lost response can be recovered without another delivery');

  // Let adapters finish one wave at a time. Tied queue timestamps can change
  // order after reopening SQLite, so no step depends on which sibling wins.
  let approved = 0;
  for (let wave = 0; wave < 32; wave++) {
    await tick();
    if (!held.size) break;
    const resumed = current('alpha-0');
    if (resumed) {
      const fresh = resumed.approve('Apply the change?');
      const approval = thread(a[0]).approval!.id;
      assert.notEqual(approval, expired);
      assert.throws(() => send({ kind: 'decide', id: a[0], approval: expired, accept: true }), /expired/);
      send({ kind: 'decide', id: a[0], approval, accept: true });
      if (await fresh) approved++;
    }
    for (const release of held.values()) release();
    await settle();
  }
  assert.equal(approved, 1);
  assert.equal(peak, 3);
  assert.equal(held.size, 0);
  assert.equal(engine.list.length, 41);
  assert.deepEqual(steers, [['beta-0', broadcast.prompt]]);
  const calls = (model: string) => turns.filter((input) => input.model === model);
  assert.equal(calls('beta-1')[0].prompt.split(broadcast.prompt).length, 2);
  assert.ok(calls('beta-0')[1].prompt.includes(broadcast.prompt));
  const stopped = new Set([gamma, ...thread(gamma).children, a[1], a[11]]);
  for (const t of engine.list) {
    const model = t.model!;
    const attempts = calls(model);
    const resumed = ['alpha-0', 'beta-0', 'first'].includes(model);
    assert.equal(t.status, stopped.has(t.id) ? 'stopped' : 'idle', model);
    assert.equal(t.queue.length, 0);
    assert.ok(t.messages.every((m) => !m.text.includes('Obsolete answer')));
    const neverStarted = stopped.has(t.id) && model !== 'gamma-0';
    assert.equal(attempts.length, neverStarted ? 0 : resumed ? 2 : 1, model);
    if (resumed) {
      assert.equal(attempts[1].permission, 'ask');
      assert.equal(attempts[1].sessionId, 'session-' + model);
      assert.equal(attempts[1].accountId, attempts[0].accountId);
      assert.equal(attempts[1].provider, attempts[0].provider);
    }
  }
  for (const [lead, roster, name] of [
    [alpha, a, 'alpha'],
    [beta, b, 'beta'],
  ] as const) {
    assert.deepEqual(thread(lead).children, roster);
    const prompt = calls(name)[0].prompt;
    const packet = prompt.split('\n').find((line) => line.startsWith('{"missing"'))!;
    const agents = roster.map((id, i) => ({ id, focus: name + '-' + i }));
    assert.deepEqual(JSON.parse(packet), {
      missing: agents.filter((t) => stopped.has(t.id)).map((t) => t.focus),
      reports: agents
        .filter((t) => !stopped.has(t.id))
        .map((t) => ({
          focus: t.focus,
          report: 'Result ' + t.focus,
        })),
    });
  }
});

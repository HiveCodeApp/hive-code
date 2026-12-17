import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { relayAgents } from '../apps/desktop/src/agent-relay.ts';
import { pair, repository, until, type Computer } from './library-fixture.ts';

const pcId = 'local';
const serverId = 'b'.repeat(16);

/** The desktop's part: a relay between a PC and a server that each run their own service. */
async function setup(t: TestContext) {
  const two = pair();
  const { pc, server } = two;
  await Promise.all([pc.start({ hold: true }), server.start({ hold: true })]);
  const on = (id: string) => (id === pcId ? pc : server);
  const hosts = new Map([
    [pcId, await pc.host()],
    [serverId, await server.host()],
  ]);
  const down = new Set<string>();
  const relay = relayAgents({
    computers: () =>
      [pcId, serverId].map((id) => ({
        id,
        name: id === pcId ? 'Desk' : 'Studio',
        host: hosts.get(id),
        phase: down.has(id) ? 'offline' : 'connected',
        current: id === pcId,
        working: 0,
        waiting: 0,
      })),
    side: (id) => on(id).http,
    ask: async (id, method, path, body) => {
      const name = path.replace(/^\/api\//, '');
      return method === 'GET' ? on(id).call(name) : on(id).call(name, body);
    },
    async project(id, project) {
      const { body } = await on(id).call('placement');
      const found = body.projects.find(
        (p: { id: string; repo?: string }) => p.id === project.id || (p.repo && p.repo === project.repo),
      );
      await on(id).call('host-projects', { kind: 'open', id: found.id });
      return found.id;
    },
    intervalMs: 50,
  });
  t.after(async () => {
    await relay.close();
    await two.end();
  });
  return { ...two, hosts, down };
}
async function garden(computer: Computer) {
  const path = repository(join(computer.base, 'projects', 'garden'), 'team/garden');
  return { path, id: await computer.open(path) };
}
async function lead(server: Computer, project: string, computer: string, focus = 'Water the beds') {
  const { status, body } = await server.command(
    {
      kind: 'create',
      provider: 'demo',
      prompt: 'Look after the garden',
      delegate: true,
      chatMode: 'swarm',
      reviewers: [{ provider: 'demo', focus, computer }],
    },
    project,
  );
  assert.equal(status, 200, JSON.stringify(body));
  return body as string;
}
/** The lead's turn ends by handing its one agent out. */
async function delegate(server: Computer) {
  const run = await until(() => server.runs[0]);
  const { nonce } = (run as unknown as { demoDelegation: { nonce: string } }).demoDelegation;
  run.emit({
    type: 'text',
    text: `Splitting the work.\nHIVE_DELEGATE ${nonce} [{"slot":1,"brief":"Water the beds."}]`,
  });
  run.finish();
}

test('a lead on the server sends an agent to the PC, which works from its files and reports back', async (t) => {
  const f = await setup(t);
  const { pc, server } = f;
  const [there, here] = [await garden(server), await garden(pc)];
  // Work the lead has that the PC doesn't.
  writeFileSync(join(there.path, 'beds.txt'), 'three beds\n');
  const id = await lead(server, there.id, f.hosts.get(pcId)!);
  await delegate(server);

  // The agent's turn runs on the PC, in a worktree with the lead's uncommitted file.
  const visit = await until(() => pc.runs[0]);
  assert.equal(readFileSync(join(visit.cwd, 'beds.txt'), 'utf8'), 'three beds\n');
  assert.notEqual(visit.cwd, here.path);
  assert.match(visit.prompt, /You work on another computer than the lead/);
  assert.match(visit.prompt, /Look after the garden/);
  // The owner approves what a server sends to this PC.
  const sent = (await pc.sidebar()).threads.find((x) => !x.copy && x.title.includes('from Studio'));
  assert.ok(sent);
  const working = await until(async () => {
    const agent = (await server.thread(id, there.id))!.children[0];
    const t = await server.thread(agent, there.id);
    return t?.messages.some((m) => m.text === 'Working on Desk.') && t;
  });
  assert.equal(working.status, 'queued');
  // Nothing of it runs on the server.
  assert.equal(server.runs.length, 1);
  // The lead can't move away while its agent works elsewhere.
  const held = await server.call('move', { kind: 'hold', thread: id });
  assert.equal(held.status, 409);
  assert.match(String(held.body), /working on another computer/);

  visit.emit({ type: 'text', text: 'Watered all three beds.' });
  visit.finish();

  // The report reaches the lead, which goes on with it.
  const summary = await until(() => server.runs[1]);
  assert.match(summary.prompt, /Watered all three beds\./);
  const agent = (await server.thread(working.id, there.id))!;
  assert.equal(agent.status, 'idle');
  assert.equal(agent.messages.at(-1)?.text, 'Watered all three beds.');
  summary.finish();
  await server.idle(id, there.id);
});

test('an agent waits for its computer, and a lead that stops it stops it there too', async (t) => {
  const f = await setup(t);
  const { pc, server } = f;
  const [there] = [await garden(server), await garden(pc)];
  f.down.add(pcId);
  const id = await lead(server, there.id, f.hosts.get(pcId)!);
  await delegate(server);
  await wait(300);
  assert.equal(pc.runs.length, 0);
  const agentId = (await server.thread(id, there.id))!.children[0];
  assert.equal((await server.thread(agentId, there.id))!.status, 'queued');

  f.down.delete(pcId);
  const visit = await until(() => pc.runs[0]);
  await until(async () =>
    (await server.thread(agentId, there.id))!.messages.some((m) => m.text === 'Working on Desk.'),
  );
  assert.equal((await server.command({ kind: 'stop', id }, there.id)).status, 200);
  await until(() => visit.signal.aborted);
  await until(async () => (await server.thread(id, there.id))!.status !== 'waiting');
  assert.equal(server.runs.length, 1);
});

test('a roster can’t make an agent on another computer wait for a report', async (t) => {
  const f = await setup(t);
  const { server } = f;
  const there = await garden(server);
  const { status } = await server.command(
    {
      kind: 'create',
      provider: 'demo',
      prompt: 'Look after the garden',
      delegate: true,
      chatMode: 'swarm',
      reviewers: [
        { provider: 'demo', focus: 'Dig' },
        { provider: 'demo', focus: 'Plant', after: 1, computer: f.hosts.get(pcId) },
      ],
    },
    there.id,
  );
  assert.equal(status, 400);
});

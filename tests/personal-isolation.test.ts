import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { memorySchema, specialistBookSchema, type ProfileRef } from '../packages/contracts/src/personal.ts';
import { createBackup, restoreBackup } from '../packages/core/src/backup.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { sharedMemory } from '../packages/core/src/personal.ts';
import { ProviderError } from '../packages/providers/src/types.ts';

const alpha = {
  instructions: 'Check the amber migration ledger.',
  project: 'Run the cedar project suite.',
  agent: 'Approved convention for amber releases.',
};
const beta = {
  instructions: 'Check the indigo migration ledger.',
  project: 'Run the spruce project suite.',
  agent: 'Approved convention for indigo releases.',
};
const original = 'Use a short summary in every project.';
const revised = 'Write the summary in bullet points.';
const markers = [...Object.values(alpha), ...Object.values(beta), original, revised];

function expectText(input: string, ...expected: string[]) {
  for (const marker of markers)
    assert.equal(input.split(marker).length - 1, Number(expected.includes(marker)), marker);
}

function pair(ctx: TestContext, interruption?: 'quota' | 'update') {
  const home = mkdtempSync(join(tmpdir(), 'hive-isolation-'));
  const globalMemory = sharedMemory(join(home, 'global.sqlite'));
  const engines = new Set<Engine>();
  const accountId = randomUUID();
  ctx.after(async () => {
    for (const engine of engines) await engine.close();
    globalMemory.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });

  function project(conventions: typeof alpha) {
    const cwd = mkdtempSync(join(home, 'project-'));
    let db = join(cwd, 'threads.sqlite');
    const calls: AdapterInput[] = [];
    function open() {
      const engine = new Engine({
        cwd,
        db,
        globalMemory,
        available: ['codex'],
        autoTitles: () => false,
        permission: () => 'auto',
        blocked: () => null,
        run: async (input) => {
          calls.push(input);
          if (conventions === alpha && calls.length === 1) {
            if (interruption === 'quota') throw new ProviderError('quota', 'Usage limit reached', 'codex');
            if (interruption === 'update') {
              input.emit({ type: 'session', text: randomUUID() });
              await input.approve('Continue the migration?');
              return;
            }
          }
          input.emit({ type: 'text', text: 'Reviewed.' });
        },
      });
      engines.add(engine);
      return engine;
    }
    let engine = open();
    const memory = (section: 'global' | 'memory' = 'memory') =>
      memorySchema.parse(engine.readPersonal(section));
    const profiles = () => specialistBookSchema.parse(engine.readPersonal('specialists'));
    function write(scope: 'project' | 'agent' | 'global', text: string, target?: string, id?: string) {
      const section = scope === 'global' ? 'global' : 'memory';
      const result = engine.savePersonal(section, {
        kind: 'write',
        version: memory(section).version,
        id,
        value: { scope, target, text, enabled: true, pinned: false },
      });
      return memorySchema.parse(result).items.at(-1)!;
    }
    const { id, revision } = specialistBookSchema.parse(
      engine.savePersonal('specialists', {
        kind: 'write',
        version: 0,
        value: {
          name: 'Release reviewer',
          instructions: conventions.instructions,
          skills: '',
          enabled: true,
          access: 'ask',
          maxAgents: 0,
          memory: true,
        },
      }),
    ).items[0];
    const profile = { id, revision };
    write('project', conventions.project);
    write('agent', conventions.agent, id);
    const thread = (id: string) => engine.list.find((t) => t.id === id)!;
    return {
      profile,
      profiles,
      memory,
      calls,
      thread,
      get engine() {
        return engine;
      },
      global: (text: string, id?: string) => write('global', text, undefined, id),
      queue(selected: ProfileRef = profile) {
        return engine.command(randomUUID(), {
          kind: 'create',
          provider: 'codex',
          accountId,
          prompt: 'Review this release.',
          profile: selected,
        });
      },
      queued(id: string) {
        const job = thread(id).queue[0];
        assert.ok(job);
        expectText(JSON.stringify([job, engine.list, engine.personalInfo]));
        return job;
      },
      async dispatch() {
        const count = calls.length;
        engine.tick();
        await settle();
        assert.equal(calls.length, count + 1);
        return calls.at(-1)!;
      },
      async restart(mode: 'restart' | 'restore' | 'update') {
        if (mode === 'update') {
          engine.setDraining(true);
          await engine.closeForUpdate();
        } else await engine.close();
        engines.delete(engine);
        if (mode === 'restore') {
          const backup = createBackup(db, join(cwd, randomUUID() + '.hive'));
          const bytes = readFileSync(backup.file);
          for (const marker of [original, revised, ...Object.values(conventions === alpha ? beta : alpha)])
            assert.equal(bytes.includes(marker), false);
          db = join(cwd, randomUUID() + '.sqlite');
          restoreBackup(backup.file, db);
        }
        engine = open();
      },
    };
  }
  return { a: project(alpha), b: project(beta), accountId };
}

test('same-name specialists keep separate conventions across project restores and shared memory edits', async (ctx) => {
  const { a, b } = pair(ctx);
  assert.notEqual(a.profile.id, b.profile.id);
  assert.throws(() => a.queue(b.profile));
  assert.throws(() => b.queue(a.profile));
  const shared = a.global(original);
  assert.equal(b.memory('global').items[0].id, shared.id);
  const first = a.queue();
  const second = b.queue();
  const grant = a.queued(first).recall!;
  assert.deepEqual(grant.profile, a.profile);
  assert.deepEqual(grant.items.map((ref) => ref.scope).sort(), ['agent', 'global', 'project']);
  await a.restart('restore');
  await b.restart('restart');
  assert.deepEqual(a.queued(first).recall, grant);
  assert.deepEqual(b.queued(second).recall?.profile, b.profile);
  b.global(revised, shared.id);
  assert.equal(a.memory('global').items[0].text, revised);
  // A pending turn can use neither the superseded entry nor the replacement.
  expectText((await a.dispatch()).prompt, ...Object.values(alpha));
  expectText((await b.dispatch()).prompt, ...Object.values(beta));
  for (const [p, local] of [
    [a, alpha],
    [b, beta],
  ] as const) {
    assert.deepEqual(
      p.memory().items.map((entry) => entry.text),
      [local.project, local.agent],
    );
    p.queue();
    expectText((await p.dispatch()).prompt, ...Object.values(local), revised);
  }

  const pending = a.queue();
  b.queue();
  a.engine.savePersonal('specialists', { kind: 'forget', version: a.profiles().version, id: a.profile.id });
  a.engine.savePersonal('global', { kind: 'forget', version: a.memory('global').version, id: shared.id });
  await a.restart('restart');
  await a.restart('restore');
  assert.deepEqual(a.profiles().items, []);
  assert.deepEqual(
    a.memory().items.map((entry) => entry.text),
    [alpha.project],
  );
  assert.deepEqual(b.memory('global').items, []);
  assert.equal(b.profiles().items[0].id, b.profile.id);
  assert.equal(a.queued(pending).recall?.profile?.id, a.profile.id);
  expectText((await a.dispatch()).prompt, alpha.project);
  expectText((await b.dispatch()).prompt, ...Object.values(beta));
});

test('a restored quota retry cannot transfer private grants to a different account', async (ctx) => {
  const { a, b, accountId } = pair(ctx, 'quota');
  a.global(original);
  const id = a.queue();
  expectText((await a.dispatch()).prompt, ...Object.values(alpha), original);
  assert.equal(a.thread(id).status, 'blocked');
  await a.restart('restore');
  assert.equal(a.queued(id).recall?.accountId, accountId);
  const different = randomUUID();
  a.engine.command(randomUUID(), { kind: 'resume', id, accountId: different });
  const retry = await a.dispatch();
  assert.equal(retry.accountId, different);
  assert.equal(retry.permission, 'ask');
  expectText(retry.prompt);
  b.queue();
  expectText((await b.dispatch()).prompt, ...Object.values(beta), original);
});

test('an update resumes a provider session without repeating notes or borrowing newer global text', async (ctx) => {
  const { a, b } = pair(ctx, 'update');
  const shared = b.global(original);
  const id = a.queue();
  expectText((await a.dispatch()).prompt, ...Object.values(alpha), original);
  const session = a.thread(id).session;
  assert.ok(session && a.thread(id).approval);
  await a.restart('update');
  b.global(revised, shared.id);
  const checkpoint = a.queued(id);
  assert.ok(checkpoint.continuation?.pendingApproval);
  assert.equal(checkpoint.recall, undefined);
  const resumed = await a.dispatch();
  assert.equal(resumed.sessionId, session);
  assert.equal(resumed.permission, 'ask');
  expectText(resumed.prompt);
  b.queue();
  expectText((await b.dispatch()).prompt, ...Object.values(beta), revised);
});

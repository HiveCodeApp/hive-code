import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { Engine } from '../packages/core/src/engine.ts';

const profile = {
  enabled: true,
  name: 'Reviewer',
  instructions: 'Inspect database writes.',
  decision: 'Keep the Artemis test fixture.',
  version: 0,
};
const forget = { version: 1, enabled: false, name: '', instructions: '', decision: '' };
const request = { kind: 'create', provider: 'codex', prompt: 'Check the change.' } as const;

async function dispatch(engine: Engine, id: string, status: string) {
  engine.tick();
  const thread = () => engine.list.find((t) => t.id === id)!;
  for (let attempt = 0; attempt < 300 && thread().status !== status; attempt++) await wait(5);
  assert.equal(thread().status, status);
}

test('after a quota pause and restart, the same scope may retry but a forgotten decision stays gone', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'hive-specialist-recovery-'));
  const prompts: string[] = [];
  let limited = true;
  const open = () =>
    new Engine({
      db: join(cwd, 'project.sqlite'),
      cwd,
      available: ['codex'],
      blocked: () => null,
      autoTitles: () => false,
      run: async ({ prompt }) => {
        prompts.push(prompt);
        if (limited) throw Error('Usage limit reached');
      },
    });
  let engine = open();
  try {
    engine.saveProjectContext({ enabled: true, notes: 'Use pnpm.', version: 0 });
    engine.saveSpecialist(profile);
    const id = engine.command(randomUUID(), request);
    await dispatch(engine, id, 'blocked');
    assert.ok(prompts[0].includes(profile.decision));
    assert.ok(!JSON.stringify(engine.list).includes(profile.decision));
    await engine.close();
    engine = open();
    engine.command(randomUUID(), { kind: 'resume', id });
    await dispatch(engine, id, 'blocked');
    assert.ok(prompts[1].includes(profile.decision));
    engine.saveSpecialist(forget);
    await engine.close();
    engine = open();
    limited = false;
    engine.command(randomUUID(), { kind: 'resume', id });
    await dispatch(engine, id, 'idle');
    assert.equal(prompts.length, 3);
    assert.match(prompts[2], /Use pnpm/);
    assert.doesNotMatch(prompts[2], /Artemis|Reviewer|Inspect database/);
  } finally {
    await engine.close();
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
});

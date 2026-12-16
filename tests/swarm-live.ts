// Opt-in integration. Bounded to two three-turn conversations and no tool approvals.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.ts';
import { runProvider } from '../packages/providers/src/index.ts';
const delegate = process.argv.includes('--lead-decides');
const cwd = mkdtempSync(join(tmpdir(), 'hive-cross-'));
const engine = new Engine({
  cwd,
  db: ':memory:',
  run: (input) => {
    if (input.provider === 'demo') throw Error('Unexpected demo');
    return runProvider({ ...input, provider: input.provider, readOnly: delegate || input.readOnly });
  },
  blocked: (n) => (n ? 'busy' : null),
  available: ['codex', 'claude'],
});
try {
  for (const [provider, peer] of [
    ['claude', 'codex'],
    ['codex', 'claude'],
  ] as const) {
    const id = engine.command(randomUUID(), {
      kind: 'create',
      provider,
      ...(delegate
        ? {
            chatMode: 'swarm' as const,
            delegate: true,
            reviewers: [{ provider: peer, focus: 'Independently compute 21 + 21 without tools.' }],
            prompt:
              'No edits or tools. For the initial lead turn, delegate the sum 21 + 21 to Hive slot 1 using the supplied format. The worker should return the number. After receiving the report, verify the sum and give the number directly.',
          }
        : {
            peer,
            prompt:
              'Do not call tools or edit files. Solve 21 + 21 in one line. Ask your reviewer to check the sum without tools. Keep your final answer to one line.',
          }),
    });
    const end = Date.now() + 150000;
    const t = engine.list.find((t) => t.id === id)!;
    while (Date.now() < end) {
      engine.tick();
      for (const row of engine.list) {
        if (row.approval)
          engine.command(randomUUID(), {
            kind: 'decide',
            id: row.id,
            approval: row.approval.id,
            accept: false,
          });
        if (['failed', 'interrupted', 'blocked'].includes(row.status))
          throw Error(row.provider + ' ' + row.status);
      }
      if (t.status === 'idle') break;
      await delay(150);
    }
    const child = engine.list.find((c) => c.parent === id);
    assert.equal(t.status, 'idle');
    assert.equal(child?.provider, peer);
    assert.equal(child?.status, 'idle');
    if (delegate) {
      assert.equal(t.children.length, 1);
      assert.ok(child.swarmWorker && child.delegatedBrief);
      assert.ok(!t.messages.some((m) => m.text.includes('HIVE_DELEGATE')));
    } else assert.ok(t.messages.filter((m) => m.role === 'assistant').length >= 2);
    assert.ok(t.messages.findLast((m) => m.role === 'assistant')?.text.includes('42'));
    assert.ok(child.messages.some((m) => m.role === 'assistant' && m.text.includes('42')));
    console.log(provider, '→', peer, '→', provider, 'passed');
  }
} finally {
  await engine.close();
  rmSync(cwd, { recursive: true, force: true });
}

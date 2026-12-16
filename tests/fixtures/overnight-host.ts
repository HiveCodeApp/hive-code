// The parent kills this process at the second approval. No graceful Engine.close()
// or SQLite checkpoint may intervene between the IPC message and the kill.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate as settle } from 'node:timers/promises';
import type { Command } from '../../packages/contracts/src/index.ts';
import { Engine } from '../../packages/core/src/engine.ts';

type Scheduled = Extract<Command, { kind: 'create' }> & { at: number };
type Start = { cwd: string; key: string; edit: Scheduled; audit: Scheduled };

process.once('message', async ({ cwd, key, edit, audit }: Start) => {
  process.once('disconnect', () => process.exit(1));
  setTimeout(() => process.exit(1), 30_000);
  const engine = new Engine({
    cwd,
    db: join(cwd, 'project.sqlite'),
    available: ['codex'],
    autoTitles: () => false,
    permission: () => 'ask',
    now: () => edit.at,
    blocked: () => null,
    run: async ({ accountId, approve, emit }) => {
      assert.equal(accountId, edit.accountId);
      emit({ type: 'session', text: 'evening' });
      if (!(await approve('Add the sum function?'))) return;
      appendFileSync(join(cwd, 'math.mts'), 'export const sum = (a: number, b: number) => a + b;\n');
      emit({ type: 'text', text: 'Added sum.' });
      await approve('Add the double function?');
    },
  });
  const id = engine.command(key, edit);
  const auditId = engine.command(randomUUID(), audit);
  engine.tick();
  await settle();
  const pending = () => engine.list.find((t) => t.id === id)!.approval!;
  const first = pending().id;
  engine.command(randomUUID(), { kind: 'decide', id, approval: first, accept: true });
  await settle();
  assert.equal(pending().text, 'Add the double function?');
  process.send!({ id, auditId, stale: pending().id });
});

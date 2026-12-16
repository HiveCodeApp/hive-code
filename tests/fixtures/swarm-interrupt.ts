// A separate engine process for the forced shutdown test. Never open the
// user's project. The parent supplies a fresh private directory over IPC.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setImmediate as settle } from 'node:timers/promises';
import { Engine } from '../../packages/core/src/engine.ts';

process.once('message', async (dir: string) => {
  const engine = new Engine({
    cwd: dir,
    db: join(dir, 'project.sqlite'),
    available: ['codex', 'claude'],
    autoTitles: () => false,
    parallelShared: () => true,
    permission: () => 'ask',
    blocked: (active) => (active >= 2 ? 'At capacity' : null),
    run: async (input) => {
      if (input.model === 'schema') {
        input.emit({ type: 'text', text: 'Schema confirmed.' });
        return;
      }
      if (input.model !== 'parser') throw Error('Unexpected dispatch');
      appendFileSync(join(dir, 'changes.txt'), 'one edit\n');
      await input.approve('Run additional checks?');
    },
  });
  const lead = engine.command(randomUUID(), {
    kind: 'create',
    provider: 'codex',
    chatMode: 'swarm',
    prompt: 'Check the parser',
    reviewers: [
      { provider: 'codex', focus: 'Schema', model: 'schema' },
      { provider: 'claude', focus: 'Parser', model: 'parser' },
      { provider: 'codex', focus: 'Integration', model: 'integration', after: [1, 2] },
    ],
  });
  engine.tick();
  await settle();
  const parser = engine.list.find((t) => t.model === 'parser')!;
  const approval = parser.approval?.id;
  if (!approval || engine.list.find((t) => t.model === 'schema')?.status !== 'idle')
    throw Error('Missing checkpoint');
  // Stay alive until the test kills this process, without calling Engine.close.
  const expiry = setTimeout(() => process.exit(1), 30000);
  process.once('disconnect', () => {
    clearTimeout(expiry);
    process.exit(1);
  });
  process.send!({ lead, approval });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threadAgents } from '../apps/web/src/threadAgents.ts';
import type { Provider } from '../packages/contracts/src/index.ts';

test('provider counts use spawned children from the latest round, including after collection', () => {
  const child = (id: string, provider: Provider) => ({ id, provider, children: [] });
  const children = [child('past', 'codex'), child('a', 'claude'), child('b', 'codex'), child('c', 'claude')];
  const lead = {
    ...child('lead', 'codex'),
    children: children.map((c) => c.id),
    reviewers: children.slice(1).map(({ id, provider }) => ({ provider, focus: id })),
  };
  const active = threadAgents([{ ...lead, reviewBatch: ['a', 'b', 'c'] }, ...children]);
  assert.deepEqual(active.get('lead'), [
    { provider: 'claude', count: 2 },
    { provider: 'codex', count: 1 },
  ]);
  assert.equal(active.size, 1);
  assert.deepEqual(threadAgents([lead, ...children]), active);
  assert.equal(threadAgents([{ ...lead, children: [] }]).size, 0);
});

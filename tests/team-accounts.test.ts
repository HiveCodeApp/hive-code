import assert from 'node:assert/strict';
import test from 'node:test';
import { alignTeam } from '../apps/web/src/teamAccounts.ts';
import type { Reviewer } from '../packages/contracts/src/index.ts';
import type { ProfileCard } from '../packages/contracts/src/personal.ts';
import { mixedProvider } from '../packages/contracts/src/team-accounts.ts';

const lead = { provider: 'codex' as const, accountId: 'lead' };
const free = { id: 'free', revision: 1 };
const tied = { id: 'tied', revision: 2 };
const generic: ProfileCard = { ...free, name: 'General', access: 'inherit', maxAgents: 1, memory: false };
const profiles: ProfileCard[] = [
  generic,
  { ...generic, ...tied, preference: { provider: 'claude', accountId: 'first' } },
];
const team: Reviewer[] = [
  { provider: 'codex', accountId: 'old', focus: 'Tests', model: 'old-model', profile: free },
  { provider: 'claude', accountId: 'first', focus: 'Code', model: 'model', profile: tied },
  { provider: 'claude', accountId: 'second', focus: 'Docs', after: [1, 2], model: 'other' },
];

test('restored teams follow the lead and the first account of each other provider', () => {
  const aligned = alignTeam(team, lead, profiles);
  assert.equal(mixedProvider([lead, ...aligned]), undefined);
  assert.deepEqual(
    aligned.map((r) => r.accountId),
    ['lead', 'first', 'first'],
  );
  assert.equal(aligned[0].profile, free);
  assert.equal(aligned[0].model, undefined);
  assert.equal(aligned[1], team[1]);
  assert.deepEqual(aligned[2].after, [1, 2]);
  assert.equal(aligned[2].model, undefined);
});

test('an explicit edit moves the whole provider, including locked specialists', () => {
  const before = alignTeam(team, lead, profiles);
  const after = alignTeam(before, lead, profiles, { index: 2, provider: 'claude', accountId: 'second' });
  assert.equal(after[0], before[0]);
  assert.equal(after[1].profile, undefined);
  assert.equal(after[1].model, undefined);
  assert.equal(after[1].focus, 'Code');
  assert.equal(after[1].accountId, 'second');
  assert.equal(after[2].accountId, 'second');
  assert.equal(before[1].profile, tied);
  assert.equal(
    alignTeam(after, lead, profiles, { index: 2, provider: 'codex', accountId: 'old' })[2].accountId,
    lead.accountId,
  );
});

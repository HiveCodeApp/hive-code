import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectGroups, ownerOf, copyAge } from '../apps/web/src/computerProjects.ts';
import type { ProjectThread } from '../packages/contracts/src/projects.ts';

test('repository aliases share a filter, owner IDs still open the original project', () => {
  const row = (host: string, repo?: string): ProjectThread => ({
    id: host,
    title: 'Colours',
    created: 1,
    status: 'idle',
    provider: 'demo',
    project: 'scratch',
    copy: { host, computer: 'Studio', seen: 1, projectName: 'Studio', repo },
  });
  const rows = [row('one', 'Group/App'), row('two', 'group/app'), row('three'), row('four')];
  const { options, group } = projectGroups(
    [
      { id: 'here', name: 'Studio', repo: 'group/App', current: true },
      { id: 'scratch', name: 'Scratch', current: false },
    ],
    rows,
  );
  assert.deepEqual(
    options.map((p) => p.id),
    ['here', 'scratch', 'three/scratch', 'four/scratch'],
  );
  assert.deepEqual(rows.map(group), ['here', 'here', 'three/scratch', 'four/scratch']);
  assert.equal(rows[0].project, 'scratch');
});
test('host identity selects a computer even after renaming', () => {
  const computer = {
    id: 'local',
    host: 'home',
    name: 'Station',
    phase: 'connected' as const,
    current: true,
    working: 0,
    waiting: 0,
  };
  const list = { computers: [computer], preferred: 'local' };
  assert.equal(ownerOf(list, 'home'), computer);
  assert.equal(ownerOf(list, 'Station'), undefined);
  assert.equal(ownerOf(undefined, 'home'), undefined);
});
test('saved copy age tolerates clock skew and long gaps', () => {
  assert.equal(copyAge(100, 1), 'just now');
  assert.equal(copyAge(0, 60000), '1 minute ago');
  assert.equal(copyAge(0, 7200000), '2 hours ago');
  assert.equal(copyAge(0, 86400000), '1 day ago');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  projectGroups,
  ownerOf,
  copyAge,
  placementChoice,
  placementError,
  placementProject,
  moveLabel,
} from '../apps/web/src/computerProjects.ts';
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

test('placement keeps saved choices, excludes disconnected computers and protects attachments', () => {
  const list = {
    preferred: 'local',
    computers: [
      { id: 'local', name: 'Desk', phase: 'connected' as const, current: true, working: 0, waiting: 0 },
      {
        id: 'remote',
        name: 'Studio',
        phase: 'offline' as const,
        detail: 'Try again later.',
        current: false,
        working: 0,
        waiting: 0,
      },
    ],
  };
  assert.equal(placementChoice(list, 'remote'), 'remote');
  assert.equal(placementChoice(list, 'removed'), 'auto');
  assert.equal(placementError(list, 'remote', 'local', false), 'Try again later.');
  assert.match(placementError(list, 'remote', 'local', true)!, /Attachments/);
  for (const choice of ['local', 'auto'])
    assert.equal(placementError(list, choice, 'local', true), undefined);
  const id = 'b'.repeat(64);
  assert.deepEqual(
    placementProject({ id: id + '.sqlite', name: 'Atlas', repo: 'group/atlas', current: true }),
    { id, name: 'Atlas', repo: 'group/atlas' },
  );
  assert.equal(placementProject({ id: 'scratch', name: 'Scratch', current: true }).id, 'scratch');
});
test('move progress describes the destination and handles a removed computer', () => {
  const list = {
    preferred: 'local',
    computers: [
      { id: 'local', name: 'Desk', phase: 'connected' as const, current: true, working: 0, waiting: 0 },
    ],
  };
  const move = { thread: 'example', title: 'Palette', from: 'remote', to: 'local' };
  assert.equal(moveLabel({ ...move, step: 'starting' }, list), 'Starting on This PC');
  assert.equal(
    moveLabel({ ...move, step: 'waiting', to: 'missing' }, list),
    'Waiting for the other computer',
  );
});

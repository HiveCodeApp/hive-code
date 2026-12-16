import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { placeChat, translateAccounts, type Candidate } from '../apps/desktop/src/placement.ts';
import { startRequest, type HostCapacity, type StartRequest } from '../packages/contracts/src/placement.ts';

const [mine, theirs, reviewer] = [randomUUID(), randomUUID(), randomUUID()];
const server = 'a'.repeat(16);
const capacity = (more: Partial<HostCapacity> = {}): HostCapacity => ({
  accounts: [],
  projects: [],
  busy: null,
  running: 0,
  limit: 4,
  gpu: false,
  ...more,
});
const account = (id: string, email = 'owner@example.com') => ({ id, provider: 'claude' as const, email });
const pc = (more?: Partial<HostCapacity>): Candidate => ({
  id: 'local',
  name: 'This PC',
  capacity: capacity({
    accounts: [account(mine)],
    projects: [{ id: 'pc-garden', name: 'Garden', repo: 'team/garden' }],
    ...more,
  }),
});
const studio = (more?: Partial<HostCapacity>): Candidate => ({
  id: server,
  name: 'Studio',
  capacity: capacity({
    accounts: [account(theirs, 'Owner@Example.com')],
    projects: [{ id: 'server-garden', name: 'garden', repo: 'Team/Garden' }],
    ...more,
  }),
});
const project = { id: 'pc-garden', name: 'Garden', repo: 'team/garden' };
const create = (more: object = {}) =>
  ({
    kind: 'create',
    provider: 'claude',
    accountId: mine,
    prompt: 'Build it',
    ...more,
  }) as StartRequest['command'];
const auto = (candidates: Candidate[], more: object = {}, preferred = server) =>
  placeChat({ computer: 'auto', project, command: create(more) }, 'local', preferred, candidates);

test('the preferred computer gets the chat with its own project and account', () => {
  const place = auto([pc(), studio()]);
  assert.ok('id' in place);
  assert.deepEqual([place.id, place.project], [server, 'server-garden']);
  assert.equal((place.command as { accountId: string }).accountId, theirs);
  assert.match(place.why, /preferred/);
});

test('a preferred computer that can’t take the chat is passed over with the reason', () => {
  for (const [candidate, more, reason] of [
    [{ id: server, name: 'Studio' }, {}, /isn’t connected/],
    [studio({ accounts: [account(theirs, 'work@example.com')] }), {}, /same account on Studio/],
    [studio(), { compute: 'gpu' }, /no GPU/],
    [studio(), { profile: { id: randomUUID(), version: 1 } }, /specialist/],
  ] as const) {
    const place = auto([pc({ gpu: true }), candidate], more);
    assert.ok('id' in place && place.id === 'local', JSON.stringify(place));
    assert.match(place.why, reason);
    assert.equal(place.project, 'pc-garden');
  }
});

test('work goes elsewhere only when waiting is the alternative', () => {
  const busy = auto([pc(), studio({ running: 4 })]);
  assert.ok('id' in busy && busy.id === 'local');
  assert.match(busy.why, /Studio is busy/);
  const both = auto([pc({ busy: 'CPU is busy' }), studio({ busy: 'CPU is busy' })]);
  assert.ok('id' in both && both.id === server);
});

test('a project is cloned only where it is missing and chosen, never to escape a queue', () => {
  const missing = auto([pc(), studio({ projects: [] })]);
  assert.ok('id' in missing);
  assert.deepEqual(missing.project, { clone: 'team/garden' });
  const queued = auto([pc({ running: 4 }), studio({ projects: [] })], {}, 'local');
  assert.ok('id' in queued && queued.id === 'local');
  const local = placeChat(
    { computer: 'auto', project: { id: 'pc-notes', name: 'Notes' }, command: create() },
    'local',
    server,
    [pc({ projects: [{ id: 'pc-notes', name: 'Notes' }] }), studio()],
  );
  assert.ok('id' in local && local.id === 'local');
});

test('a project kept on its computer never leaves it', () => {
  const kept = pc({ projects: [{ ...project, shared: false }] });
  const place = auto([kept, studio()]);
  assert.ok('id' in place && place.id === 'local');
  const chosen = placeChat({ computer: server, project, command: create() }, 'local', server, [
    kept,
    studio(),
  ]);
  assert.ok('refused' in chosen && /kept on This PC/.test(chosen.refused));
});

test('a chosen computer is used or refused, never replaced', () => {
  const place = placeChat({ computer: 'local', project, command: create() }, 'local', server, [
    pc(),
    studio(),
  ]);
  assert.ok('id' in place && place.id === 'local');
  const gone = placeChat({ computer: 'b'.repeat(16), project, command: create() }, 'local', server, [pc()]);
  assert.ok('refused' in gone);
});

test('every account in a team is translated or the team stays', () => {
  const team = { accountId: mine, reviewers: [{ accountId: reviewer }, { provider: 'demo' }] };
  const to = [account(theirs), account(server, 'review@example.com')];
  const from = [account(mine), account(reviewer, 'review@example.com')];
  assert.deepEqual(translateAccounts(team, from, to), {
    accountId: theirs,
    reviewers: [{ accountId: server }, { provider: 'demo' }],
  });
  assert.equal(translateAccounts(team, from, [account(theirs)]), undefined);
  // The same email, but paid for each turn.
  const paid = { ...account(theirs), billing: 'api' as const };
  const alone = { accountId: mine };
  assert.equal(translateAccounts(alone, from, [paid]), undefined);
  assert.deepEqual(translateAccounts(alone, from, [paid, account(server)]), { accountId: server });
});

test('only a new chat can be started through placement', () => {
  const base = { kind: 'start', computer: 'auto', project };
  assert.ok(startRequest.safeParse({ ...base, command: create() }).success);
  assert.ok(!startRequest.safeParse({ ...base, command: { kind: 'stop', id: mine } }).success);
  assert.ok(!startRequest.safeParse({ ...base, computer: '../x', command: create() }).success);
});

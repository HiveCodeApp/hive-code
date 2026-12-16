import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  deliverPlacedChat,
  placeChat,
  placementScope,
  translateAccounts,
  type Candidate,
} from '../apps/desktop/src/placement.ts';
import {
  startReply,
  startRequest,
  type HostCapacity,
  type StartRequest,
} from '../packages/contracts/src/placement.ts';
import { draftTarget } from '../packages/contracts/src/draft-target.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';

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
  const base = {
    kind: 'start',
    key: randomUUID(),
    source: 'local',
    scope: randomUUID(),
    permission: 'ask',
    accounts: [account(mine)],
    destinations: [{ computer: server, host: randomUUID() }],
    computer: 'auto',
    project: { ...project, id: 'a'.repeat(64) },
  };
  assert.ok(startRequest.safeParse({ ...base, command: create() }).success);
  for (const field of ['scope', 'source', 'permission', 'key', 'accounts', 'destinations'])
    assert.ok(!startRequest.safeParse({ ...base, [field]: undefined, command: create() }).success);
  assert.ok(!startRequest.safeParse({ ...base, project, command: create() }).success);
  assert.ok(!startRequest.safeParse({ ...base, command: { kind: 'stop', id: mine } }).success);
  assert.ok(!startRequest.safeParse({ ...base, computer: '../x', command: create() }).success);
  const accepted = { ok: true, here: false, computer: server, thread: randomUUID(), why: 'Chosen' };
  assert.ok(!startReply.safeParse(accepted).success);
  assert.ok(startReply.safeParse({ ...accepted, key: base.key, project: base.project.id }).success);
});

test('missing, changed and ambiguous projects cannot redirect a chat', () => {
  assert.ok('refused' in auto([pc({ projects: [] }), studio()]));
  assert.ok('refused' in auto([pc({ projects: [{ ...project, repo: 'other/name' }] }), studio()]));
  const duplicates = studio({
    projects: [
      { ...project, id: 'first' },
      { ...project, id: 'second' },
    ],
  });
  const chosen = placeChat({ computer: server, project, command: create() }, 'local', server, [
    pc(),
    duplicates,
  ]);
  assert.ok('refused' in chosen && /More than one/.test(chosen.refused));
});

test('automatic placement cannot export subscription order or move pay-per-token work', () => {
  const drainOrder = [mine, reviewer];
  const kept = auto([pc(), studio()], { drainOrder });
  assert.ok('id' in kept && kept.id === 'local');
  const explicit = placeChat(
    { computer: server, project, command: create({ drainOrder }) },
    'local',
    server,
    [pc(), studio()],
  );
  assert.ok('refused' in explicit && /single account/.test(explicit.refused));
  const paid = (id: string) => ({ ...account(id), billing: 'api' as const });
  const paidHosts = [pc({ accounts: [paid(mine)] }), studio({ accounts: [paid(theirs)] })];
  const automatic = auto(paidHosts);
  assert.ok('id' in automatic && automatic.id === 'local');
  const chosen = placeChat({ computer: server, project, command: create() }, 'local', server, paidHosts);
  assert.ok('id' in chosen && chosen.id === server);
  assert.ok('refused' in auto([pc(), studio()], { accountId: undefined }));
  assert.ok('refused' in auto([pc(), studio()], { reviewers: [{ provider: 'claude' }] }));
  const ambiguous = auto([pc(), studio({ accounts: [account(theirs), account(reviewer)] })]);
  assert.ok('id' in ambiguous && ambiguous.id === 'local');
});

test('placement requires the live project, permission and all selected verified identities', () => {
  const scope = randomUUID();
  const catalogProject = 'b'.repeat(64);
  const expected = {
    command: create({ reviewers: [{ provider: 'claude', accountId: reviewer }] }),
    permission: 'ask' as const,
    scope,
    catalogProject,
    accounts: [account(mine), account(reviewer, 'review@example.com')],
  };
  const [lead, worker] = expected.accounts.map((a) => ({ ...a, connected: true, verified: true }));
  const snapshot = {
    workspaceScope: scope,
    hostProjectId: catalogProject,
    permission: 'ask',
    checkingAccounts: false,
    service: { live: 0 },
    accounts: [lead, worker],
  };
  assert.equal(placementScope(snapshot, expected), scope);
  for (const changed of [
    { workspaceScope: randomUUID() },
    { workspaceScope: undefined },
    { hostProjectId: undefined },
    { hostProjectId: 'scratch' },
    { service: { writeFailed: true } },
    { checkingAccounts: true },
    { permission: 'auto' },
    { accounts: [lead] },
    ...[
      { id: randomUUID() },
      { email: 'new@example.com' },
      { billing: 'api' },
      { provider: 'codex' },
      { connected: false },
      { verified: false },
      { mismatch: true },
      { unconfirmed: true },
    ].map((change) => ({ accounts: [lead, { ...worker, ...change }] })),
  ])
    assert.equal(placementScope({ ...snapshot, ...changed }, expected), undefined);
});

test('a lost reply only reads its original scoped receipt and never forwards the prompt again', async () => {
  const key = randomUUID();
  const scope = randomUUID();
  const thread = randomUUID();
  const request = { key, scope, permission: 'ask' as const, command: create() };
  for (const committed of [true, false]) {
    const calls: string[] = [];
    const result = await deliverPlacedChat(request, 'scratch', async (path, body) => {
      calls.push(path);
      if (calls.length === 1) {
        assert.deepEqual(body, {
          key,
          scope,
          command: request.command,
          target: draftTarget(undefined, 'ask'),
        });
        throw Error('Lost reply');
      }
      assert.deepEqual(body, { scope, keys: [key] });
      return { status: 200, body: { receipts: { [key]: committed ? thread : null }, key: 'unused' } };
    });
    assert.deepEqual(calls, ['/api/p/scratch/command', '/api/p/scratch/recovery']);
    if (committed) assert.deepEqual(result, { thread });
    else assert.ok('uncertain' in result && result.uncertain);
  }
});

test('a receipt collision never confirms a different command or permits a blind retry', async () => {
  const calls: string[] = [];
  const result = await deliverPlacedChat(
    { key: randomUUID(), scope: randomUUID(), permission: 'auto', command: create() },
    undefined,
    async (path) => {
      calls.push(path);
      return { status: 409, body: 'Request ID already used' };
    },
  );
  assert.deepEqual(calls, ['/api/command']);
  assert.ok('uncertain' in result && result.uncertain);
});

const machine = (gpus: ComputeHost['gpus'] = []): ComputeHost => ({
  id: 'host',
  local: true,
  ageMs: 1000,
  cpuPercent: 10,
  memoryAvailable: 32 * 1024 ** 3,
  memoryTotal: 64 * 1024 ** 3,
  diskAvailable: 500 * 1024 ** 3,
  diskTotal: 1000 * 1024 ** 3,
  agents: 0,
  gpus,
  onBattery: false,
  gpuBusy: false,
});
const checkedCard = {
  name: 'NVIDIA GeForce RTX 4090',
  vramBytes: 24 * 1024 ** 3,
  utilization: 0.02,
  runtime: { backend: 'cuda' as const, driver: true, torch: true },
};
const training = { prompt: 'Train the PyTorch model on the GPU with CUDA' };

test('Auto sends GPU work to a computer with a free, checked GPU when the chosen one has none', () => {
  const place = auto([pc({ compute: machine([checkedCard]) }), studio({ compute: machine() })], training);
  assert.ok('id' in place);
  assert.equal(place.id, 'local');
  assert.match(place.why, /Studio would run this on its processor, so it started on This PC/);

  // Ordinary work stays on the preferred computer.
  const plain = auto([pc({ compute: machine([checkedCard]) }), studio({ compute: machine() })]);
  assert.ok('id' in plain);
  assert.equal(plain.id, server);
});

test('Auto keeps GPU work where it is when that GPU works, or when no other one is free and checked', () => {
  const both = auto(
    [pc({ compute: machine([checkedCard]) }), studio({ compute: machine([checkedCard]) })],
    training,
  );
  assert.ok('id' in both && both.id === server);
  const busy = auto(
    [pc({ compute: { ...machine([checkedCard]), gpuBusy: true } }), studio({ compute: machine() })],
    training,
  );
  assert.ok('id' in busy && busy.id === server);
  const unchecked = auto(
    [pc({ compute: machine([{ ...checkedCard, runtime: undefined }]) }), studio({ compute: machine() })],
    training,
  );
  assert.ok('id' in unchecked && unchecked.id === server);
  const waiting = auto(
    [pc({ compute: machine([checkedCard]), busy: 'Busy' }), studio({ compute: machine() })],
    training,
  );
  assert.ok('id' in waiting && waiting.id === server);
  // An owner's own choice is never second-guessed.
  const chosen = placeChat({ computer: server, project, command: create(training) }, 'local', server, [
    pc({ compute: machine([checkedCard]) }),
    studio({ compute: machine() }),
  ]);
  assert.ok('id' in chosen && chosen.id === server);
});

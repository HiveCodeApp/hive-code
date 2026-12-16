// Automatic handoffs over two real device links and pools sharing one sync folder.
// Hardware readings, the project stamp and providers are scripted. No provider CLI, account or network.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { openMachinePool } from '../apps/server/src/pool.ts';
import { separatePython } from '../apps/server/src/task-handoff.ts';
import { availableCards, taskIntent, type ComputeChoice } from '../packages/contracts/src/compute.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';
import type { Capabilities, MachineActivity } from '../packages/worker/src/pairing.ts';
import {
  currentEvidence,
  runtimeMaxAge,
  type RuntimeEvidence,
} from '../packages/worker/src/runtime-evidence.ts';
import { makeTaskProof, type TaskRoute } from '../packages/worker/src/task-proof.ts';

const GiB = 1024 ** 3;
type Card = { name: string; vramBytes: number };
const card: Card = { name: 'NVIDIA Test GPU', vramBytes: 16 * GiB };
const PROMPT = 'Render the preview frames';
const ANSWER = 'Frames rendered';

async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 1200; i++) {
    if (done()) return;
    await wait(5);
  }
  assert.fail('timed out waiting for ' + what);
}

type Setup = {
  /** Cards of the sending machine. None by default, so a GPU task cannot run on it. */
  local?: Card[];
  /** Cards the worker has and reports. */
  gpus?: Card[];
  /** Overrides for the activity the worker reports: by default idle and on mains power. */
  report?: Partial<MachineActivity>;
};

function setup(t: TestContext, { local = [], gpus = [card], report = {} }: Setup = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hive-placement-'));
  const dir = (name: string) => {
    const path = join(root, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  };
  const shared = { folder: dir('mail'), advance: 0 };
  const now = () => Date.now() + shared.advance;

  function side(name: string, cards: Card[], runtime?: RuntimeEvidence) {
    const home = dir(name);
    const project = dir(name + '-project');
    let link = openDeviceLink(home);
    const pool = openMachinePool(home);
    const host: ComputeHost = {
      local: true,
      id: 'local',
      ageMs: 0,
      agents: 0,
      gpus: cards,
      cpuPercent: 8,
      memoryAvailable: 12 * GiB,
      memoryTotal: 16 * GiB,
      diskAvailable: 80 * GiB,
      diskTotal: 120 * GiB,
      gpuBusy: false,
      onBattery: false,
    };
    const prompts: string[] = [];
    const controls: {
      preferFaster?: boolean;
      workerPaused?: boolean;
      runtime?: RuntimeEvidence;
      projectRuntime?: RuntimeEvidence;
      beforeConfirm?: (checkedAt?: number) => void;
      answer?: () => string;
    } = { runtime };
    const open = (cwd: string) => {
      let finish: NonNullable<ConstructorParameters<typeof Engine>[0]['completedTask']> | undefined;
      const workerPaused = () => !!controls.workerPaused;
      const projectCheck = () => currentEvidence(controls.projectRuntime, now());
      const hardware = (): ComputeHost => {
        const project = projectCheck();
        return {
          ...host,
          ...(separatePython(cwd) && { separatePython: true as const }),
          ...(project && { projectCheckedAt: project.checkedAt }),
          gpus: availableCards(host.gpus, [], currentEvidence(controls.runtime, now()), undefined, project),
        };
      };
      const engine = new Engine({
        completedTask: (...args) => finish?.(...args),
        db: join(home, 'threads.db'),
        cwd,
        available: ['demo'],
        connected: () => true,
        autoTitles: () => false,
        hardware,
        workerPaused,
        blocked: () => null,
        run: async ({ prompt, emit, onSteer, confirmHardware, projectCheckedAt }) => {
          // Simulate the account opening between admission and the final check at provider launch.
          controls.beforeConfirm?.(projectCheckedAt);
          confirmHardware?.();
          onSteer?.(async () => {});
          prompts.push(prompt);
          emit({ type: 'text', text: controls.answer?.() ?? ANSWER });
        },
      });
      const service = link.tasks({
        cwd,
        folder: () => shared.folder,
        engine,
        pool: () => pool.machines(now()),
        blocked: () => false,
        local: hardware,
        workerPaused,
        preferFaster: () => !!controls.preferFaster,
        offerChecks: () => {
          const projectRuntime = projectCheck();
          return projectRuntime ? { projectRuntime } : {};
        },
        permission: () => 'ask',
        notify: () => {},
        stamp: async () => 'a'.repeat(40),
        intervalMs: 5,
        now,
      });
      finish = service.recordLocal;
      return { engine, service };
    };
    let live = open(project);
    const close = async () => {
      await live.service.close();
      await live.engine.close();
    };
    return {
      get link() {
        return link;
      },
      project,
      pool,
      controls,
      prompts,
      host,
      get engine() {
        return live.engine;
      },
      get service() {
        return live.service;
      },
      request: (body: unknown) => live.service.request(body),
      phase: () => live.service.state()?.phase,
      /** Reopen the service, engine and device database on the same storage. */
      async reopen(cwd = project) {
        await close();
        link.close();
        link = openDeviceLink(home);
        live = open(cwd);
      },
      async close() {
        await close();
        pool.close();
        link.close();
      },
    };
  }

  const sender = side('a', local);
  const worker = side('b', gpus, report.runtime);
  const capabilities = (cards: Card[]): Capabilities => ({
    os: 'linux',
    arch: 'x64',
    logicalCores: 8,
    memoryBytes: 16 * GiB,
    gpus: cards,
    encoders: [],
  });
  const activity = (cards: Card[]): MachineActivity => ({
    agents: 0,
    cpuPercent: 8,
    gpuBusy: false,
    gpuLoad: cards.map(() => ({ freeBytes: 12 * GiB, utilization: 0.05 })),
    memoryAvailable: 10 * GiB,
    diskTotal: 300 * GiB,
    diskAvailable: 90 * GiB,
    onBattery: false,
  });
  /** Normal pairing: invitation, signed reply, local approval, then one verified report. */
  const pair = (host: typeof sender, device: typeof sender, cards: Card[]) => {
    const code = host.link.request({ kind: 'invite' }).code;
    const reply = device.link.request({ kind: 'join', name: 'fixture', code });
    host.link.request({ kind: 'submit', code: reply.code });
    host.link.request({ kind: 'approve', id: device.link.deviceId });
    const [target] = reply.targets;
    assert.ok(host.link.accept(device.link.report(target, capabilities(cards), activity(cards))));
    return target;
  };
  const hub = pair(sender, worker, gpus);
  pair(worker, sender, local);

  t.after(async () => {
    await sender.close().catch(() => {});
    await worker.close().catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  const peer = worker.link.deviceId;
  return {
    shared,
    sender,
    worker,
    peer,
    other: dir('other-project'),
    placement: () => sender.service.placement(),
    permit: (enabled: boolean, id = peer) => sender.request({ kind: 'placement', id, enabled }),
    scope: (previous: string, scope: string) => sender.request({ kind: 'scope', id: peer, previous, scope }),
    /** The worker arms for the sender and its grant arrives in a signed report. */
    async arm(prompt = PROMPT, compute: ComputeChoice = 'gpu') {
      await worker.request({ kind: 'allow', peer: sender.link.deviceId, provider: 'demo' });
      const taskGrant = worker.service.grant();
      assert.ok(taskGrant, 'the worker holds a grant');
      assert.ok(
        sender.link.accept(
          worker.link.report(hub, capabilities(gpus), { ...activity(gpus), ...report, taskGrant }),
        ),
        'the sender accepts the report that carries the grant',
      );
      assert.deepEqual(sender.pool.machines()[0].activity?.taskGrant, taskGrant);
      return {
        kind: 'send',
        peer,
        code: taskGrant.code,
        provider: 'demo',
        prompt,
        compute,
        automatic: true,
      };
    },
    /** A refused send leaves no thread, no run and no state on either machine. */
    async untouched() {
      await wait(60);
      assert.equal(sender.service.state(), null);
      assert.deepEqual(sender.engine.list, []);
      assert.deepEqual(worker.engine.list, []);
      assert.deepEqual(sender.prompts, []);
      assert.deepEqual(worker.prompts, []);
    },
  };
}

type Pair = ReturnType<typeof setup>;

// Only local timings are seeded. Every peer time and link cost must come from a delivered reply.
async function measure(h: Pair, prompt: string, use: 'cpu' | 'gpu') {
  await h.permit(true);
  h.sender.controls.preferFaster = true;
  const intent = taskIntent(prompt);
  for (const elapsed of [40_000, 45_000, 50_000])
    h.sender.service.recordLocal('demo', { intent, use: 'cpu' }, elapsed);
  for (let i = 0; i < 3; i++) {
    const send = await h.arm(prompt, 'auto');
    await assert.rejects(h.sender.request(send), /Placement changed/, 'too few peer samples');
    await h.sender.request({ ...send, automatic: undefined });
    await until(() => h.sender.phase() === 'done' && h.worker.phase() === 'done', 'manual measurement');
  }
  const { costs, durations } = h.placement();
  assert.equal(costs[h.peer].samples, 3);
  assert.equal(costs[h.peer].successRate, 1);
  assert.equal(durations?.local?.[`demo:${intent.workload}:cpu:any:plain`]?.samples, 3);
  assert.equal(durations?.[h.peer]?.[`demo:${intent.workload}:${use}:any:plain`]?.samples, 3);
}

// Both copies of the receipt must cover the exact automatic route, including the agreed
// compute mode or the timestamp of the project check, even when the user chose Auto.
async function deliver(h: Pair, send: Awaited<ReturnType<Pair['arm']>>, route: TaskRoute) {
  const id = await h.sender.request(send);
  await until(() => h.sender.phase() === 'done' && h.worker.phase() === 'done', 'automatic delivery');
  const record = h.sender.engine.list.find((thread) => thread.id === id);
  assert.ok(record?.paired?.delivered);
  const { transfer, worker, leaseId, generation, fence, requestHash, ...details } = record.paired.proof;
  const expected = makeTaskProof(
    { transfer, worker, leaseId, generation, fence },
    { ...details, prompt: send.prompt, compute: send.compute, automatic: true, route },
  );
  assert.equal(requestHash, expected.requestHash);
  const execution = h.worker.engine.list.find((thread) => thread.transferId === transfer);
  assert.ok(execution?.paired?.delivered);
  assert.deepEqual(execution.paired.proof, expected);
  assert.equal(record.paired.digest, execution.paired.digest);
  assert.equal(record.paired.use, execution.lastCompute?.use);
  assert.equal(record.paired.use, route.faster ?? 'gpu');
  assert.deepEqual(h.sender.prompts, []);
  return record;
}

test('a measured CPU task moves only with a current offer and faster routing enabled', async (t) => {
  const h = setup(t, { gpus: [] });
  const prompt = 'Run the unit tests for the sum of squares from 1 to 100';
  h.worker.controls.answer = () => {
    let sum = 0;
    for (let i = 1; i <= 100; i++) sum += i * i;
    return String(sum);
  };
  await measure(h, prompt, 'cpu');
  await h.scope('all', 'build-test');
  const send = await h.arm(prompt, 'auto');
  h.sender.controls.preferFaster = false;
  await assert.rejects(h.sender.request(send), /Placement changed/);
  h.sender.controls.preferFaster = true;
  await assert.rejects(h.sender.request({ ...send, compute: 'cpu' }), /Placement changed/);
  const record = await deliver(h, send, { faster: 'cpu' });
  assert.deepEqual(
    record.messages.filter((m) => m.role === 'assistant').map((m) => m.text),
    ['338350'],
  );
  assert.equal(h.placement().durations?.[h.peer]?.['demo:test:cpu:any:plain'].samples, 4);

  const stale = await h.arm(prompt, 'auto');
  h.shared.advance = 31_000;
  await assert.rejects(h.sender.request(stale), /Placement changed/);
  assert.equal(h.worker.prompts.length, 4);
});

test('a measured GPU win over local CPU is rechecked while connecting and before launch', async (t) => {
  const h = setup(t, {
    report: { runtime: { checkedAt: Date.now() - 100, cards: [{ backend: 'cuda', driver: true }] } },
  });
  await measure(h, PROMPT, 'gpu');
  await deliver(h, await h.arm(PROMPT, 'auto'), { faster: 'gpu' });
  const previous = h.placement();

  await h.sender.request(await h.arm(PROMPT, 'auto'));
  h.sender.controls.preferFaster = false;
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'speed disabled');
  assert.match(h.sender.service.state()!.message, /turned off/);
  h.sender.controls.preferFaster = true;

  // The card still fits generic graphics work, but the driver check has disappeared.
  h.worker.controls.beforeConfirm = () => {
    h.worker.controls.runtime = undefined;
  };
  await h.sender.request(await h.arm(PROMPT, 'auto'));
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'driver proof lost');
  assert.equal(h.worker.controls.runtime, undefined);
  assert.equal(h.worker.prompts.length, 4);
  assert.deepEqual(h.placement(), previous);
});

test('a measured CPU route cannot silently switch to a newly available GPU', async (t) => {
  const h = setup(t, { gpus: [] });
  await measure(h, PROMPT, 'cpu');
  const previous = h.placement();
  h.worker.controls.beforeConfirm = () => {
    h.worker.host.gpus = [card];
  };
  await h.sender.request(await h.arm(PROMPT, 'auto'));
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'compute changed');
  assert.equal(h.worker.host.gpus.length, 1);
  assert.equal(h.worker.prompts.length, 3);
  assert.deepEqual(h.placement(), previous);
});

test('automatic handoff is off by default and kept per project', async (t) => {
  const h = setup(t);
  assert.deepEqual(h.placement(), { allowed: [], costs: {} });

  await h.permit(true);
  await h.permit(true);
  assert.deepEqual(h.placement().allowed, [h.peer]);
  // Permission runs one way: the worker has allowed nothing of its own.
  assert.deepEqual(h.worker.service.placement().allowed, []);

  await h.sender.reopen();
  assert.deepEqual(h.placement().allowed, [h.peer], 'it survives a restart');

  // Another project on the same machine starts off, and its own choice stays its own.
  await h.sender.reopen(h.other);
  assert.deepEqual(h.placement().allowed, []);
  await h.permit(true);
  assert.deepEqual(h.placement().allowed, [h.peer]);
  await h.permit(false);
  assert.deepEqual(h.placement().allowed, []);
  await h.sender.reopen();
  assert.deepEqual(h.placement().allowed, [h.peer], 'turning it off elsewhere left this project alone');

  await h.permit(false);
  await h.permit(false);
  assert.deepEqual(h.placement().allowed, []);
  await h.sender.reopen();
  assert.deepEqual(h.placement().allowed, [], 'off survives a restart too');
});

test('only a trusted worker can be authorized, and revoking it withdraws the permission', async (t) => {
  const h = setup(t);
  for (const body of [
    { kind: 'placement', id: randomBytes(32).toString('base64url'), enabled: true },
    { kind: 'placement', id: h.sender.link.deviceId, enabled: true },
    { kind: 'placement', id: 'short', enabled: true },
    { kind: 'placement', id: h.peer },
    { kind: 'placement', id: h.peer, enabled: 'yes' },
    { kind: 'placement', enabled: true },
  ])
    await assert.rejects(h.sender.request(body), 'accepted ' + JSON.stringify(body));
  assert.deepEqual(h.placement().allowed, []);

  // Authorized in two projects, then trust ends once for the whole device.
  await h.permit(true);
  await h.scope('all', 'gpu');
  await h.sender.reopen(h.other);
  await h.permit(true);
  await h.scope('all', 'required');
  h.sender.link.request({ kind: 'revoke', id: h.peer });
  assert.deepEqual(h.placement().allowed, []);
  assert.equal(h.placement().scopes, undefined);
  await assert.rejects(h.scope('all', 'gpu'));
  await assert.rejects(h.permit(true));
  await h.sender.reopen();
  assert.deepEqual(h.placement().allowed, []);
  assert.equal(h.placement().scopes, undefined);
  await assert.rejects(h.permit(true));
  assert.deepEqual(h.placement().allowed, []);
});

test('only a current scope edit for an authorized worker can change automatic routing', async (t) => {
  const h = setup(t);
  await assert.rejects(h.scope('all', 'gpu'));
  assert.deepEqual(h.placement().allowed, []);
  await h.permit(true);
  const preview = () => h.sender.service.previewPlacement(h.sender.pool.machines());
  assert.equal(preview().scopes, undefined);
  await assert.rejects(h.sender.request({ kind: 'scope', id: h.peer, scope: 'gpu' }));
  await assert.rejects(h.scope('all', 'unknown'));
  await h.scope('all', 'gpu');
  assert.deepEqual(preview().scopes, { [h.peer]: 'gpu' });
  await assert.rejects(h.scope('all', 'build-test'), 'a stale edit replaced the newer choice');
  assert.deepEqual(h.placement().scopes, { [h.peer]: 'gpu' });
  await h.scope('gpu', 'all');
  assert.deepEqual(h.placement(), { allowed: [h.peer], costs: {} });
  assert.equal(preview().scopes, undefined);
});

test('routing scopes survive restart, belong to one project and reset when permission ends', async (t) => {
  const h = setup(t);
  await h.permit(true);
  await h.scope('all', 'required');
  await h.permit(true);
  await h.sender.reopen();
  assert.deepEqual(h.placement().scopes, { [h.peer]: 'required' });
  await h.sender.reopen(h.other);
  await assert.rejects(h.scope('all', 'gpu'));
  await h.permit(true);
  assert.equal(h.placement().scopes, undefined);
  await h.scope('all', 'build-test');

  await h.sender.reopen();
  assert.deepEqual(h.placement().scopes, { [h.peer]: 'required' });
  await h.permit(false);
  assert.equal(h.placement().scopes, undefined);
  await h.permit(true);
  assert.deepEqual(h.placement(), { allowed: [h.peer], costs: {} });
  await h.sender.reopen(h.other);
  assert.deepEqual(h.placement().scopes, { [h.peer]: 'build-test' });
});

test('a build and test restriction leaves the GPU grant available for an explicit send', async (t) => {
  const h = setup(t);
  await h.permit(true);
  await h.scope('all', 'build-test');
  const send = await h.arm();
  await assert.rejects(h.sender.request(send), /Placement changed/);
  await h.untouched();
  assert.equal(h.worker.service.grant()?.code, send.code);
  await h.sender.request({ ...send, automatic: undefined });
  await until(() => h.sender.phase() === 'done', 'explicit GPU send');
  assert.equal(h.worker.prompts.length, 1);
});

test('a worker restricted to required GPU tasks can receive one automatically', async (t) => {
  const h = setup(t);
  await h.permit(true);
  await h.scope('all', 'required');
  await h.sender.request(await h.arm());
  await until(() => h.sender.phase() === 'done', 'automatic GPU send');
  assert.equal(h.worker.prompts.length, 1);
  assert.equal(h.worker.engine.list[0].lastCompute?.use, 'gpu');
});

test('an automatic send needs explicit permission, even with a real grant and no local GPU', async (t) => {
  const h = setup(t);
  const send = await h.arm();
  await assert.rejects(h.sender.request(send));

  // Neither the worker's own permission nor this machine's permission for another project counts.
  await h.worker.request({ kind: 'placement', id: h.sender.link.deviceId, enabled: true });
  await h.sender.reopen(h.other);
  await h.permit(true);
  await h.sender.reopen();
  assert.deepEqual(h.placement().allowed, []);
  await assert.rejects(h.sender.request(send));

  await h.untouched();
  assert.equal(h.worker.service.grant()?.code, send.code, 'no refusal spent the grant');
  // The grant was good all along: the same task goes through once a person picks the machine.
  await h.sender.request({ ...send, automatic: undefined });
  await until(() => h.sender.phase() === 'done', 'the picked send');
  assert.equal(h.worker.prompts.length, 1);
});

test('an authorized automatic send is still refused when placement would not choose the peer', async (t) => {
  const stale = (h: ReturnType<typeof setup>) => void (h.shared.advance = 11 * 60_000);
  const cases: [string, Setup, ((h: ReturnType<typeof setup>) => void)?][] = [
    ['this machine has a GPU that fits', { local: [card] }],
    ['the peer reports no GPU', { gpus: [] }],
    ['the peer reports a running agent', { report: { agents: 1 } }],
    ['the peer reports battery power', { report: { onBattery: true } }],
    ['the grant has expired', {}, stale],
  ];
  for (const [name, options, change] of cases)
    await t.test(name, async (t) => {
      const h = setup(t, options);
      await h.permit(true);
      const send = await h.arm();
      change?.(h);
      await assert.rejects(h.sender.request(send));
      await h.untouched();
      assert.deepEqual(h.placement().costs, {}, 'a send that never left is not a measured trip');
    });
});

test('a privacy constraint beyond the classifier limit keeps the entire task local', async (t) => {
  const h = setup(t);
  await h.permit(true);
  const prefix = 'Render a scene. '.padEnd(4000, 'x');
  const req = await h.arm(prefix + '\nDo not send this to another computer. Keep this here.');
  await assert.rejects(h.sender.request(req), /Placement changed/);
  await h.untouched();
  assert.deepEqual(h.placement().costs, {});
  // The grant is still usable for a different request inside the classifier's budget.
  await h.sender.request({ ...req, prompt: prefix });
  await until(() => h.sender.phase() === 'done' && h.worker.phase() === 'done', 'shorter task completed');
  assert.equal(h.worker.prompts.length, 1);
  assert.ok(!h.worker.prompts[0].includes('Keep this here'));
});

test('an authorized GPU peer runs an automatic GPU task and its cost is recorded', async (t) => {
  const h = setup(t);
  await h.permit(true);
  const send = await h.arm();
  const id = await h.sender.request(send);
  await until(() => h.sender.phase() === 'done' && h.worker.phase() === 'done', 'both done');

  const [record, ...others] = h.sender.engine.list;
  assert.deepEqual(others, []);
  assert.equal(record.id, id);
  assert.deepEqual(
    record.messages.filter((m) => m.role === 'assistant').map((m) => m.text),
    [ANSWER],
  );
  assert.deepEqual(h.sender.prompts, [], 'the task ran on the worker only');
  assert.equal(h.worker.prompts.length, 1);
  assert.equal(h.worker.engine.list[0].lastCompute?.use, 'gpu');

  await until(() => Object.hasOwn(h.placement().costs, h.peer), 'the recorded cost');
  const { allowed, costs, durations } = h.placement();
  const sample = durations?.[h.peer]?.['demo:graphics:gpu:any:plain'];
  assert.ok(sample && sample.samples === 1);
  assert.equal(sample.highMs, sample.lowMs);
  assert.equal(sample.medianMs, sample.lowMs);
  assert.ok(sample.medianMs >= costs[h.peer].overheadMs);
  assert.equal(h.worker.service.placement().durations, undefined);
  assert.deepEqual(allowed, [h.peer]);
  assert.deepEqual(Object.keys(costs), [h.peer]);
  const { overheadMs, ...cost } = costs[h.peer];
  assert.deepEqual(cost, { samples: 1, successRate: 1 });
  assert.ok(Number.isSafeInteger(overheadMs) && overheadMs >= 0 && overheadMs < 60_000, String(overheadMs));
  // The cost belongs to the link, not to the service that measured it.
  await h.sender.reopen();
  assert.deepEqual(h.placement(), { allowed, costs, durations });
  await h.sender.reopen(h.other);
  assert.equal(h.placement().durations, undefined);
  await h.sender.reopen();
  assert.deepEqual(h.placement().durations, durations);

  // Permission is not a standing grant: the spent code starts nothing more.
  await assert.rejects(h.sender.request(send));
  await wait(60);
  assert.equal(h.worker.prompts.length, 1);
  assert.equal(h.sender.engine.list.length, 1);

  // Revoking the worker forgets what was measured about it as well.
  h.sender.link.request({ kind: 'revoke', id: h.peer });
  assert.deepEqual(h.placement(), { allowed: [], costs: {} });
});

test('a worker that went on battery after granting refuses without hurting its connection score', async (t) => {
  const h = setup(t);
  await h.permit(true);
  const req = await h.arm();
  h.worker.host.onBattery = true;
  await h.sender.request(req);
  await until(() => h.sender.phase() === 'failed', 'refused');
  assert.deepEqual(h.worker.prompts, []);
  assert.deepEqual(h.placement().costs, {});
});

test('pausing a worker hides its offer and refuses a previously signed grant', async (t) => {
  const h = setup(t);
  await h.permit(true);
  const send = await h.arm();
  h.worker.controls.workerPaused = true;
  assert.equal(h.worker.service.grant(), undefined);
  await h.sender.request(send);
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'worker paused');
  assert.deepEqual(h.worker.prompts, []);
  assert.deepEqual(h.worker.engine.list, []);
  assert.deepEqual(h.placement().costs, {});
});

test('a capacity fallback stops when the local GPU becomes available while connecting', async (t) => {
  const h = setup(t, { local: [card] });
  h.sender.host.gpuBusy = true;
  await h.permit(true);
  await h.sender.request(await h.arm());
  h.sender.host.gpuBusy = false;
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'local GPU available');
  assert.match(h.sender.service.state()!.message, /available here/);
  assert.deepEqual(h.worker.engine.list, []);
  assert.deepEqual(h.worker.prompts, []);
  assert.deepEqual(h.placement().costs, {});
});

test('withdrawing automatic placement while connecting stops before dispatch', async (t) => {
  const h = setup(t);
  await h.permit(true);
  const req = await h.arm();
  await h.sender.request(req);
  await h.permit(false);
  await until(() => h.sender.phase() === 'failed', 'withdrawal');
  assert.match(h.sender.service.state()!.message, /turned off/);
  assert.deepEqual(h.worker.prompts, []);
  assert.deepEqual(h.placement().costs, {});
});
test('narrowing routing to builds and tests while connecting stops a GPU dispatch', async (t) => {
  const h = setup(t);
  await h.permit(true);
  await h.sender.request(await h.arm());
  await h.scope('all', 'build-test');
  await until(() => h.sender.phase() === 'failed', 'scope change');
  assert.deepEqual(h.placement().allowed, [h.peer]);
  assert.deepEqual(h.worker.prompts, []);
  assert.deepEqual(h.placement().costs, {});
});
test('a missing handshake counts as a link failure and survives reopening', async (t) => {
  const h = setup(t);
  await h.permit(true);
  const req = await h.arm();
  await h.worker.service.close();
  await h.sender.request(req);
  h.shared.advance += 181000;
  await until(() => h.sender.phase() === 'failed', 'timeout');
  assert.equal(h.placement().costs[h.peer].successRate, 0);
  assert.equal(h.placement().durations, undefined);
  await h.sender.reopen();
  assert.equal(h.placement().costs[h.peer].samples, 1);
});

test('a separate Python environment on either side prevents automatic PyTorch handoff without spending the grant', async (t) => {
  for (const side of ['sender', 'worker'] as const) {
    await t.test(side, async (ctx) => {
      const h = setup(ctx, {
        report: { runtime: { checkedAt: Date.now() - 100, cards: [{ backend: 'cuda', torch: true }] } },
      });
      await h.permit(true);
      mkdirSync(join(h[side].project, '.venv'));
      const send = { ...(await h.arm()), prompt: 'Train a PyTorch model using CUDA' };
      assert.equal(h.worker.service.grant()?.separatePython, side === 'worker' ? true : undefined);
      assert.equal(h.placement().separatePython, side === 'sender' ? true : undefined);
      await assert.rejects(h.sender.request(send), /Placement changed/);
      await h.untouched();
      assert.equal(h.worker.service.grant()?.code, send.code);
      assert.equal(h.placement().durations, undefined);
      await h.sender.request({
        ...send,
        prompt: 'Run the unit tests',
        compute: 'auto',
        automatic: undefined,
      });
      await until(() => h.sender.phase() === 'done', 'manual CPU request completed');
    });
  }
});

test('an environment created after the grant is caught at worker admission', async (t) => {
  const h = setup(t, {
    report: { runtime: { checkedAt: Date.now() - 100, cards: [{ backend: 'cuda', torch: true }] } },
  });
  await h.permit(true);
  const send = { ...(await h.arm()), prompt: 'Train a PyTorch model using CUDA' };
  mkdirSync(join(h.worker.project, '.venv'));
  await h.sender.request(send);
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'environment mismatch');
  assert.deepEqual(h.worker.prompts, []);
  assert.equal(h.placement().durations, undefined);
});

async function projectOffer(t: TestContext, age = 1000) {
  const h = setup(t);
  await h.permit(true);
  for (const side of [h.sender, h.worker]) mkdirSync(join(side.project, '.venv'));
  const proof: RuntimeEvidence = {
    checkedAt: Date.now() - age,
    cards: [{ backend: 'cuda', torch: true }],
  };
  h.worker.controls.projectRuntime = proof;
  const send = await h.arm('Train a PyTorch model using CUDA');
  const activity = h.sender.pool.machines()[0].activity;
  assert.equal(activity?.runtime, undefined, 'no host PyTorch check');
  assert.equal(activity?.taskGrant?.separatePython, true);
  assert.deepEqual(activity?.taskGrant?.projectRuntime, proof);
  return { h, send, proof };
}

test('a signed project check authorizes the matching .venv GPU task through provider launch', async (t) => {
  const { h, send, proof } = await projectOffer(t);
  const checks: (number | undefined)[] = [];
  h.worker.controls.beforeConfirm = (checkedAt) => checks.push(checkedAt);
  await deliver(h, send, { projectCheckedAt: proof.checkedAt });
  assert.deepEqual(checks, [proof.checkedAt]);
  assert.equal(h.worker.engine.list[0].lastCompute?.projectRuntime, true);
  assert.equal(h.worker.prompts.length, 1);
  assert.equal(h.placement().durations?.[h.peer]?.['demo:ml:gpu:cuda:torch']?.samples, 1);
});

test('the project check can expire while the signed report and grant are still fresh', async (t) => {
  const { h, send } = await projectOffer(t, runtimeMaxAge - 15_000);
  h.shared.advance = 15_000;
  const grant = h.sender.pool.machines(Date.now() + h.shared.advance)[0].activity?.taskGrant;
  assert.equal(grant?.code, send.code);
  assert.equal(grant?.projectRuntime, undefined);
  await assert.rejects(h.sender.request(send), /Placement changed/);
  await h.untouched();
  assert.equal(h.worker.service.grant()?.code, send.code);
});

test('a new passing project check cannot substitute for the one offered at admission', async (t) => {
  const { h, send, proof } = await projectOffer(t);
  h.worker.controls.projectRuntime = { ...proof, checkedAt: proof.checkedAt + 1 };
  await h.sender.request(send);
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'project check changed');
  assert.deepEqual(h.worker.engine.list, []);
  assert.deepEqual(h.worker.prompts, []);
  assert.equal(h.placement().durations, undefined);
});

test('the worker checks the same project timestamp and PyTorch result again at launch', async (t) => {
  for (const change of ['replaced', 'failed', 'expired'] as const) {
    await t.test(change, async (ctx) => {
      const { h, send, proof } = await projectOffer(ctx, runtimeMaxAge - 15_000);
      const checks: (number | undefined)[] = [];
      h.worker.controls.beforeConfirm = (checkedAt) => {
        checks.push(checkedAt);
        if (change === 'expired') h.shared.advance = 15_000;
        else if (change === 'replaced')
          h.worker.controls.projectRuntime = { ...proof, checkedAt: proof.checkedAt + 1 };
        else h.worker.controls.projectRuntime = { ...proof, cards: [{ backend: 'cuda', torch: false }] };
      };
      await h.sender.request(send);
      await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'launch refused');
      assert.deepEqual(checks, [proof.checkedAt]);
      assert.deepEqual(h.worker.prompts, []);
      assert.deepEqual(h.sender.prompts, []);
      assert.equal(h.placement().durations, undefined);
      assert.deepEqual(h.placement().costs, {});
    });
  }
});

test('only a completed first local turn contributes its own project timing', async (t) => {
  const h = setup(t);
  const id = h.sender.engine.command('local-1', {
    kind: 'create',
    provider: 'demo',
    prompt: 'Run the unit tests',
  });
  await wait(20);
  h.sender.engine.tick();
  await until(() => h.sender.engine.list[0].status === 'idle', 'local task');
  const durations = h.placement().durations;
  const sample = durations?.local?.['demo:test:cpu:any:plain'];
  assert.ok(sample && sample.samples === 1 && sample.medianMs >= 10);
  assert.equal(h.worker.service.placement().durations, undefined);
  h.sender.engine.command('local-2', { kind: 'send', id, prompt: 'Run the unit tests', mode: 'queue' });
  h.sender.engine.tick();
  await until(() => h.sender.engine.list[0].status === 'idle', 'follow-up');
  assert.deepEqual(h.placement().durations, durations);
  await h.sender.reopen(h.other);
  assert.equal(h.placement().durations, undefined);
  await h.sender.reopen();
  assert.deepEqual(h.placement().durations, durations);
});

test('a measured CPU move stops before the prompt if a local GPU becomes free during connection', async (t) => {
  const h = setup(t, { gpus: [] });
  await measure(h, PROMPT, 'cpu');
  await h.sender.request(await h.arm(PROMPT, 'auto'));
  h.sender.host.gpus = [card];
  await until(() => h.sender.phase() === 'failed' && h.worker.phase() === 'failed', 'local capacity changed');
  assert.match(h.sender.service.state()!.message, /time advantage/);
  assert.equal(h.worker.prompts.length, 3);
  assert.equal(h.placement().costs[h.peer].samples, 3);
});

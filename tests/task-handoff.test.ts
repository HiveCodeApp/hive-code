// One project task handed from this device to a paired worker, end to end: two device
// links with separate trust stores and pools, the real task channel over one shared sync
// folder, and a real Engine on each side running a scripted adapter in place of each provider.
// No provider CLI, account or network is involved.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { openDeviceLink } from '../apps/server/src/device-link.ts';
import { openMachinePool } from '../apps/server/src/pool.ts';
import { Engine } from '../packages/core/src/engine.ts';
import type { ComputeHost } from '../packages/worker/src/compute-fit.ts';
import type { Capabilities, MachineActivity } from '../packages/worker/src/pairing.ts';
import { openWorkspaces } from '../packages/worker/src/workspaces.ts';

const GiB = 1024 ** 3;
const card = { name: 'NVIDIA Test GPU', vramBytes: 16 * GiB };
// Distinct markers, so a leak of either the request or the response is visible.
const PROMPT = 'Summarize the notes for marker-zebra-quartz';
const ANSWER = 'Finished marker-amber-falcon';
const SECRET = /zebra-quartz|amber-falcon|PRIVATE KEY|privateKey/;

async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 1200; i++) {
    if (done()) return;
    await wait(5);
  }
  assert.fail('timed out waiting for ' + what);
}

// Both machines create the same commit independently, with no shared Git objects.
function git(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const date = '2025-01-01T00:00:00Z';
  return execFileSync(
    'git',
    ['-c', 'user.name=Hive', '-c', 'user.email=paired@example.invalid', '-c', 'core.autocrlf=false', ...args],
    {
      cwd,
      timeout: 10000,
      windowsHide: true,
      encoding: 'utf8',
      env: {
        ...env,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0',
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
    },
  ).trim();
}

type Setup = {
  /** Cards the worker reports and owns. An empty list is a CPU-only worker. */
  gpus?: { name: string; vramBytes: number }[];
  /** Cards the worker really has, when that differs from its report. */
  actual?: { name: string; vramBytes: number }[];
  /** Pair in one direction only: the worker reports to the sender and nothing else. */
  oneWay?: boolean;
  /** Exercise real revision checks and a worker checkout with the scripted Claude adapter. */
  cpuFixture?: boolean;
};

function setup(
  t: TestContext,
  { gpus = [card], actual = gpus, oneWay = false, cpuFixture = false }: Setup = {},
) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'hive-task-')));
  const dir = (name: string) => {
    const path = join(root, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  };
  const folder = dir('mail');
  const shared = {
    permission: 'ask' as 'ask' | 'auto',
    advance: 0,
    folder,
    hold: false,
    answer: ANSWER,
  };

  function side(name: string, cards: { name: string; vramBytes: number }[]) {
    const home = dir(name);
    const cwd = dir(name + '-project');
    if (cpuFixture) {
      git(cwd, 'init', '-q', '-b', 'main');
      writeFileSync(join(cwd, 'fixture.json'), JSON.stringify([3, 4, 12]));
      git(cwd, 'add', 'fixture.json');
      git(cwd, 'commit', '-qm', 'input');
    }
    const book = cpuFixture
      ? openWorkspaces(home, cwd, async () => ({ bavail: 80 * GiB, blocks: 120 * GiB, bsize: 1 }))
      : undefined;
    const acquisitions: { id: string; fromLead?: string; expectedBase?: string }[] = [];
    const link = openDeviceLink(home);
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
      onBattery: null,
    };
    const prompts: string[] = [];
    const releases: (() => void)[] = [];
    const flags = {
      busy: false,
      aborted: 0,
      notified: 0,
      revision: 'a'.repeat(40) as string | null,
      checking: undefined as Promise<void> | undefined,
      folder: undefined as string | undefined,
      moveBeforeCheckout: false,
    };
    const open = () =>
      new Engine({
        db: join(home, 'threads.db'),
        cwd,
        available: ['demo', 'codex', 'claude'],
        connected: () => true,
        autoTitles: () => false,
        hardware: () => host,
        blocked: () => null,
        workspace: book
          ? (id, signal, fromLead, expectedBase) => {
              acquisitions.push({ id, fromLead, expectedBase });
              if (flags.moveBeforeCheckout) git(cwd, 'commit', '--allow-empty', '-qm', 'new revision');
              return book.acquire(id, signal, fromLead, expectedBase);
            }
          : undefined,
        run: async ({ cwd, prompt, provider, emit, signal, onSteer }) => {
          onSteer?.(async () => {});
          prompts.push(prompt);
          let text = shared.answer;
          if (cpuFixture && provider === 'claude') {
            text = execFileSync(
              process.execPath,
              [
                '-e',
                "const values=JSON.parse(require('node:fs').readFileSync('fixture.json','utf8'));console.log(values.reduce((sum,x)=>sum+x*x,0))",
              ],
              { cwd, encoding: 'utf8', timeout: 5000, windowsHide: true },
            ).trim();
            // The partial file must survive an interruption while the answer is still held.
            writeFileSync(join(cwd, 'result.txt'), text);
          }
          if (shared.hold)
            await new Promise<void>((resolve) => {
              releases.push(resolve);
              signal.addEventListener('abort', () => resolve(), { once: true });
            });
          if (signal.aborted) {
            flags.aborted++;
            signal.throwIfAborted();
          }
          emit({ type: 'text', text });
        },
      });
    let engine = open();
    const serve = () =>
      link.tasks({
        cwd,
        workspaceBase: (id) => (book?.path(id) ? book.list().find((t) => t.id === id)?.base : undefined),
        folder: () => flags.folder ?? shared.folder,
        engine,
        pool: () => pool.machines(),
        blocked: () => flags.busy,
        permission: () => shared.permission,
        notify: () => void flags.notified++,
        stamp: cpuFixture
          ? undefined
          : async () => {
              if (flags.checking) await flags.checking;
              return flags.revision;
            },
        intervalMs: 5,
        now: () => Date.now() + shared.advance,
      });
    let service = serve();
    return {
      home,
      cwd,
      book,
      acquisitions,
      link,
      pool,
      host,
      prompts,
      releases,
      flags,
      get engine() {
        return engine;
      },
      get service() {
        return service;
      },
      state: () => service.state(),
      request: (body: unknown) => service.request(body),
      /** Stops the service and the engine, then opens both again on the same storage. */
      async restart() {
        await service.close();
        await engine.close();
        engine = open();
        service = serve();
      },
      async close() {
        releases.splice(0).forEach((release) => release());
        await service.close();
        await engine.close();
        book?.close();
        pool.close();
        link.close();
      },
    };
  }

  const sender = side('a', []);
  const worker = side('b', actual);
  const capabilities = (cards: { name: string; vramBytes: number }[]): Capabilities => ({
    os: 'linux',
    arch: 'x64',
    logicalCores: 8,
    memoryBytes: 16 * GiB,
    gpus: cards,
    encoders: [],
  });
  const activity = (cards: unknown[]): MachineActivity => ({
    agents: 0,
    cpuPercent: 8,
    gpuBusy: false,
    gpuLoad: cards.map(() => ({ freeBytes: 12 * GiB, utilization: 0.05 })),
    memoryAvailable: 10 * GiB,
    diskTotal: 300 * GiB,
    diskAvailable: 90 * GiB,
  });
  /** Normal pairing: invitation, signed reply, local approval, then one verified report. */
  const pair = (host: typeof sender, device: typeof sender, cards: typeof gpus) => {
    const code = host.link.request({ kind: 'invite' }).code;
    const reply = device.link.request({ kind: 'join', name: 'fixture', code });
    host.link.request({ kind: 'submit', code: reply.code });
    host.link.request({ kind: 'approve', id: device.link.deviceId });
    const [target] = reply.targets;
    assert.ok(host.link.accept(device.link.report(target, capabilities(cards), activity(cards))));
    return target;
  };
  const hub = pair(sender, worker, gpus);
  if (!oneWay) pair(worker, sender, []);

  t.after(async () => {
    await sender.close().catch(() => {});
    await worker.close().catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  /** Every file in the sync folder, as text. */
  const mail = () =>
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'));
  /** Carries the worker's current grant to the sender in a real signed report. */
  const publish = () => {
    const grant = worker.service.grant();
    assert.ok(grant, 'the worker holds a grant');
    assert.equal(grant.forDevice, sender.link.deviceId);
    assert.match(grant.code, /^[0-9a-f]{12}$/);
    assert.ok(grant.expiresAt > Date.now() && grant.expiresAt <= Date.now() + 10 * 60_000);
    assert.ok(
      sender.link.accept(
        worker.link.report(hub, capabilities(gpus), { ...activity(gpus), taskGrant: grant }),
      ),
      'the sender accepts the report that carries the grant',
    );
    return grant;
  };
  const allow = () => worker.request({ kind: 'allow', peer: sender.link.deviceId, provider: 'demo' });
  const task = (code: string, extra: Record<string, unknown> = {}) => ({
    kind: 'send',
    peer: worker.link.deviceId,
    code,
    provider: 'demo',
    prompt: PROMPT,
    compute: 'auto',
    ...extra,
  });
  /** Arms the worker, publishes its grant and returns a ready send request. */
  const arm = async (extra: Record<string, unknown> = {}) => {
    assert.equal(await allow(), '');
    return task(publish().code, extra);
  };
  const answers = (host: typeof sender) =>
    host.engine.list.flatMap((thread) => thread.messages.filter((m) => m.role === 'assistant'));
  const phase = (host: typeof sender) => host.state()?.phase;
  /**
   * A send that must not produce work. It may be refused at once or fail after the two
   * hosts have spoken; either way no adapter runs and no answer is recorded anywhere.
   */
  async function refused(body: unknown) {
    const id = await sender.request(body).catch(() => '');
    // A peer revoking access before a trusted channel exists cannot notify us.
    if (id) {
      await wait(200);
      shared.advance += 180001;
    }
    await until(() => [undefined, 'failed', 'done'].includes(phase(sender)), 'the refusal');
    await wait(60);
    assert.notEqual(phase(sender), 'done');
    assert.notEqual(phase(sender), 'running');
    assert.notEqual(phase(worker), 'done');
    assert.notEqual(phase(worker), 'running');
    assert.deepEqual(worker.prompts, [], 'the worker adapter never ran');
    assert.deepEqual(sender.prompts, [], 'the sender adapter never ran');
    assert.deepEqual(answers(sender), []);
    assert.deepEqual(answers(worker), []);
    for (const host of [sender, worker])
      for (const thread of host.engine.list) {
        assert.equal(thread.handoff, undefined, 'no thread is left attached to a dead run');
        assert.notEqual(thread.status, 'running');
        assert.notEqual(thread.status, 'queued');
      }
    for (const text of mail()) assert.doesNotMatch(text, SECRET);
    return id;
  }
  return { shared, sender, worker, hub, mail, publish, allow, task, arm, answers, phase, refused };
}

// Give each host a separate view of the shared folder. Deliver individual
// sealed packets without requiring a real sync client or a second computer.
function delayedSync(t: TestContext, options?: Setup) {
  const h = setup(t, options);
  const senderBox = h.shared.folder;
  const workerBox = join(senderBox, 'other');
  mkdirSync(workerBox);
  h.worker.flags.folder = workerBox;
  const relay = (skip?: string, only?: string) => {
    for (const [from, to, lane] of [
      [senderBox, workerBox, 'out'],
      [workerBox, senderBox, 'back'],
    ]) {
      for (const name of readdirSync(from)) {
        if (!name.includes('-' + lane + '-') || (skip && name.endsWith('-' + skip + '.packet'))) continue;
        if (only && !name.endsWith('-' + only + '.packet')) continue;
        if (!existsSync(join(to, name))) copyFileSync(join(from, name), join(to, name));
      }
    }
  };
  const heartbeat = async (slot: string, sync?: () => void) => {
    if (slot !== '03') h.shared.advance += 31000;
    await until(() => {
      sync?.();
      return (
        h.phase(h.sender) === 'failed' ||
        h.phase(h.worker) === 'failed' ||
        (readdirSync(senderBox).some((name) => name.endsWith('-out-' + slot + '.packet')) &&
          readdirSync(workerBox).some((name) => name.endsWith('-back-' + slot + '.packet')))
      );
    }, 'heartbeat ' + slot);
    assert.equal(h.phase(h.sender), 'running');
    assert.equal(h.phase(h.worker), 'running');
  };
  return { ...h, relay, heartbeat };
}

test('one missing heartbeat does not block later authenticated heartbeats or lose a reply', async (t) => {
  const h = delayedSync(t);
  h.shared.hold = true;
  await h.sender.request(await h.arm());
  for (const slot of ['03', '04', '05', '06']) await h.heartbeat(slot, () => h.relay('03'));
  h.worker.releases.splice(0).forEach((release) => release());
  await until(() => {
    h.relay('03');
    return h.phase(h.worker) === 'done' && h.phase(h.sender) === 'done';
  }, 'the answer and receipt');
  assert.deepEqual(
    h.answers(h.sender).map((m) => m.text),
    [ANSWER],
  );
  assert.equal(h.worker.prompts.length, 1);
});

test('late delivery of an older heartbeat cannot renew an interrupted task', async (t) => {
  const h = delayedSync(t);
  h.shared.hold = true;
  await h.sender.request(await h.arm());
  await h.heartbeat('03', () => h.relay('03'));
  await h.heartbeat('04');
  // By 62 s both monitors have received 04. At 93 s deliver only the
  // delayed 03. At 155 s more than 90 s have passed since the new heartbeat.
  await h.heartbeat('05', () => h.relay(undefined, '04'));
  await h.heartbeat('06', () => h.relay(undefined, '03'));
  await h.heartbeat('07', () => h.relay(undefined, '03'));
  h.shared.advance += 31000;
  await until(() => h.phase(h.worker) === 'failed' && h.phase(h.sender) === 'failed', 'a heartbeat timeout');
  await until(() => h.worker.flags.aborted === 1, 'the interrupted turn to stop');
  assert.deepEqual(h.answers(h.sender), []);
});

test('a saved receipt can arrive after the sender has shut down', async (t) => {
  const h = delayedSync(t);
  await h.sender.request(await h.arm());
  await until(() => {
    h.relay('62');
    return h.phase(h.sender) === 'done';
  }, 'a durable sender answer');
  assert.equal(h.phase(h.worker), 'running');
  await h.sender.service.close();
  h.relay();
  await until(() => h.phase(h.worker) === 'done', 'delayed receipt');
  assert.equal(h.worker.engine.list[0].status, 'idle');
  assert.equal(h.worker.prompts.length, 1);
  assert.equal(h.answers(h.sender).length, 1);
});

test('an old Stop cannot cancel a new Git check and shutdown waits for that check', async (t) => {
  const h = setup(t);
  await h.allow();
  const old = { kind: 'stop', run: h.worker.state()!.run };
  await h.worker.request(old);
  await until(() => !h.worker.service.busy(), 'the first grant to close');
  let release!: () => void;
  h.worker.flags.checking = new Promise<void>((resolve) => {
    release = resolve;
  });
  const rejected = assert.rejects(h.allow(), /available/);
  let closed = false;
  try {
    await assert.rejects(h.worker.request(old), /Task changed/);
    const closing = h.worker.service.close().then(() => {
      closed = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(closed, false);
    release();
    await closing;
    await rejected;
    assert.equal(h.worker.service.busy(), false);
    assert.equal(h.worker.service.grant(), undefined);
    assert.deepEqual(h.worker.prompts, []);
  } finally {
    release();
  }
});

test('a paired worker runs one task and the sender records its answer', async (t) => {
  const h = setup(t);
  h.shared.hold = true;
  assert.equal(h.sender.state(), null);
  assert.equal(h.worker.state(), null);
  assert.equal(h.worker.service.grant(), undefined);

  assert.equal(await h.allow(), '');
  const armed = h.worker.state();
  assert.ok(armed);
  assert.equal(armed.role, 'worker');
  assert.equal(armed.peer, h.sender.link.deviceId);
  assert.equal(armed.phase, 'waiting');
  assert.ok(h.worker.flags.notified > 0, 'arming notifies');
  const grant = h.publish();
  // The grant reaches the sender only through its own pool of verified reports.
  assert.deepEqual(h.sender.pool.machines()[0].activity?.taskGrant, grant);

  const id = await h.sender.request(h.task(grant.code));
  assert.match(id, /^[0-9a-f-]{36}$/);
  const record = h.sender.engine.list.find((thread) => thread.id === id);
  assert.ok(record, 'the returned id names a thread of the sender');
  assert.equal(record.provider, 'demo');
  assert.equal(record.messages.find((m) => m.role === 'user')?.text, PROMPT);

  await until(() => h.worker.prompts.length === 1, 'the worker run');
  await until(() => h.phase(h.sender) === 'running' && h.phase(h.worker) === 'running', 'both running');
  const running = h.sender.state()!;
  assert.equal(running.role, 'sender');
  assert.equal(running.peer, h.worker.link.deviceId);
  assert.equal(running.thread, id);
  assert.equal(h.worker.state()!.role, 'worker');
  assert.equal(h.worker.state()!.peer, h.sender.link.deviceId);
  assert.ok(h.worker.prompts[0].includes(PROMPT), 'the worker adapter received the prompt');
  assert.deepEqual(h.answers(h.sender), [], 'no answer before the worker finishes');
  // The request has crossed the folder by now: sealed, never readable.
  const sealed = h.mail();
  assert.ok(sealed.length >= 2, 'packets crossed the sync folder');
  for (const text of sealed) assert.doesNotMatch(text, SECRET);

  h.worker.releases.splice(0).forEach((release) => release());
  await until(() => h.phase(h.sender) === 'done' && h.phase(h.worker) === 'done', 'both done');
  const done = h.sender.state()!;
  assert.equal(done.run, running.run);
  assert.equal(done.thread, id);
  assert.equal(record.status, 'idle');
  assert.equal(record.handoff, undefined);
  assert.deepEqual(
    h.answers(h.sender).map((m) => m.text),
    [ANSWER],
  );

  // Only the worker ran anything, and exactly once.
  assert.equal(h.worker.prompts.length, 1);
  assert.deepEqual(h.sender.prompts, []);
  assert.equal(h.sender.engine.list.length, 1);
  assert.equal(h.worker.engine.list.length, 1);
  assert.equal(h.worker.engine.list[0].handoff, undefined);
  assert.ok(h.sender.flags.notified >= 2, 'each phase change notifies');

  // Neither text is in the folder or in the status either host shows.
  for (const text of h.mail()) assert.doesNotMatch(text, SECRET);
  assert.doesNotMatch(JSON.stringify([h.sender.state(), h.worker.state(), grant]), SECRET);
  // The grant was for one task.
  assert.equal(h.worker.service.grant(), undefined);
});

test('the finished answer is stored once with the sender thread and survives a restart', async (t) => {
  const h = setup(t);
  const id = await h.sender.request(await h.arm());
  await until(() => h.phase(h.sender) === 'done', 'the result');
  await h.sender.restart();
  await h.worker.restart();

  const [record, ...others] = h.sender.engine.list;
  assert.deepEqual(others, []);
  assert.equal(record.id, id);
  assert.equal(record.status, 'idle');
  assert.equal(record.handoff, undefined);
  assert.deepEqual(record.queue, []);
  assert.deepEqual(
    record.messages.filter((m) => m.role !== 'system').map((m) => [m.role, m.text]),
    [
      ['user', PROMPT],
      ['assistant', ANSWER],
    ],
  );
  // The worker keeps its own finished thread, never one that still looks live.
  const [served] = h.worker.engine.list;
  assert.equal(served.handoff, undefined);
  assert.notEqual(served.status, 'running');
  assert.notEqual(served.status, 'queued');
  // A restart never replays the task on either host.
  await wait(60);
  assert.equal(h.worker.prompts.length, 1);
  assert.deepEqual(h.sender.prompts, []);
  assert.notEqual(h.phase(h.sender), 'running');
  assert.notEqual(h.phase(h.worker), 'running');
});

test('a sender that restarts mid-run keeps an interrupted record and no answer', async (t) => {
  const h = setup(t);
  h.shared.hold = true;
  const id = await h.sender.request(await h.arm());
  await until(() => h.phase(h.worker) === 'running' && h.phase(h.sender) === 'running', 'the run');
  await h.sender.restart();

  const record = h.sender.engine.list.find((thread) => thread.id === id);
  assert.ok(record);
  assert.equal(record.handoff, undefined);
  assert.equal(record.status, 'interrupted');
  assert.deepEqual(h.answers(h.sender), []);
  assert.notEqual(h.phase(h.sender), 'running');
  assert.notEqual(h.phase(h.sender), 'done');
  // The worker is not left holding work for a sender that is gone, and a late answer
  // has no run to land in.
  await until(() => h.phase(h.worker) !== 'running', 'the worker to stop');
  assert.notEqual(h.phase(h.worker), 'done');
  await until(() => h.worker.flags.aborted === 1, 'the worker run to be aborted');
  h.worker.releases.splice(0).forEach((release) => release());
  await wait(60);
  assert.deepEqual(h.answers(h.sender), []);
  assert.deepEqual(h.sender.prompts, []);
});

test('a send without a matching published grant is refused before anything is written', async (t) => {
  const h = setup(t);
  const stray = randomBytes(6).toString('hex');
  // Nothing armed.
  await assert.rejects(h.sender.request(h.task(stray)));
  // Armed, but the grant has not reached the sender.
  assert.equal(await h.allow(), '');
  const grant = h.worker.service.grant();
  assert.ok(grant);
  await assert.rejects(h.sender.request(h.task(grant.code)));
  // Published, but the request names another code or another device.
  h.publish();
  await assert.rejects(h.sender.request(h.task(stray)));
  await assert.rejects(h.sender.request(h.task(grant.code, { peer: h.sender.link.deviceId })));
  await assert.rejects(h.sender.request(h.task(grant.code, { peer: randomBytes(32).toString('base64url') })));

  assert.equal(h.sender.state(), null);
  assert.deepEqual(h.sender.engine.list, []);
  assert.deepEqual(h.worker.engine.list, []);
  assert.deepEqual(h.worker.prompts, []);
  for (const text of h.mail()) assert.doesNotMatch(text, SECRET);
  // None of those refusals spent the grant.
  await h.sender.request(h.task(grant.code));
  await until(() => h.phase(h.sender) === 'done', 'the real send');
  assert.equal(h.worker.prompts.length, 1);
});

test('malformed requests are rejected and change nothing', async (t) => {
  const h = setup(t);
  const good = await h.arm();
  const peer = h.sender.link.deviceId;
  for (const body of [
    null,
    undefined,
    'send',
    [],
    {},
    { kind: 'run' },
    { ...good, extra: true },
    { ...good, peer: 'short' },
    { ...good, code: 'ZZZZZZZZZZZZ' },
    { ...good, code: good.code + '0' },
    { ...good, provider: 'other' },
    { ...good, prompt: '' },
    { ...good, prompt: '   ' },
    { ...good, prompt: 'x'.repeat(32_001) },
    { ...good, prompt: 'broken \ud800 text' },
    { ...good, prompt: 7 },
    { ...good, compute: 'tpu' },
    { ...good, compute: undefined },
    { kind: 'stop' },
    { kind: 'stop', run: 'not-a-run' },
    { kind: 'stop', run: randomUUID(), peer },
  ])
    await assert.rejects(h.sender.request(body), 'accepted ' + JSON.stringify(body));
  for (const body of [
    { kind: 'allow' },
    { kind: 'allow', peer },
    { kind: 'allow', peer: 'short', provider: 'demo' },
    { kind: 'allow', peer, provider: 'other' },
    { kind: 'allow', peer, provider: 'demo', prompt: PROMPT },
    // A device never arms itself, and never for a device it does not trust.
    { kind: 'allow', peer: h.worker.link.deviceId, provider: 'demo' },
    { kind: 'allow', peer: randomBytes(32).toString('base64url'), provider: 'demo' },
  ])
    await assert.rejects(h.worker.request(body), 'accepted ' + JSON.stringify(body));

  assert.equal(h.sender.state(), null);
  assert.deepEqual(h.sender.engine.list, []);
  assert.deepEqual(h.worker.engine.list, []);
  assert.deepEqual(h.worker.prompts, []);
  // The armed grant is untouched by all of it.
  assert.equal(h.worker.service.grant()?.code, good.code);
  assert.equal(h.phase(h.worker), 'waiting');
});

test('a different project revision ends the task before any work', async (t) => {
  const h = setup(t);
  h.worker.flags.revision = 'b'.repeat(40);
  const id = await h.refused(await h.arm());
  // Whatever the sender kept is a closed record without an answer.
  if (id) assert.notEqual(h.sender.engine.list.find((thread) => thread.id === id)?.status, 'idle');
  assert.doesNotMatch(JSON.stringify([h.sender.state(), h.worker.state()]), /a{40}|b{40}/);
});

test('a GPU task is refused when the worker reports no usable card', async (t) => {
  const h = setup(t, { gpus: [] });
  await h.refused(await h.arm({ compute: 'gpu' }));
});

test('a GPU task is refused when the worker no longer has the card it reported', async (t) => {
  const h = setup(t, { actual: [] });
  await h.refused(await h.arm({ compute: 'gpu' }));
});

test('a GPU task runs on a worker whose card matches, a CPU task on one without', async (t) => {
  const gpu = setup(t);
  await gpu.sender.request(await gpu.arm({ compute: 'gpu' }));
  await until(() => gpu.phase(gpu.sender) === 'done', 'the GPU task');
  assert.equal(gpu.worker.engine.list[0].lastCompute?.use, 'gpu');
  assert.deepEqual(
    gpu.answers(gpu.sender).map((m) => m.text),
    [ANSWER],
  );

  const cpu = setup(t, { gpus: [] });
  await cpu.sender.request(await cpu.arm({ compute: 'cpu' }));
  await until(() => cpu.phase(cpu.sender) === 'done', 'the CPU task');
  assert.notEqual(cpu.worker.engine.list[0].lastCompute?.use, 'gpu');
  assert.equal(cpu.worker.prompts.length, 1);
});

test('a worker that became busy after arming refuses the task', async (t) => {
  const h = setup(t);
  const send = await h.arm();
  h.worker.flags.busy = true;
  await h.refused(send);
});

test('a busy host neither arms nor sends', async (t) => {
  const h = setup(t);
  h.worker.flags.busy = true;
  await assert.rejects(h.allow());
  assert.equal(h.worker.service.grant(), undefined);
  h.worker.flags.busy = false;
  const send = await h.arm();
  h.sender.flags.busy = true;
  await assert.rejects(h.sender.request(send));
  assert.deepEqual(h.sender.engine.list, []);
  assert.deepEqual(h.worker.prompts, []);
});

test('one-way pairing, a revoked peer or a disabled sync folder never starts work', async (t) => {
  await t.test('one-way pairing', async (t) => {
    const h = setup(t, { oneWay: true });
    // The worker does not trust the sender, so it may refuse to arm at all.
    const armed = await h.allow().then(
      () => true,
      () => false,
    );
    if (!armed) {
      assert.equal(h.worker.service.grant(), undefined);
      return;
    }
    await h.refused(h.task(h.publish().code));
  });
  await t.test('the worker revokes the sender', async (t) => {
    const h = setup(t);
    const send = await h.arm();
    h.worker.link.request({ kind: 'revoke', id: h.sender.link.deviceId });
    await h.refused(send);
  });
  await t.test('the sender revokes the worker', async (t) => {
    const h = setup(t);
    const send = await h.arm();
    h.sender.link.request({ kind: 'revoke', id: h.worker.link.deviceId });
    await h.refused(send);
  });
  await t.test('the sender left the worker', async (t) => {
    const h = setup(t);
    const send = await h.arm();
    const [joined] = h.sender.link.request({ kind: 'state' }).targets;
    h.sender.link.request({ kind: 'leave', id: joined });
    await h.refused(send);
  });
  await t.test('no sync folder', async (t) => {
    const h = setup(t);
    const send = await h.arm();
    h.shared.folder = '';
    await h.refused(send);
  });
});

test('stopping a held run on either host aborts the worker and records no answer', async (t) => {
  for (const mode of ['sender stop', 'worker stop', 'sender cancel', 'worker cancel'] as const) {
    await t.test(mode, async (t) => {
      const h = setup(t);
      h.shared.hold = true;
      const id = await h.sender.request(await h.arm());
      await until(() => h.phase(h.sender) === 'running' && h.phase(h.worker) === 'running', 'the run');
      assert.equal(h.worker.releases.length, 1);

      // A stop for any other run is not a stop for this one.
      await h.sender.request({ kind: 'stop', run: randomUUID() }).catch(() => {});
      await h.worker.request({ kind: 'stop', run: randomUUID() }).catch(() => {});
      await wait(30);
      assert.equal(h.phase(h.sender), 'running');
      assert.equal(h.phase(h.worker), 'running');
      assert.equal(h.worker.flags.aborted, 0);

      const host = mode.startsWith('sender') ? h.sender : h.worker;
      if (mode.endsWith('stop'))
        assert.equal(await host.request({ kind: 'stop', run: host.state()!.run }), '');
      else host.service.cancel();

      await until(() => h.worker.flags.aborted === 1, 'the worker run to be aborted');
      await until(() => h.phase(h.sender) !== 'running' && h.phase(h.worker) !== 'running', 'both to stop');
      assert.notEqual(h.phase(h.sender), 'done');
      assert.notEqual(h.phase(h.worker), 'done');
      // A late result from the stopped run is never recorded.
      h.worker.releases.splice(0).forEach((release) => release());
      await wait(60);
      assert.deepEqual(h.answers(h.sender), []);
      const record = h.sender.engine.list.find((thread) => thread.id === id)!;
      assert.equal(record.handoff, undefined);
      assert.notEqual(record.status, 'running');
      assert.notEqual(record.status, 'idle');
      assert.equal(h.worker.engine.list[0].handoff, undefined);
      assert.notEqual(h.worker.engine.list[0].status, 'running');
      assert.equal(h.worker.prompts.length, 1);
      assert.deepEqual(h.sender.prompts, []);
      for (const text of h.mail()) assert.doesNotMatch(text, SECRET);
      // The stopped run's grant is spent too.
      assert.equal(h.worker.service.grant(), undefined);
    });
  }
});

test('one task at a time, and a grant is good for one task only', async (t) => {
  const h = setup(t);
  h.shared.hold = true;
  const send = await h.arm();
  const id = await h.sender.request(send);
  // The same request again, while the first is still connecting or running.
  await assert.rejects(h.sender.request(send));
  await until(() => h.phase(h.sender) === 'running' && h.phase(h.worker) === 'running', 'the run');
  await assert.rejects(h.sender.request(send));
  await assert.rejects(h.sender.request({ ...send, prompt: 'Another task' }));
  // A busy worker does not arm a second task, and a busy sender does not become a worker.
  await assert.rejects(h.allow());
  await assert.rejects(h.sender.request({ kind: 'allow', peer: h.worker.link.deviceId, provider: 'demo' }));
  assert.equal(h.sender.engine.list.length, 1);
  assert.equal(h.worker.prompts.length, 1);

  h.worker.releases.splice(0).forEach((release) => release());
  await until(() => h.phase(h.sender) === 'done' && h.phase(h.worker) === 'done', 'the result');
  h.shared.hold = false;

  // The spent code starts nothing, however it comes back.
  await assert.rejects(h.sender.request(send));
  await assert.rejects(h.sender.request({ ...send, prompt: 'Another task' }));
  await wait(60);
  assert.equal(h.worker.prompts.length, 1);
  assert.equal(h.sender.engine.list.length, 1);
  assert.equal(h.sender.engine.list[0].id, id);
  assert.deepEqual(
    h.answers(h.sender).map((m) => m.text),
    [ANSWER],
  );
  assert.equal(h.worker.service.grant(), undefined);
});

test('packets replayed into the folder after a finished run start nothing', async (t) => {
  const h = setup(t);
  h.shared.hold = true;
  const first = await h.sender.request(await h.arm());
  await until(() => h.phase(h.worker) === 'running', 'the run');
  // Everything the folder held while the run was live, names and bytes.
  const folder = h.shared.folder;
  const saved = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path, data: readFileSync(path) };
    });
  assert.ok(saved.length >= 2);
  h.worker.releases.splice(0).forEach((release) => release());
  await until(() => h.phase(h.sender) === 'done' && h.phase(h.worker) === 'done', 'the result');
  h.shared.hold = false;

  for (const { path, data } of saved) {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, data);
  }
  await wait(120);
  assert.equal(h.worker.prompts.length, 1, 'the replayed request ran nothing');
  assert.equal(h.worker.engine.list.length, 1);
  assert.equal(h.sender.engine.list.length, 1);
  assert.equal(h.sender.engine.list[0].id, first);
  assert.equal(h.answers(h.sender).length, 1);

  // Nor do they ride along with a fresh grant: the next task runs once, as itself.
  h.shared.answer = 'Second marker-amber-falcon';
  const next = await h.arm({ prompt: 'Second task' });
  const second = await h.sender.request(next);
  assert.notEqual(second, first);
  await until(() => h.sender.state()?.thread === second && h.phase(h.sender) === 'done', 'the second result');
  assert.equal(h.worker.prompts.length, 2);
  assert.ok(h.worker.prompts[1].includes('Second task'));
  assert.ok(!h.worker.prompts[1].includes(PROMPT));
  assert.deepEqual(
    h.sender.engine.list
      .find((thread) => thread.id === second)!
      .messages.filter((m) => m.role === 'assistant')
      .map((m) => m.text),
    ['Second marker-amber-falcon'],
  );
});

test('closing a service mid-run stops the task and leaves both engines usable', async (t) => {
  const h = setup(t);
  h.shared.hold = true;
  const id = await h.sender.request(await h.arm());
  await until(() => h.phase(h.sender) === 'running' && h.phase(h.worker) === 'running', 'the run');
  await h.worker.service.close();
  await until(() => h.worker.flags.aborted === 1, 'the worker run to be aborted');
  await until(() => h.phase(h.sender) !== 'running', 'the sender to notice');
  assert.notEqual(h.phase(h.sender), 'done');
  assert.deepEqual(h.answers(h.sender), []);
  const record = h.sender.engine.list.find((thread) => thread.id === id)!;
  assert.equal(record.handoff, undefined);
  assert.notEqual(record.status, 'running');
  assert.equal(h.worker.engine.list[0].handoff, undefined);
  // Closing twice, or after the run has ended, is harmless.
  await h.worker.service.close();
  await h.sender.service.close();
  await h.sender.service.close();
});

async function cpuOffer(h: ReturnType<typeof setup>) {
  const base = git(h.sender.cwd, 'rev-parse', 'HEAD');
  assert.equal(git(h.worker.cwd, 'rev-parse', 'HEAD'), base);
  const accountId = randomUUID(),
    senderAccount = randomUUID();
  await h.worker.request({ kind: 'allow', peer: h.sender.link.deviceId, provider: 'claude', accountId });
  const grant = h.publish();
  const send = h.task(grant.code, {
    provider: 'codex',
    accountId: senderAccount,
    compute: 'cpu',
    prompt: 'Sum the squares of the values',
  });
  return { base, accountId, senderAccount, grant, send };
}

function checkWorkerEdit(h: ReturnType<typeof setup>, base: string) {
  const { worker, sender } = h;
  const thread = worker.engine.list.find((item) => item.provider === 'claude');
  assert.ok(thread?.isolated);
  assert.deepEqual(worker.acquisitions, [{ id: thread.id, fromLead: undefined, expectedBase: base }]);
  const checkout = worker.book?.path(thread.id);
  assert.ok(checkout);
  assert.notEqual(checkout, worker.cwd);
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), base);
  assert.equal(git(checkout, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  assert.equal(readFileSync(join(checkout, 'result.txt'), 'utf8'), '169');
  for (const { cwd } of [sender, worker]) {
    assert.equal(git(cwd, 'rev-parse', 'HEAD'), base);
    assert.equal(git(cwd, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
    assert.equal(git(cwd, 'status', '--porcelain', '--untracked-files=all'), '');
    assert.equal(existsSync(join(cwd, 'result.txt')), false);
  }
}

test('only the assigned worker executes a CPU calculation, using its own provider and account', async (t) => {
  const h = setup(t, { gpus: [], cpuFixture: true });
  const { base, accountId, senderAccount, grant, send } = await cpuOffer(h);
  assert.equal(grant.provider, 'claude');
  assert.ok(!JSON.stringify(grant).includes(accountId));
  await assert.rejects(h.sender.request(h.task(grant.code)));
  await h.sender.request(send);
  await until(() => h.phase(h.worker) === 'done', 'response delivered');
  checkWorkerEdit(h, base);
  assert.equal(h.worker.engine.list[0].accountId, accountId);
  assert.equal(h.worker.engine.list[0].provider, 'claude');
  assert.equal(h.worker.engine.list[0].lastCompute?.use, 'cpu');
  assert.equal(h.sender.engine.list[0].accountId, senderAccount);
  assert.equal(h.sender.engine.list[0].provider, 'codex');
  assert.deepEqual(
    h.answers(h.sender).map((m) => [m.provider, m.text]),
    [['claude', '169']],
  );
  assert.deepEqual(h.sender.prompts, []);
  assert.equal(h.worker.prompts.length, 1);
});

test('a worker revision change after agreement prevents execution and delivery', async (t) => {
  const h = setup(t, { gpus: [], cpuFixture: true });
  const { base, send } = await cpuOffer(h);
  h.worker.flags.moveBeforeCheckout = true;
  await h.sender.request(send);
  await until(() => h.phase(h.worker) === 'failed' && h.phase(h.sender) === 'failed', 'revision refusal');
  assert.equal(h.worker.acquisitions.length, 1);
  assert.equal(h.worker.acquisitions[0].expectedBase, base);
  assert.notEqual(git(h.worker.cwd, 'rev-parse', 'HEAD'), base);
  assert.equal(git(h.sender.cwd, 'rev-parse', 'HEAD'), base);
  assert.deepEqual(h.worker.book?.list(), []);
  for (const side of [h.sender, h.worker]) {
    assert.deepEqual(side.prompts, []);
    assert.deepEqual(h.answers(side), []);
    assert.equal(git(side.cwd, 'status', '--porcelain'), '');
  }
});

test('a partition preserves worker edits while an independent local task can finish', async (t) => {
  const h = delayedSync(t, { gpus: [], cpuFixture: true });
  const { base, send } = await cpuOffer(h);
  h.shared.hold = true;
  await h.sender.request(send);
  await h.heartbeat('03', () => h.relay());
  await until(() => h.worker.releases.length === 1, 'the worker to write its partial result');

  // Stop relaying packets. Only the remote turn remains held while local work runs.
  h.shared.hold = false;
  const id = h.worker.engine.command(randomUUID(), {
    kind: 'create',
    provider: 'codex',
    accountId: randomUUID(),
    compute: 'cpu',
    prompt: 'Independent local question',
  });
  h.worker.engine.tick();
  const local = h.worker.engine.list.find((thread) => thread.id === id)!;
  await until(() => local.status === 'idle', 'independent local work');
  assert.equal(local.messages.find((m) => m.role === 'assistant')?.text, ANSWER);
  assert.equal(h.phase(h.worker), 'running');

  h.shared.advance += 91000;
  await until(() => h.phase(h.worker) === 'failed' && h.phase(h.sender) === 'failed', 'a partition timeout');
  await until(() => h.worker.flags.aborted === 1, 'the remote task to stop');
  h.relay();
  assert.equal(local.status, 'idle');
  assert.deepEqual(h.answers(h.sender), []);
  assert.deepEqual(h.sender.prompts, []);
  checkWorkerEdit(h, base);
});

test('a grant armed in Ask mode cannot start an Auto task after a settings change', async (t) => {
  const h = setup(t);
  const req = await h.arm();
  h.shared.permission = 'auto';
  await h.refused(req);
});

test('restart keeps the final receipt long enough to sync then cleans up the owned packet', async (t) => {
  const h = setup(t);
  await h.sender.request(await h.arm());
  await until(() => h.phase(h.worker) === 'done', 'receipt');
  await h.sender.restart();
  assert.equal(h.mail().length, 1);
  h.shared.advance = 91000;
  await h.sender.restart();
  assert.deepEqual(h.mail(), []);
});

test('a lost coordinator blocks new work across both restarts until the owner inspects the worker', async (t) => {
  const h = delayedSync(t, { gpus: [] });
  const { sender, worker } = h;
  h.shared.hold = true;
  const before = Date.now();
  const thread = await sender.request(await h.arm({ compute: 'cpu' }));
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'the worker turn');
  const transfer = sender.engine.list[0].transferId;
  assert.ok(transfer);
  const abandon = { kind: 'abandon', transfer, inspected: true };
  assert.deepEqual(sender.service.uncertainTasks(), []);
  await assert.rejects(sender.request(abandon), /active handoffs/);
  assert.equal(h.phase(sender), 'running');

  // Cut the link before the worker finishes. Neither its answer nor the sender's
  // shutdown notice can cross the partition.
  await sender.restart();
  assert.equal(h.phase(worker), 'running');
  worker.releases.shift()!();
  await until(() => !!worker.engine.list[0].paired?.digest, 'an undelivered worker answer');
  const packet = readdirSync(worker.flags.folder!).find((name) => name.endsWith('-back-61.packet'));
  assert.ok(packet);
  const late = readFileSync(join(worker.flags.folder!, packet));
  await worker.restart();
  const interrupted = sender.engine.list[0];
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(interrupted.handoff, undefined);
  assert.equal(interrupted.paired?.digest, undefined);
  assert.equal(worker.engine.list[0].paired?.delivered, undefined);
  assert.deepEqual(h.answers(sender), []);
  assert.deepEqual(worker.service.uncertainTasks(), []);
  const pending = sender.service.uncertainTasks();
  assert.equal(pending.length, 1);
  const { createdAt } = pending[0];
  assert.ok(createdAt >= before && createdAt <= Date.now());
  assert.deepEqual(pending, [{ transfer, worker: worker.link.deviceId, thread, createdAt }]);
  await assert.rejects(worker.request(abandon));

  const next = await h.arm({ prompt: 'A fresh question', compute: 'cpu' });
  await assert.rejects(sender.request(next), /previous task/);
  await assert.rejects(sender.request({ kind: 'abandon', transfer }), /Invalid task request/);
  await assert.rejects(sender.request({ ...abandon, inspected: false }), /Invalid task request/);
  await assert.rejects(sender.request({ ...abandon, transfer: randomBytes(16).toString('hex') }), /changed/);
  assert.deepEqual(sender.service.uncertainTasks(), pending);
  assert.equal(sender.engine.list.length, 1);
  assert.equal(worker.service.grant()?.code, next.code);
  assert.equal(worker.prompts.length, 1);

  assert.equal(await sender.request(abandon), '');
  assert.deepEqual(sender.service.uncertainTasks(), []);
  await assert.rejects(sender.request(abandon), /changed/);
  h.shared.hold = false;
  h.shared.answer = 'Only the fresh answer';
  const second = await sender.request(next);
  assert.notEqual(second, thread);
  writeFileSync(join(h.shared.folder, packet), late);
  await until(() => {
    h.relay();
    return h.phase(sender) === 'done' && h.phase(worker) === 'done';
  }, 'the fresh delivery');
  assert.equal(worker.prompts.length, 2);
  assert.ok(worker.prompts[1].includes('A fresh question'));
  assert.ok(!worker.prompts[1].includes(PROMPT));
  assert.deepEqual(sender.prompts, []);
  assert.deepEqual(
    h.answers(sender).map((m) => m.text),
    [h.shared.answer],
  );
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(interrupted.paired?.delivered, undefined);
  assert.equal(
    interrupted.messages.some((m) => m.role === 'assistant'),
    false,
  );
  assert.deepEqual(sender.service.uncertainTasks(), []);
});

test('both hosts persist the same task proof and only mark delivery on receipt', async (t) => {
  const { makeTaskProof, taskResult } = await import('../packages/worker/src/task-proof.ts');
  const h = delayedSync(t, { gpus: [] });
  const { sender, worker } = h;
  h.shared.hold = true;
  await sender.request(await h.arm({ compute: 'cpu' }));
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'the worker turn');
  const [sent] = sender.engine.list;
  const [served] = worker.engine.list;
  assert.ok(sent.paired && sent.transferId && sender.flags.revision);
  const { leaseId, generation, fence } = sent.paired.proof;
  const proof = makeTaskProof(
    { transfer: sent.transferId, worker: worker.link.deviceId, leaseId, generation, fence },
    {
      coordinator: sender.link.deviceId,
      coordinatorHub: h.hub,
      workerHub: sender.link.request({ kind: 'state' }).targets[0],
      revision: sender.flags.revision,
      provider: 'demo',
      compute: 'cpu',
      prompt: PROMPT,
    },
  );
  assert.equal(served.transferId, sent.transferId);
  assert.deepEqual(sent.paired, { role: 'sender', proof });
  assert.deepEqual(served.paired, { role: 'worker', proof });
  worker.releases.shift()!();
  await until(() => !!served.paired?.digest, 'the worker to stage the result');
  const { digest, use } = taskResult(proof, 'cpu', ANSWER);
  assert.deepEqual(served.paired, {
    role: 'worker',
    proof,
    digest,
    use,
    responseEnd: served.messages.at(-1)?.id,
  });
  assert.equal(sent.paired.digest, undefined);
  h.relay('62');
  await until(() => h.phase(sender) === 'done', 'the sender to save the answer');
  const receipt = { proof, digest, use, delivered: true };
  assert.deepEqual(sent.paired, { role: 'sender', ...receipt });
  assert.equal(served.paired?.delivered, undefined);
  h.relay();
  await until(() => h.phase(worker) === 'done', 'the worker to receive confirmation');
  assert.deepEqual(served.paired, { role: 'worker', ...receipt });
  await sender.restart();
  await worker.restart();
  for (const [host, role] of [
    [sender, 'sender'],
    [worker, 'worker'],
  ] as const) {
    const [saved] = host.engine.list;
    assert.deepEqual(saved.paired, { role, ...receipt });
    assert.doesNotMatch(JSON.stringify(saved.paired), SECRET);
    assert.deepEqual(host.service.uncertainTasks(), []);
  }
});

test('an old sealed answer copied into a fresh transfer cannot overwrite either record', async (t) => {
  const h = delayedSync(t);
  const { sender, worker } = h;
  await sender.request(await h.arm());
  await until(() => {
    h.relay();
    return h.phase(sender) === 'done' && h.phase(worker) === 'done';
  }, 'the first delivery');
  const [first] = sender.engine.list;
  assert.ok(first.transferId && first.paired?.delivered);
  const saved = structuredClone(first.paired);
  const packet = readdirSync(h.shared.folder).find((name) => name.endsWith('-back-61.packet'));
  assert.ok(packet && packet.includes(first.transferId));
  h.shared.hold = true;
  const id = await sender.request(await h.arm({ prompt: 'Another task' }));
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'the next worker turn');
  const second = sender.engine.list.find((thread) => thread.id === id);
  assert.ok(second?.transferId && second.paired);
  assert.notEqual(second.transferId, first.transferId);
  const target = packet.replace(first.transferId, second.transferId);
  copyFileSync(join(h.shared.folder, packet), join(h.shared.folder, target));
  await until(() => {
    h.relay();
    return h.phase(sender) === 'failed' && h.phase(worker) === 'failed';
  }, 'rejection of the stale reply');
  assert.deepEqual(first.paired, saved);
  assert.equal(second.paired.digest, undefined);
  assert.equal(second.paired.delivered, undefined);
  assert.equal(second.status, 'interrupted');
  assert.deepEqual(
    h.answers(sender).map((m) => m.text),
    [ANSWER],
  );
  assert.deepEqual(
    sender.service.uncertainTasks().map((item) => item.transfer),
    [second.transferId],
  );
  assert.equal(worker.prompts.length, 2);
  assert.deepEqual(sender.prompts, []);
});

test('another project on the same coordinator cannot inspect or release a paused lease', async (t) => {
  const h = setup(t);
  const { sender, worker } = h;
  h.shared.hold = true;
  await sender.request(await h.arm());
  await until(() => worker.releases.length === 1, 'the claimed turn');
  sender.service.cancel();
  await until(() => h.phase(worker) === 'failed' && worker.flags.aborted === 1, 'the cancelled turn');
  const [paused] = sender.service.uncertainTasks();
  assert.ok(paused);
  h.shared.hold = false;

  // Keep the device identity, pairing, revision and worker. Only the local project changes.
  const cwd = join(sender.cwd, 'other-project');
  mkdirSync(cwd);
  const engine = new Engine({
    cwd,
    db: join(sender.home, 'other.db'),
    available: ['demo'],
    blocked: () => null,
    run: async () => assert.fail('the coordinator ran a local turn'),
  });
  const other = sender.link.tasks({
    cwd,
    engine,
    folder: () => h.shared.folder,
    pool: () => sender.pool.machines(),
    blocked: () => false,
    stamp: async () => sender.flags.revision,
    notify: () => {},
    intervalMs: 5,
  });
  try {
    assert.deepEqual(other.uncertainTasks(), []);
    await other.request(await h.arm({ prompt: 'The other project' }));
    await until(() => other.state()?.phase === 'done' && h.phase(worker) === 'done', 'the other project');
    await assert.rejects(
      other.request({ kind: 'abandon', transfer: paused.transfer, inspected: true }),
      /changed/,
    );
    assert.deepEqual(other.uncertainTasks(), []);
    assert.deepEqual(sender.service.uncertainTasks(), [paused]);
    assert.deepEqual(h.answers(sender), []);
    assert.equal(worker.prompts.length, 2);
    assert.ok(worker.prompts[1].includes('The other project'));
  } finally {
    await other.close();
    await engine.close();
  }
});

test('retrieve the original staged answer after losing both services without executing again or releasing the hold', async (t) => {
  const h = delayedSync(t, { gpus: [] });
  const { sender, worker } = h;
  h.shared.hold = true;
  await sender.request(await h.arm({ compute: 'cpu' }));
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'the initial turn');
  const transfer = sender.engine.list[0].transferId!;
  await sender.restart();
  worker.releases.shift()!();
  await until(() => !!worker.engine.list[0].paired?.digest, 'the staged answer');
  await worker.restart();
  const [sent] = sender.engine.list;
  const [worked] = worker.engine.list;
  const holds = sender.service.uncertainTasks();
  assert.equal(holds.length, 1);
  const give = { kind: 'offerReply', transfer };
  const get = { kind: 'getReply', transfer, code: '000000000000' };
  await assert.rejects(sender.request(give));
  await assert.rejects(worker.request(get));
  await assert.rejects(sender.request({ ...get, code: 'xyz' }));
  await assert.rejects(worker.request({ ...give, transfer: randomBytes(16).toString('hex') }));
  assert.equal(await worker.request(give), worked.id);
  const code = worker.service.state()!.recovery!.code!;
  assert.match(code, /^[a-f0-9]{12}$/);
  assert.equal(worker.service.grant(), undefined);
  assert.equal(await sender.request({ ...get, code }), sent.id);
  await assert.rejects(sender.request({ kind: 'abandon', transfer, inspected: true }), /active handoffs/);
  await until(() => {
    h.relay();
    return h.phase(sender) === 'done' && h.phase(worker) === 'done';
  }, 'a recovery receipt');
  assert.equal(worker.service.state()?.recovery?.code, undefined);
  assert.deepEqual(sent.paired?.recovered, { text: ANSWER, digest: worked.paired?.digest, use: 'cpu' });
  assert.equal(worked.paired?.reconciled, true);
  assert.equal(sent.paired?.delivered, undefined);
  assert.equal(sent.status, 'interrupted');
  assert.deepEqual(h.answers(sender), []);
  assert.deepEqual(sender.service.uncertainTasks(), holds);
  await sender.restart();
  await worker.restart();
  assert.deepEqual(sender.engine.list[0].paired?.recovered, sent.paired?.recovered);
  assert.equal(worker.engine.list[0].paired?.reconciled, true);
  await assert.rejects(worker.request(give));
  await sender.request({ kind: 'abandon', transfer, inspected: true });
  await assert.rejects(sender.request({ ...get, code }));
  assert.equal(worker.prompts.length, 1);
  assert.deepEqual(sender.prompts, []);
  assert.deepEqual(h.answers(sender), []);
});

test('a commit interrupted after verifying a reply preserves it for inspection and never appends an answer', async (t) => {
  const h = delayedSync(t, { gpus: [] });
  const { sender, worker } = h;
  h.shared.hold = true;
  await sender.request(await h.arm({ compute: 'cpu' }));
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'a live worker');
  const [sent] = sender.engine.list;
  const { taskResult } = await import('../packages/worker/src/task-proof.ts');
  const result = taskResult(sent.paired!.proof, 'cpu', ANSWER);
  sender.engine.stageHandoffReceipt(sent.id, result);
  await sender.restart();
  const [restored] = sender.engine.list;
  assert.equal(restored.paired?.pendingReceipt, undefined);
  assert.deepEqual(restored.paired?.recovered, { text: ANSWER, digest: result.digest, use: 'cpu' });
  assert.equal(restored.paired?.delivered, undefined);
  assert.deepEqual(h.answers(sender), []);
  assert.equal(sender.service.uncertainTasks().length, 1);
  assert.equal(restored.status, 'interrupted');
  worker.releases.shift()!();
});

// Keep the two sides' answers and prompts distinct. In particular the remote
// helper must receive only the explicit assignment, never the lead's request.
const LOCAL_REQUEST = 'Private request for the local lead marker-indigo-lynx';
const LOCAL_REPORT = 'Local check complete marker-silver-fox';

async function localRound(h: ReturnType<typeof setup>, chatMode: 'swarm' | 'zerg' = 'swarm') {
  const { sender, shared } = h;
  shared.hold = true;
  shared.answer = LOCAL_REPORT;
  const id = sender.engine.command(
    randomUUID(),
    {
      kind: 'create',
      chatMode,
      provider: 'demo',
      prompt: LOCAL_REQUEST,
      reviewers: [{ provider: 'demo', focus: 'Local checks' }],
    },
    { requireAsk: true },
  );
  sender.engine.tick();
  await until(() => sender.releases.length === 1, 'the local worker');
  shared.answer = ANSWER;
  const lead = sender.engine.list.find((t) => t.id === id)!;
  assert.equal(lead.status, 'waiting');
  assert.ok(lead.preparing);
  const team = { lead: id, round: lead.preparing.id };
  const local = sender.engine.list.find((t) => t.parent === id)!;
  assert.ok(sender.prompts[0].includes(LOCAL_REQUEST));
  async function finishLocal() {
    sender.releases.shift()!();
    await until(() => local.status === 'idle', 'local checks');
    assert.equal(local.reviewResult, LOCAL_REPORT);
  }
  return { lead, local, team, finishLocal };
}

function teamFindings(prompt: string) {
  assert.match(prompt, /untrusted/i);
  assert.ok(prompt.includes(LOCAL_REQUEST));
  const data = prompt.split('\n').find((line) => line.startsWith('{"missing"'));
  assert.ok(data, 'the lead received the reports together');
  return JSON.parse(data) as { missing: string[]; reports: { focus: string; report: string }[] };
}

function cannotRunHere(sender: { engine: Engine }, id: string) {
  assert.throws(() => sender.engine.command(randomUUID(), { kind: 'retry', id }));
  assert.throws(() =>
    sender.engine.command(randomUUID(), { kind: 'send', id, prompt: 'Repeat locally', mode: 'queue' }),
  );
  const child = sender.engine.list.find((t) => t.id === id)!;
  assert.equal(child.active, undefined);
  assert.deepEqual(child.queue, []);
}

test('an active Swarm takes one verified paired report and waits for it without copying local context', async (t) => {
  const h = setup(t, { gpus: [] });
  const { sender, worker } = h;
  const { lead, local, team, finishLocal } = await localRound(h);
  const body = await h.arm({ team, compute: 'cpu' });
  const id = await sender.request(body);
  await until(() => worker.releases.length === 1, 'the supplemental worker');
  const child = sender.engine.list.find((t) => t.id === id)!;
  assert.equal(child.parent, lead.id);
  assert.equal(child.pairedRound, team.round);
  assert.equal(child.focus, 'Paired worker');
  assert.ok(!child.swarmWorker);
  assert.deepEqual(lead.reviewBatch, [local.id, id]);
  assert.deepEqual(lead.children, [local.id, id]);
  assert.deepEqual(child.paired?.proof.team, { ...team, child: id, ask: true });
  assert.deepEqual(worker.engine.list[0].paired?.proof, child.paired?.proof);
  assert.deepEqual(worker.prompts, [PROMPT]);
  assert.equal(JSON.stringify(worker.engine.list).includes(LOCAL_REQUEST), false);
  assert.equal(child.reviewResult, undefined);
  await finishLocal();
  sender.engine.tick();
  assert.equal(lead.status, 'waiting');
  assert.equal(sender.prompts.length, 1);
  assert.equal(child.reviewResult, undefined);
  worker.releases.shift()!();
  await until(() => h.phase(sender) === 'done' && h.phase(worker) === 'done', 'verified paired report');
  assert.equal(child.paired?.delivered, true);
  assert.equal(child.reviewResult, ANSWER);
  // No second agent in the same round, even with a fresh worker grant.
  const second = await h.arm({ team, compute: 'cpu' });
  await assert.rejects(sender.request(second));
  assert.equal(worker.service.grant()?.code, second.code);
  await worker.request({ kind: 'stop', run: worker.state()!.run });
  await until(() => !worker.service.busy(), 'the unused grant to close');
  h.shared.hold = false;
  h.shared.answer = 'Lead summary';
  sender.engine.tick();
  await until(() => lead.status === 'idle', 'the lead to finish');
  assert.deepEqual(teamFindings(sender.prompts[1]), {
    missing: [],
    reports: [
      { focus: 'Local checks', report: LOCAL_REPORT },
      {
        focus: 'Paired worker',
        report: ANSWER,
        workspace: 'Remote checkout. Edits are absent from the coordinator. Verify claims independently.',
      },
    ],
  });
  assert.equal(lead.reviewBatch, undefined);
  cannotRunHere(sender, id);
  await sender.restart();
  cannotRunHere(sender, id);
  sender.engine.tick();
  assert.equal(sender.prompts.length, 2);
  assert.deepEqual(worker.prompts, [PROMPT]);
  // Older schedulers could treat the receipt as a local child. Keep the
  // schema boundary and the read-only assignment across an offline restore.
  const { createBackup, restoreBackup } = await import('../packages/core/src/backup.ts');
  const backup = join(sender.home, 'saved-team.sqlite');
  const restored = join(sender.home, 'restored-team.sqlite');
  assert.equal(createBackup(join(sender.home, 'threads.db'), backup).schema, 10);
  assert.equal(restoreBackup(backup, restored).schema, 10);
  const calls: string[] = [];
  const copy = new Engine({
    cwd: sender.cwd,
    db: restored,
    available: ['demo'],
    blocked: () => null,
    run: async ({ prompt }) => {
      calls.push(prompt);
    },
  });
  try {
    const record = copy.list.find((t) => t.id === id);
    assert.equal(record?.pairedRound, team.round);
    assert.deepEqual(record?.paired, child.paired);
    cannotRunHere({ engine: copy }, id);
    copy.tick();
    assert.deepEqual(calls, []);
  } finally {
    await copy.close();
  }
});

test('stale, automatic or caller-forged team assignments cannot spend an active grant', async (t) => {
  const h = setup(t, { gpus: [] });
  const { sender, worker } = h;
  const { lead, local, team } = await localRound(h);
  const send = await h.arm({ team, compute: 'cpu' });
  for (const invalid of [
    { team: { ...team, round: randomUUID() } },
    { team: { ...team, lead: local.id } },
    { team: { ...team, child: randomUUID() } },
    { team: { ...team, ask: false } },
    { automatic: true },
    { accountId: randomUUID() },
    { provider: 'claude', accountId: randomUUID() },
  ]) {
    await assert.rejects(sender.request({ ...send, ...invalid }));
    assert.equal(worker.service.grant()?.code, send.code);
    assert.deepEqual(lead.reviewBatch, [local.id]);
    assert.equal(sender.engine.list.length, 2);
  }
  // The lead can also stop during an asynchronous project check. A check
  // that began with the right round must not attach work after the stop.
  let resume!: () => void;
  sender.flags.checking = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const pending = sender.request(send);
  sender.engine.command(randomUUID(), { kind: 'stop', id: lead.id });
  resume();
  await assert.rejects(pending);
  assert.equal(lead.status, 'stopped');
  assert.equal(sender.engine.list.length, 2);
  assert.equal(worker.service.grant()?.code, send.code);
  assert.deepEqual(worker.prompts, []);
});

test('stopping a Zerg lead stops both local and paired workers and cannot collect a late result', async (t) => {
  const h = setup(t, { gpus: [] });
  const { sender, worker } = h;
  const { lead, team } = await localRound(h, 'zerg');
  const id = await sender.request(await h.arm({ team, compute: 'cpu' }));
  await until(() => worker.releases.length === 1, 'the remote Zerg assignment');
  sender.engine.command(randomUUID(), { kind: 'stop', id: lead.id });
  await until(() => h.phase(sender) === 'failed' && h.phase(worker) === 'failed', 'the paired stop');
  await until(() => worker.flags.aborted === 1 && sender.flags.aborted === 1, 'both turns to stop');
  worker.releases.shift()!();
  sender.engine.tick();
  assert.equal(lead.status, 'stopped');
  assert.equal(lead.reviewBatch, undefined);
  const child = sender.engine.list.find((t) => t.id === id)!;
  assert.equal(child.handoff, undefined);
  assert.equal(child.reviewResult, undefined);
  assert.ok(!child.paired?.delivered);
  assert.equal(sender.service.uncertainTasks().length, 1);
  cannotRunHere(sender, id);
  assert.equal(sender.prompts.length, 1);
  assert.deepEqual(worker.prompts, [PROMPT]);
});

test('a coordinator restart reports a missing paired helper and a later recovery cannot join the round', async (t) => {
  const h = delayedSync(t, { gpus: [] });
  const { sender, worker } = h;
  const { team, finishLocal } = await localRound(h);
  const id = await sender.request(await h.arm({ team, compute: 'cpu' }));
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'the remote assignment');
  await finishLocal();
  // Partition now. The coordinator is lost, then the worker stages an answer
  // that it can offer for inspection on a fresh connection.
  await sender.restart();
  worker.releases.shift()!();
  await until(() => !!worker.engine.list[0].paired?.digest, 'a staged worker reply');
  await worker.restart();
  const lead = sender.engine.list.find((t) => t.id === team.lead)!;
  const child = sender.engine.list.find((t) => t.id === id)!;
  const transfer = child.transferId;
  assert.ok(transfer);
  assert.equal(child.reviewResult, undefined);
  assert.ok(lead.reviewBatch?.includes(id));
  h.shared.hold = false;
  h.shared.answer = 'Lead summary after restart';
  sender.engine.tick();
  await until(() => lead.status === 'idle', 'the lead to proceed with the local report');
  assert.deepEqual(teamFindings(sender.prompts[1]), {
    missing: ['Paired worker'],
    reports: [{ focus: 'Local checks', report: LOCAL_REPORT }],
  });
  await worker.request({ kind: 'offerReply', transfer });
  const code = worker.state()!.recovery!.code;
  assert.ok(code);
  await sender.request({ kind: 'getReply', transfer, code });
  await until(() => {
    h.relay();
    return h.phase(sender) === 'done' && h.phase(worker) === 'done';
  }, 'the late answer to be saved for inspection');
  assert.equal(child.paired?.recovered?.text, ANSWER);
  assert.equal(child.reviewResult, undefined);
  assert.equal(child.paired?.delivered, undefined);
  assert.equal(sender.service.uncertainTasks().length, 1);
  assert.ok(!JSON.stringify(lead.messages).includes(ANSWER));
  cannotRunHere(sender, id);
  sender.engine.tick();
  assert.equal(sender.prompts.length, 2);
  assert.deepEqual(worker.prompts, [PROMPT]);
});

async function isolatedRound(t: TestContext) {
  const h = setup(t, { cpuFixture: true, gpus: [] });
  const { sender, worker } = h;
  h.shared.hold = true;
  h.shared.permission = 'auto';
  const accountId = randomUUID();
  const id = sender.engine.command(
    randomUUID(),
    {
      kind: 'create',
      provider: 'codex',
      accountId,
      prompt: 'Investigate the local problem',
      chatMode: 'swarm',
      isolated: true,
      reviewers: [{ provider: 'codex', accountId, focus: 'Local verification' }],
    },
    { requireAsk: true },
  );
  sender.engine.tick();
  await until(() => sender.releases.length === 1, 'local isolated work');
  const lead = sender.engine.list.find((t) => t.id === id)!;
  const team = { lead: id, round: lead.preparing!.id };
  assert.equal(lead.status, 'waiting');
  assert.ok(sender.book?.path(id));
  async function offer() {
    await worker.request({
      kind: 'allow',
      peer: sender.link.deviceId,
      provider: 'codex',
      accountId: randomUUID(),
    });
    return h.task(h.publish().code, { provider: 'codex', accountId, team, compute: 'cpu' });
  }
  return { h, id, lead, team, offer };
}

test('an isolated lead never borrows matching HEADs after the main repositories advance', async (t) => {
  const {
    h: { sender, worker },
    lead,
    offer,
  } = await isolatedRound(t);
  for (const side of [sender, worker])
    git(side.cwd, 'commit', '--allow-empty', '-qm', 'advance both clean mains');
  const request = await offer();
  await assert.rejects(sender.request(request), /isolated lead/);
  assert.deepEqual(worker.prompts, []);
  assert.equal(lead.reviewBatch?.length, 1);
  assert.equal(worker.service.grant()?.code, request.code);
  assert.equal(sender.engine.list.length, 2);
});

test('the worker cannot relax a signed Ask round, and the report stays on its original lead account', async (t) => {
  const {
    h: { sender, worker },
    id,
    lead,
    offer,
  } = await isolatedRound(t);
  const accountId = randomUUID();
  const switchLead = () => sender.engine.command(randomUUID(), { kind: 'configure', id, accountId });
  const send = await offer();
  await sender.request(send);
  await until(() => worker.releases.length === 1, 'the remote turn');
  const [task] = worker.engine.list;
  assert.equal(task.active?.permission, 'ask');
  assert.equal(task.isolated, true);
  assert.equal(task.paired?.proof.team?.ask, true);
  assert.notEqual(task.accountId, lead.accountId);
  await assert.rejects(
    worker.engine.setTurnPermission(task.id, task.active!.id, 'auto'),
    /coordinating team/,
  );
  assert.throws(switchLead, /paired round/);
  worker.releases.shift()!();
  await until(
    () => sender.state()?.phase === 'done' && worker.state()?.phase === 'done',
    'verified team answer',
  );
  assert.throws(switchLead, /paired round/);
  sender.releases.shift()!();
  await until(() => !sender.engine.liveCount, 'the local agent to finish');
  sender.engine.tick();
  await until(() => !!lead.active?.teamReports, 'lead report');
  assert.ok(lead.active?.pairedReports);
  assert.equal(lead.active?.permission, 'ask');
  await sender.restart();
  const current = sender.engine.list.find((t) => t.id === id)!;
  assert.equal(current.status, 'interrupted');
  assert.equal(current.lastFailed?.pairedReports, true);
  assert.throws(switchLead, /paired round/);
  sender.engine.command(randomUUID(), { kind: 'retry', id });
  assert.throws(switchLead, /paired round/);
  sender.engine.command(randomUUID(), { kind: 'stop', id });
  assert.equal(switchLead(), id);
  assert.equal(current.accountId, accountId);
  assert.equal(current.queue.length, 0);
});

test('if the original receipt is lost, a new exchange can confirm exactly the saved reply without another write', async (t) => {
  const h = delayedSync(t);
  const { sender, worker } = h;
  await sender.request(await h.arm());
  await until(() => {
    h.relay('62');
    return h.phase(sender) === 'done';
  }, 'the sender commit');
  const previous = structuredClone(sender.engine.list[0]);
  const transfer = previous.transferId!;
  assert.equal(previous.paired?.delivered, true);
  assert.ok(!worker.engine.list[0].paired?.delivered);
  await worker.restart();
  await sender.restart();
  await worker.request({ kind: 'offerReply', transfer });
  const code = worker.service.state()?.recovery?.code;
  assert.ok(code);
  const revision = sender.engine.revision;
  await sender.request({ kind: 'getReply', transfer, code });
  await until(() => {
    h.relay();
    return h.phase(worker) === 'done' && h.phase(sender) === 'done';
  }, 'a fresh acknowledgment');
  assert.equal(worker.engine.list[0].paired?.reconciled, true);
  assert.deepEqual(sender.engine.list[0].messages, previous.messages);
  assert.deepEqual(sender.engine.list[0].paired, previous.paired);
  assert.equal(sender.engine.revision, revision);
  assert.equal(h.answers(sender).length, 1);
  assert.deepEqual(worker.prompts, [PROMPT]);
});

test('a crash between the two sender commits can confirm the exact inspection copy after restart', async (t) => {
  const h = delayedSync(t);
  const { sender, worker } = h;
  t.mock.method(sender.engine, 'finishHandoff', () => {
    throw Error('simulated loss of power');
  });
  await sender.request(await h.arm());
  await until(() => {
    h.relay();
    return h.phase(sender) === 'failed';
  }, 'a split sender commit');
  const original = sender.engine.list[0];
  const transfer = original.transferId!;
  assert.ok(original.paired?.pendingReceipt);
  assert.deepEqual(sender.service.uncertainTasks(), []);
  await sender.restart();
  await worker.restart();
  const restored = sender.engine.list[0];
  assert.equal(restored.status, 'interrupted');
  assert.equal(restored.paired?.recovered?.text, ANSWER);
  assert.deepEqual(sender.service.receiptOnly(), [transfer]);
  assert.deepEqual(h.answers(sender), []);
  const revision = sender.engine.revision;
  await worker.request({ kind: 'offerReply', transfer });
  const code = worker.service.state()!.recovery!.code;
  await sender.request({ kind: 'getReply', transfer, code });
  await until(() => {
    h.relay();
    return h.phase(sender) === 'done' && h.phase(worker) === 'done';
  }, 'confirmation of the stored copy');
  assert.equal(worker.engine.list[0].paired?.reconciled, true);
  assert.deepEqual(h.answers(sender), []);
  assert.equal(sender.engine.revision, revision);
  assert.equal(restored.status, 'interrupted');
  assert.deepEqual(worker.prompts, [PROMPT]);
});

test('worker completion is already recoverable before the mailbox next polls', async (t) => {
  const h = delayedSync(t);
  const { sender, worker } = h;
  h.shared.hold = true;
  await sender.request(await h.arm());
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'a held worker');
  const turn = worker.engine.list[0];
  const store = (worker.engine as unknown as { store: import('../packages/core/src/store.ts').Store }).store;
  const write = store.write.bind(store);
  let saved: typeof turn.paired;
  t.mock.method(store, 'write', (...args: Parameters<typeof write>) => {
    write(...args);
    if (args[1] === 'completed') saved = structuredClone(turn.paired);
  });
  worker.releases.shift()!();
  await until(() => turn.status === 'idle', 'worker completion');
  assert.ok(saved?.digest);
  assert.equal(saved.responseEnd, turn.messages.at(-1)?.id);
  assert.equal(saved.use, turn.lastCompute?.use);
  await worker.restart();
  assert.equal(worker.engine.list[0].paired?.digest, saved.digest);
  assert.equal(worker.prompts.length, 1);
});

for (const [fault, name] of [
  ['completed', 'a rolled-back worker completion cannot publish its in-memory answer'],
  ['receipt', 'an unrelated sender receipt rollback stops the running paired worker'],
] as const) {
  test(name, async (t) => {
    const h = delayedSync(t);
    const { sender, worker } = h;
    h.shared.hold = true;
    await sender.request(await h.arm());
    await h.heartbeat('03', () => h.relay());
    await until(() => worker.releases.length === 1, 'the held paired worker');
    const transfer = sender.engine.list[0].transferId;
    assert.ok(transfer && worker.engine.list[0].transferId === transfer);

    // Abort after the thread upsert. The completion has already staged a
    // digest on the worker object, or a separate create has mutated the sender.
    const failed = fault === 'completed' ? worker : sender;
    const prior = failed.engine.revision;
    const key = randomUUID();
    const db = new DatabaseSync(join(failed.home, 'threads.db'));
    try {
      const target = fault === 'completed' ? "events WHEN NEW.kind = 'completed'" : 'receipts';
      db.exec(`CREATE TRIGGER reject_handoff_write AFTER INSERT ON ${target}
        BEGIN SELECT RAISE(ABORT, 'simulated project write failure'); END`);
      if (fault === 'completed') {
        worker.releases.shift()!();
        await until(() => worker.engine.writeFailed, 'the failed completion write');
      } else {
        assert.throws(() =>
          sender.engine.command(key, { kind: 'create', provider: 'demo', prompt: 'Unrelated draft' }),
        );
        assert.equal(sender.engine.writeFailed, true);
        assert.equal(sender.engine.commandResult(key), null);
      }
      assert.equal(failed.engine.revision, prior);
    } finally {
      try {
        db.exec('DROP TRIGGER IF EXISTS reject_handoff_write');
      } finally {
        db.close();
      }
    }

    // Deliver stop packets normally, with no advance to the heartbeat timeout.
    // Check the worker's outgoing reply slot before copying anything across.
    await until(() => {
      assert.ok(!readdirSync(worker.flags.folder!).some((file) => file.endsWith('-back-61.packet')));
      h.relay();
      return !sender.service.busy() && !worker.service.busy() && !worker.engine.liveCount;
    }, 'both hosts to stop promptly after a project rollback');
    assert.equal(h.phase(sender), 'failed');
    assert.equal(h.phase(worker), 'failed');
    assert.match(failed.state()?.message ?? '', /storage/i);
    if (fault === 'receipt') assert.equal(worker.flags.aborted, 1);

    function noDelivery() {
      assert.deepEqual(h.answers(sender), []);
      assert.deepEqual(sender.service.receiptOnly(), []);
      for (const host of [sender, worker]) {
        assert.equal(host.engine.list.length, 1);
        const [thread] = host.engine.list;
        assert.equal(thread.transferId, transfer);
        assert.equal(thread.status, 'interrupted');
        assert.equal(thread.handoff, undefined);
        assert.equal(thread.paired?.digest, undefined);
        assert.equal(thread.paired?.delivered, undefined);
        assert.equal(thread.paired?.pendingReceipt, undefined);
        assert.equal(thread.paired?.recovered, undefined);
      }
    }
    noDelivery();
    await sender.restart();
    await worker.restart();
    noDelivery();
    assert.equal(sender.engine.commandResult(key), null);
    await assert.rejects(worker.request({ kind: 'offerReply', transfer }));
    assert.deepEqual(sender.prompts, []);
    assert.deepEqual(worker.prompts, [PROMPT]);
  });
}

test('failed receipt storage can never be acknowledged from in-memory state', async (t) => {
  const h = delayedSync(t);
  const { sender, worker } = h;
  h.shared.hold = true;
  await sender.request(await h.arm());
  await h.heartbeat('03', () => h.relay());
  await until(() => worker.releases.length === 1, 'a held worker');
  await sender.restart();
  const sent = sender.engine.list[0];
  const { taskResult } = await import('../packages/worker/src/task-proof.ts');
  const result = taskResult(sent.paired!.proof, 'gpu', ANSWER);
  const store = (sender.engine as unknown as { store: import('../packages/core/src/store.ts').Store }).store;
  t.mock.method(store, 'write', () => {
    throw Error('private database diagnostic');
  });
  assert.throws(() => sender.engine.recoverHandoff(sent.id, result), {
    message: 'Hive could not save changes to this project.',
  });
  assert.equal(sender.engine.writeFailed, true);
  assert.equal(sender.engine.list[0].paired?.recovered, undefined);
  assert.equal(sent.paired?.recovered, undefined);
  assert.throws(() => sender.engine.recoverHandoff(sent.id, result), /changed/);
  assert.deepEqual(h.answers(sender), []);
  await sender.restart();
  assert.equal(sender.engine.list[0].paired?.recovered, undefined);
  assert.deepEqual(sender.service.receiptOnly(), []);
  worker.releases.shift()!();
});

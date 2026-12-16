import { openTaskLeases, type Reservation, type Ticket } from '../../../packages/worker/src/task-leases.ts';
import { reconcileTask } from '../../../packages/worker/src/task-receipt.ts';
import {
  makeTaskProof,
  reservationSchema,
  taskProofSchema,
  taskRouteSchema,
  type TaskRoute,
  taskTeamSchema,
  type TaskTeam,
  taskResult,
  verifyTaskResult,
  type TaskResult,
} from '../../../packages/worker/src/task-proof.ts';
import type { UncertainTask } from '../../../packages/contracts/src/task-handoff.ts';
import type { taskDurations } from '../../../packages/worker/src/task-durations.ts';
import {
  durationKey,
  placeTask,
  scopeAllows,
  type RoutingScope,
} from '../../../packages/contracts/src/task-placement.ts';
import type { TaskCosts } from '../../../packages/worker/src/task-costs.ts';
import type { taskCleanup } from '../../../packages/worker/src/task-cleanup.ts';
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import { pairedAnswer as answer } from '../../../packages/core/src/paired-answer.ts';
import type { PoolMachine, Provider } from '../../../packages/contracts/src/index.ts';
import { taskAction, type TaskAction, type TaskState } from '../../../packages/contracts/src/task-handoff.ts';
import { poolHosts, taskIntent, type ComputeAssignment } from '../../../packages/contracts/src/compute.ts';
import { assessCompute, fitCompute, type ComputeHost } from '../../../packages/worker/src/compute-fit.ts';
import { redact, type Engine } from '../../../packages/core/src/engine.ts';
import { redact as redactProvider } from '../../../packages/providers/src/types.ts';
import { taskChannel, type TaskChannelOptions } from '../../../packages/worker/src/task-channel.ts';
import { projectStamp } from '../../../packages/worker/src/project-stamp.ts';
import { openReviewMailbox, ReviewMailboxError } from '../../../packages/worker/src/review-mailbox.ts';
import type { TaskGrant } from '../../../packages/worker/src/pairing.ts';
import type { openTrustStore } from '../../../packages/worker/src/trust-store.ts';

export type TaskOptions = {
  cwd: string;
  folder: () => string;
  engine: Engine;
  pool: () => PoolMachine[];
  blocked: () => boolean;
  local?: () => ComputeHost;
  workerPaused?: () => boolean;
  preferFaster?: () => boolean;
  offerChecks?: () => Pick<TaskGrant, 'projectRuntime' | 'gpuLimits'>;
  permission?: () => 'auto' | 'ask';
  notify: () => void;
  stamp?: typeof projectStamp;
  workspaceBase?: (lead: string) => string | undefined;
  intervalMs?: number;
  now?: () => number;
};
type Internal = TaskOptions &
  Pick<TaskChannelOptions, 'identity' | 'hub' | 'joined'> & {
    root: string;
    costs: TaskCosts;
    durations: ReturnType<typeof taskDurations>;
    project: string;
    routing: () => { allowed: string[]; scopes: Record<string, RoutingScope> };
    setScope: (peer: string, previous: RoutingScope, scope: RoutingScope) => void;
    setAllowed: (id: string, enabled: boolean) => void;
    cleanup: ReturnType<typeof taskCleanup>;
    trust: ReturnType<typeof openTrustStore>;
  };
type Start = Extract<TaskAction, { peer: string }>;
const hash = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const ready = z.strictObject({
  protocol: z.literal(2),
  paused: z.literal(true).optional(),
  revision: hash,
  checkout: z.literal('isolated').optional(),
  provider: z.enum(['demo', 'codex', 'claude']),
});
const offer = z.strictObject({
  reservation: reservationSchema,
  route: taskRouteSchema.optional(),
  team: taskTeamSchema.optional(),
  automatic: z.literal(true).optional(),
  revision: hash,
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(32000)
    .regex(/^[^\p{Surrogate}]*$/u),
  compute: z.enum(['cpu', 'gpu', 'auto']),
});
const start = z.strictObject({ fence: z.int().positive(), requestHash: z.string().regex(/^[a-f0-9]{64}$/) });
const unavailable = 'Check that both computers are paired, have a shared folder and are available.';
const mismatch = 'Open the same clean Git revision on both computers.';
const uncertain = 'Connection interrupted. Check the worker for partial work before trying again.';
const clean = (s: string) => redactProvider(redact(s));
const safe = (fn: () => void) => {
  try {
    fn();
  } catch {
    /* A changed folder or packet is never a reason to remove other files. */
  }
};

// A host tensor check cannot establish what an isolated project interpreter
// imports. Inspect fixed entry names only, including ignored files. Never follow
// a link, read the contents or invoke a project-controlled interpreter.
export function separatePython(cwd: string) {
  try {
    if (!lstatSync(cwd).isDirectory()) return true;
    return [
      '.venv',
      'venv',
      '.conda',
      'pyvenv.cfg',
      'uv.lock',
      'poetry.lock',
      'Pipfile.lock',
      '.python-version',
    ].some((name) => !!lstatSync(join(cwd, name), { throwIfNoEntry: false }));
  } catch {
    return true;
  }
}

// A grant is an in-memory, single-use reservation for a specific signing key.
// The public discovery code identifies mailbox slots. It grants no authority.
export function openTaskHandoff(opts: Internal) {
  const { engine, now = Date.now, intervalMs = 600, stamp = projectStamp } = opts;
  let state: TaskState | null = null;
  // One owner per project service. Open existing ledgers at startup to fence
  // interrupted attempts, leaving a machine with no handoffs free of files.
  let ledger: ReturnType<typeof openTaskLeases> | undefined;
  function leases() {
    if (closed) throw Error('Service closed.');
    return (ledger ??= openTaskLeases(opts.root, opts.project, now));
  }
  function uncertainTasks(): UncertainTask[] {
    if (!ledger || closed) return [];
    try {
      const rows = ledger.outstanding().filter((r) => r.state === 'uncertain');
      if (!rows.length) return [];
      const byTransfer = new Map(engine.list.filter((t) => t.transferId).map((t) => [t.transferId, t.id]));
      return rows.map(({ transfer, worker, createdAt }) => ({
        transfer,
        worker,
        createdAt,
        thread: byTransfer.get(transfer),
      }));
    } catch {
      return [];
    } // A ledger outage must not disable unrelated local work. Sends still check it directly.
  }
  // A crash after the lease commit but before the conversation commit
  // leaves an inspection copy without a hold. Only the matching successful
  // ledger entry (never an abandoned lease) can authorize its ACK.
  function receiptOnly(): string[] {
    if (!ledger || closed) return [];
    const transfers: string[] = [];
    for (const t of engine.list) {
      const pair = t.paired;
      if (pair?.role !== 'sender' || !pair.recovered || t.handoff || !t.transferId) continue;
      try {
        if (ledger.delivered(pair.proof, pair.recovered.digest)) transfers.push(t.transferId);
      } catch {
        /* An unavailable ledger grants no recovery rights. */
      }
    }
    return transfers;
  }
  let controller: AbortController | undefined;
  // The initial Git check owns the controller before a new run has an id.
  // Keep it separate from pending so a stale Stop cannot cancel that check.
  let checking: ReturnType<typeof projectStamp> | undefined;
  let pending: Promise<void> | undefined;
  let advertised: TaskGrant | undefined;
  let closed = false;
  if (existsSync(join(opts.root, 'task-leases-' + opts.project + '.sqlite'))) safe(leases);
  // Persist only packet digests. Terminal notices need time to sync even after quit.
  const sweep = () =>
    safe(() => {
      const folder = opts.folder();
      if (!closed && folder) opts.cleanup.sweep(folder, [opts.root, opts.cwd], now());
    });
  sweep();
  const timer = setInterval(sweep, 30000).unref();
  const notify = () => {
    if (!closed) opts.notify();
  };
  const grant = () => {
    if (engine.writeFailed || !advertised || advertised.expiresAt <= now() + 1000 || opts.workerPaused?.())
      return;
    const checks = opts.offerChecks?.();
    return {
      ...advertised,
      measuredRouting: true as const,
      ...(separatePython(opts.cwd) && { separatePython: true as const }),
      ...checks,
    };
  };
  const cancel = () => {
    advertised = undefined;
    controller?.abort();
  };
  // Cache only the UI snapshot between host samples. Permission checks at
  // dispatch always read the current policy and evidence directly.
  let preview: { key: string; at: number; value: ReturnType<typeof placement> } | undefined;
  function previewPlacement(machines: PoolMachine[]) {
    const key = machines.map((m) => m.id).join(',');
    const at = now();
    if (preview?.key === key && at >= preview.at && at - preview.at < 3000) return preview.value;
    const value = placement(machines);
    preview = { key, at, value };
    return value;
  }
  function placement(machines = opts.pool()) {
    const peers = machines.map((m) => m.id);
    const routing = opts.routing();
    const allowed = routing.allowed.filter((id) => peers.includes(id));
    const scopes = Object.fromEntries(Object.entries(routing.scopes).filter(([id]) => allowed.includes(id)));
    const durations = opts.durations.read(opts.project, ['local', ...peers], now());
    return {
      ...(Object.keys(durations).length ? { durations } : {}),
      ...(separatePython(opts.cwd) && { separatePython: true as const }),
      allowed,
      ...(Object.keys(scopes).length ? { scopes } : {}),
      costs: opts.costs.read(peers, now()),
    };
  }
  function eligible(req: Extract<Start, { kind: 'send' }>) {
    const pool = opts.pool();
    const route: TaskRoute = {};
    if (req.automatic) {
      if (!opts.local) return false;
      const { allowed, scopes, costs, durations, separatePython } = placement(pool);
      const held = new Set(uncertainTasks().map((t) => t.worker));
      const decision = placeTask({
        local: opts.local(),
        machines: pool.filter((m) => allowed.includes(m.id) && !held.has(m.id)),
        deviceId: opts.identity.deviceId,
        provider: req.provider,
        prompt: req.prompt,
        compute: req.compute,
        now: now(),
        scopes,
        costs,
        durations,
        separatePython,
        preferFaster: opts.preferFaster?.(),
      });
      if (decision.peer !== req.peer || decision.code !== req.code)
        throw Error('Placement changed. Review the current destination before sending.');
      if (decision.faster) route.faster = decision.faster;
    }
    const machine = pool.find((m) => m.id === req.peer);
    const g = machine?.activity?.taskGrant;
    if (
      !machine ||
      !g ||
      (req.team && (req.automatic || g.provider !== req.provider)) ||
      g.forDevice !== opts.identity.deviceId ||
      g.code !== req.code ||
      ((g.provider ?? req.provider) === 'demo') !== (req.provider === 'demo') ||
      g.expiresAt <= now()
    )
      return false;
    const intent = taskIntent(req.prompt, req.compute);
    if (fitCompute(intent, poolHosts([machine], now())).use === 'unavailable') return false;
    if (req.automatic && intent.torch && intent.demand !== 'cpu' && g.separatePython && g.projectRuntime)
      route.projectCheckedAt = g.projectRuntime.checkedAt;
    return { machine, route: Object.keys(route).length ? route : undefined };
  }
  // Retrieval is a new signed exchange, never a retry. A verified late reply
  // remains outside chat and the owner must still inspect and release the hold.
  function retrieve(req: Extract<TaskAction, { kind: 'offerReply' | 'getReply' }>): string {
    if (controller || pending) throw Error('Another handoff is in progress.');
    const { transfer } = req;
    const sender = req.kind === 'getReply';
    const role = sender ? 'sender' : 'worker';
    const folder = opts.folder();
    const t = engine.list.find((item) => item.transferId === transfer);
    const pair = t?.paired;
    if (
      !folder ||
      !t ||
      t.handoff ||
      !pair ||
      pair.role !== role ||
      (!sender && pair.delivered) ||
      pair.reconciled ||
      opts.blocked()
    )
      throw Error(unavailable);
    const proof = taskProofSchema.parse(pair.proof);
    const peerId = sender ? proof.worker : proof.coordinator;
    const peer = opts.trust.get(peerId);
    const saved = pair.delivered ? pair.digest : pair.recovered?.digest;
    const delivered = sender && saved && ledger?.delivered(proof, saved) ? saved : undefined;
    if (sender && pair.delivered && !delivered) throw Error(unavailable);
    const valid = () =>
      !closed &&
      !engine.writeFailed &&
      opts.folder() === folder &&
      opts.trust.isTrusted(peerId) &&
      t.transferId === transfer &&
      !t.handoff &&
      !pair.reconciled &&
      (!sender || (delivered ? ledger?.delivered(proof, delivered) : ledger?.held(proof)) === true);
    if (!peer || proof.transfer !== transfer || !valid()) throw Error(unavailable);
    let workerResult: TaskResult | undefined;
    if (!sender) {
      const end = t.messages.findIndex((m) => m.id === pair.responseEnd);
      if (end < 0 || !pair.digest || !pair.use) throw Error('The original reply is unavailable.');
      workerResult = taskResult(proof, pair.use, answer(t.messages.slice(0, end + 1)));
      if (workerResult.digest !== pair.digest) throw Error('The original reply is unavailable.');
    }
    const code = sender ? req.code : randomBytes(6).toString('hex');
    const current: TaskState = {
      run: randomUUID(),
      peer: peerId,
      role,
      phase: sender ? 'connecting' : 'waiting',
      thread: t.id,
      expiresAt: now() + 180000,
      message: sender ? 'Checking the saved reply…' : 'Enter this code in Machines on the original sender.',
      recovery: { transfer, ...(!sender && { code }) },
    };
    const abort = new AbortController();
    controller = abort;
    state = current;
    pending = Promise.resolve().then(async () => {
      try {
        await reconcileTask({
          identity: opts.identity,
          hub: opts.hub,
          peer,
          joined: opts.joined,
          code,
          sender,
          proof,
          workerResult,
          valid,
          folder,
          privatePaths: [opts.root, opts.cwd],
          cleanup: opts.cleanup,
          signal: abort.signal,
          now,
          intervalMs,
          save: sender
            ? (result) => {
                if (result.text !== clean(result.text) || abort.signal.aborted || !valid()) throw Error();
                // If the original ACK got lost, confirm the exact durable digest.
                // No duplicate answer, event, timing measurement or status change.
                if (delivered && delivered !== result.digest) throw Error();
                engine.recoverHandoff(t.id, result);
              }
            : undefined,
        });
        if (!sender) engine.recoverHandoff(t.id);
        current.phase = 'done';
        current.message = delivered
          ? 'Sent another receipt for the original reply.'
          : sender
            ? 'Reply saved for inspection. Check the worker before releasing this hold.'
            : 'The sender confirmed this reply.';
      } catch {
        current.phase = 'failed';
        current.message =
          sender && t.paired?.recovered
            ? 'Reply saved. Delivery confirmation was interrupted.'
            : abort.signal.aborted
              ? 'Reply exchange stopped.'
              : 'Couldn’t confirm the saved reply. Check the pairing and request a new code.';
      } finally {
        delete current.recovery?.code;
        delete current.expiresAt;
        controller = undefined;
        pending = undefined;
        notify();
      }
    });
    notify();
    return t.id;
  }
  async function request(body: unknown): Promise<string> {
    const parsed = taskAction.safeParse(body);
    if (closed || !parsed.success) throw Error('Invalid task request.');
    if (engine.writeFailed && parsed.data.kind !== 'stop') throw Error(unavailable);
    if (parsed.data.kind === 'placement') {
      const { id, enabled } = parsed.data;
      if (!opts.trust.isTrusted(id) || (enabled && !opts.folder())) throw Error(unavailable);
      opts.setAllowed(id, enabled);
      preview = undefined;
      notify();
      return '';
    }
    if (parsed.data.kind === 'scope') {
      const { id, previous, scope } = parsed.data;
      if (!opts.trust.isTrusted(id) || !opts.folder()) throw Error(unavailable);
      try {
        opts.setScope(id, previous, scope);
      } catch {
        throw Error('Could not update routing. Check the current rule and try again.');
      } finally {
        preview = undefined;
        notify();
      }
      return '';
    }
    if (parsed.data.kind === 'abandon') {
      if (controller || pending || !ledger) throw Error('Wait for active handoffs to finish.');
      try {
        ledger.abandon(parsed.data.transfer);
      } catch {
        throw Error('The task changed. Review it again.');
      }
      notify();
      return '';
    }
    if (parsed.data.kind === 'offerReply' || parsed.data.kind === 'getReply') return retrieve(parsed.data);
    if (!('peer' in parsed.data)) {
      const req = parsed.data;
      if (!state || req.run !== state.run) throw Error('Task changed.');
      if (req.kind === 'stop' && pending && controller) cancel();
      else if (req.kind === 'dismiss' && !controller) {
        state = null;
        notify();
      } else throw Error('Task changed.');
      return '';
    }
    const req = parsed.data;
    if (controller || pending) throw Error('Another handoff is in progress.');
    const peer = opts.trust.get(req.peer);
    const folder = opts.folder();
    if (!folder || !peer || peer.status !== 'trusted' || opts.blocked()) throw Error(unavailable);
    if (req.kind === 'send' && (!eligible(req) || clean(req.prompt) !== req.prompt))
      throw Error('Check the grant, available hardware and prompt for sensitive values.');
    const box = openReviewMailbox(folder, [opts.root, opts.cwd]);
    const sender = req.kind === 'send';
    const initialAsk =
      sender && req.team ? engine.checkPairedRound(req.team, req.provider, req.accountId) : false;
    if (sender) {
      let busy: boolean;
      try {
        busy = leases()
          .outstanding()
          .some((r) => r.worker === req.peer);
      } catch {
        throw Error('Cannot verify the project task ledger.');
      }
      if (busy) throw Error('Review the previous task on this worker in Machines before sending more work.');
    }
    const code = sender ? req.code : randomBytes(6).toString('hex');
    const workerProvider = sender
      ? (opts.pool().find((m) => m.id === req.peer)?.activity?.taskGrant?.provider ?? req.provider)
      : req.provider;
    const permission = opts.permission?.();
    let peerHub: string | undefined;
    const channel = taskChannel({
      ...opts,
      peer,
      sender,
      code,
      joined(id) {
        if (!opts.joined(id)) return false;
        peerHub = id;
        return true;
      },
    });
    const startedAt = now();
    let setupMs: number | undefined;
    let lostLink = false;
    const abort = new AbortController();
    controller = abort;
    const { signal } = abort;
    try {
      checking = stamp(opts.cwd, signal);
      const revision = await checking;
      checking = undefined;
      if (!revision) throw Error(mismatch);
      function checkBase() {
        if (req.kind !== 'send' || !req.team) return;
        const lead = engine.list.find((t) => t.id === req.team!.lead);
        if (lead?.isolated && opts.workspaceBase?.(lead.id) !== revision)
          throw Error(
            'The isolated lead and worker need the same starting commit. Check the project revision.',
          );
      }
      checkBase();
      const target = sender ? eligible(req) : undefined;
      if (
        signal.aborted ||
        closed ||
        engine.writeFailed ||
        opts.folder() !== folder ||
        !opts.trust.isTrusted(req.peer) ||
        opts.blocked() ||
        (sender && !target)
      )
        throw Error(unavailable);
      const current: TaskState = {
        run: randomUUID(),
        peer: req.peer,
        role: sender ? 'sender' : 'worker',
        phase: sender ? 'connecting' : 'waiting',
        message: sender ? 'Checking the worker…' : 'Ready for one task.',
      };
      let team: TaskTeam | undefined;
      const route = target ? target.route : undefined;
      if (sender) {
        const ask = req.team && engine.checkPairedRound(req.team, req.provider, req.accountId);
        current.thread = engine.beginHandoff('sender', channel.transfer, req).id;
        if (req.team)
          team = {
            ...req.team,
            child: current.thread,
            ask: !!(initialAsk || ask || permission === 'ask' || opts.permission?.() === 'ask'),
          };
      } else {
        current.expiresAt = now() + 600_000;
        advertised = {
          forDevice: req.peer,
          provider: req.provider,
          code,
          expiresAt: current.expiresAt,
          ...(separatePython(opts.cwd) && { separatePython: true as const }),
        };
      }
      state = current;
      const lane = sender ? 'out' : 'back',
        incoming = sender ? 'back' : 'out';
      let reservation: Reservation | undefined;
      let ticket: Ticket | undefined;
      const own = new Map<number, string>();
      let connected = false,
        committed = false;
      let deadline = current.expiresAt ?? now() + 180000;
      let failure = sender
        ? 'Could not connect to the worker. No local task was started.'
        : 'The task offer expired or could not be verified.';
      const thread = () => engine.list.find((t) => t.id === current.thread);
      function phase(value: TaskState['phase'], message: string) {
        current.phase = value;
        current.message = message;
        notify();
      }
      function put(index: number, value?: unknown) {
        const packet = index === 0 ? channel.hello() : channel.seal(lane, index, value);
        opts.cleanup.remember(
          folder,
          channel.transfer,
          lane,
          index,
          packet,
          now() + (index >= 62 ? 90000 : 45 * 60000),
        );
        own.set(index, packet);
        box.put(channel.transfer, lane, index, packet);
      }
      function get(index: number) {
        try {
          return box.get(channel.transfer, incoming, index);
        } catch (e) {
          if (e instanceof ReviewMailboxError) return null;
          throw e;
        }
      }
      function check() {
        signal.throwIfAborted();
        // A rolled-back completion can leave a captured worker object with a
        // reply that was never committed. Stop this exchange before sending
        // any more heartbeats, results or receipts from either side.
        if (engine.writeFailed) throw Error();
        if (
          (peerHub && !opts.joined(peerHub)) ||
          now() >= deadline ||
          opts.folder() !== folder ||
          !opts.trust.isTrusted(req.peer) ||
          thread()?.status === 'stopped'
        )
          throw Error();
        if (team) {
          const ask = engine.checkPairedRound(team, req.provider, req.accountId, team.child);
          if ((ask || opts.permission?.() === 'ask') && !team.ask) throw Error();
        }
        if (connected) {
          const stop = get(63);
          if (stop && channel.open(incoming, 63, stop) === 'stop') throw Error();
        }
      }
      async function receive(index: number) {
        for (;;) {
          if (sender && now() >= deadline) lostLink = true;
          check();
          const packet = get(index);
          if (packet) return packet;
          await wait(intervalMs, undefined, { signal });
        }
      }
      const read = async (index: number) => channel.open(incoming, index, await receive(index));
      // Both owners must still be present. A distinct signed slot per heartbeat
      // prevents replay from extending the 90-second grace period.
      async function monitor<T>(getResult: () => T | undefined): Promise<T> {
        const started = now();
        deadline = started + 25 * 60000;
        const heartbeatMs = 30000;
        let last = started,
          next = started,
          sent = 3,
          expected = 3;
        for (;;) {
          check();
          const time = now();
          if (time - last >= 90000) {
            lostLink = true;
            throw Error();
          }
          if (time >= next && sent <= 60) {
            put(sent++, 'present');
            next = time + heartbeatMs;
          }
          // A sync client can deliver independent files out of order or miss
          // one entirely. Check at most three slots during the grace period.
          // A newer authenticated heartbeat retires every earlier slot.
          const ahead = Math.max(0, Math.floor((time - last) / heartbeatMs));
          for (let index = Math.min(60, expected + ahead); index >= expected; index--) {
            const heartbeat = get(index);
            if (!heartbeat) continue;
            if (channel.open(incoming, index, heartbeat) !== 'present') throw Error();
            if (ticket) leases().heartbeat(ticket);
            expected = index + 1;
            last = time;
            break;
          }
          const result = getResult();
          if (result !== undefined) return result;
          await wait(intervalMs, undefined, { signal });
        }
      }
      async function carry() {
        try {
          if (sender) put(0);
          const hello = await receive(0);
          check();
          channel.accept(hello);
          if (!sender) {
            advertised = undefined;
            phase('connecting', 'Checking the shared revision…');
            put(0);
          }
          connected = true;
          deadline = Math.min(deadline, now() + 180000);
          if (sender) {
            failure = 'Update Hive on both computers before sending this task.';
            const worker = ready.parse(await read(1));
            if (worker.paused) {
              failure = 'The worker is reserved for local use. No work started.';
              throw Error();
            }
            failure = mismatch;
            if (worker.revision !== revision || (await stamp(opts.cwd, signal)) !== revision) throw Error();
            checkBase();
            check();
            failure = 'Worker provider changed. Check the worker and try again.';
            if (worker.provider !== workerProvider) throw Error();
            if (worker.provider !== 'demo' && worker.checkout !== 'isolated') {
              failure = 'Update Hive on the worker to use an isolated checkout. No work started.';
              throw Error();
            }
            // The grant has been spent. Check local authorization again before
            // sharing the prompt and again before allowing execution.
            const confirmPermission = () => {
              if (!req.automatic) return;
              const intent = taskIntent(req.prompt, req.compute);
              if (
                !route?.projectCheckedAt &&
                intent.torch &&
                intent.demand !== 'cpu' &&
                separatePython(opts.cwd)
              ) {
                failure = 'Project Python changed before dispatch. No work started.';
                throw Error();
              }
              const { allowed, scopes } = opts.routing();
              if (!allowed.includes(req.peer)) {
                failure = 'Automatic routing was turned off. No work started.';
                throw Error();
              }
              if (!scopeAllows(scopes[req.peer], intent)) {
                failure = 'The new routing rule excludes this task. No work started.';
                throw Error();
              }
              // Capacity can recover during the handshake. A fallback must
              // never turn into an unmeasured move while the grant is in use.
              if (
                !route?.faster &&
                (!opts.local || assessCompute(intent, opts.local()).use !== 'unavailable')
              ) {
                failure = 'Capacity is available here again. No work started. Send again to run locally.';
                throw Error();
              }
              if (route?.faster) {
                // The worker has spent the single-use grant at hello. Keep its
                // original signed report and re-check our side of the decision:
                // a measured win, or GPU work that would use this machine's CPU.
                const at = now();
                const peer = target && target.machine;
                const recheck = (preferFaster: boolean) => {
                  const selected =
                    peer &&
                    opts.local &&
                    placeTask({
                      ...placement([peer]),
                      machines: [peer],
                      local: opts.local(),
                      deviceId: opts.identity.deviceId,
                      provider: req.provider,
                      prompt: req.prompt,
                      compute: req.compute,
                      preferFaster,
                      now: at,
                      connectingMs: at - startedAt,
                    });
                  return (
                    !!selected &&
                    selected.peer === req.peer &&
                    selected.code === req.code &&
                    selected.faster === route.faster
                  );
                };
                const preferFaster = !!opts.preferFaster?.();
                if (!recheck(preferFaster)) {
                  failure =
                    !preferFaster && recheck(true)
                      ? 'Faster routing was turned off. No work started.'
                      : 'The worker no longer has a clear advantage over this computer. No work started.';
                  throw Error();
                }
              }
            };
            confirmPermission();
            failure = 'The worker could not accept this task. No work started.';
            reservation = leases().reserve(channel.transfer, req.peer);
            put(1, {
              reservation,
              route,
              team,
              revision,
              prompt: req.prompt,
              compute: req.compute,
              automatic: req.automatic,
            });
            if ((await read(2)) !== reservation.leaseId) throw Error();
            check();
            confirmPermission();
            failure = uncertain;
            checkBase();
            ticket = leases().claim(reservation);
            const proof = makeTaskProof(ticket, {
              route,
              coordinator: opts.identity.deviceId,
              coordinatorHub: opts.hub,
              workerHub: peerHub!,
              team,
              revision,
              provider: worker.provider,
              prompt: req.prompt,
              compute: req.compute,
              automatic: req.automatic,
            });
            engine.bindHandoff(current.thread!, proof);
            put(2, { fence: ticket.fence, requestHash: proof.requestHash });
            setupMs = now() - startedAt;
            phase('running', 'Running on the paired computer…');
            const packet = await monitor(() => get(61) ?? undefined);
            check();
            const result = verifyTaskResult(proof, channel.open(incoming, 61, packet));
            if (route?.faster && result.use !== route.faster) throw Error();
            if (result.text !== clean(result.text)) throw Error();
            engine.stageHandoffReceipt(current.thread!, result);
            leases().complete(ticket, result.digest);
            const message =
              'Paired task complete · ' +
              result.use.toUpperCase() +
              ' assigned · ' +
              revision.slice(0, 8) +
              '. Files remain on the worker.';
            engine.finishHandoff(current.thread!, message, true, result.text, worker.provider, {
              digest: result.digest,
              use: result.use,
            });
            committed = true;
            // Measure through durable receipt on this sender's clock. A late, corrupt or
            // interrupted delivery cannot contribute a fast time to the next decision.
            safe(() => {
              const end = now();
              const intent = taskIntent(req.prompt, req.compute);
              if (
                !team &&
                !intent.devicePinned &&
                !intent.environmentPinned &&
                !intent.systemPython &&
                opts.trust.isTrusted(req.peer)
              )
                opts.durations.record(
                  opts.project,
                  req.peer,
                  durationKey(worker.provider, { intent, use: result.use }),
                  end - startedAt,
                  end,
                );
              preview = undefined;
            });
            safe(() => put(62, result.digest));
            phase('done', message);
          } else {
            // Keep the hello available until the sender acknowledges a withdrawn offer.
            const paused = opts.workerPaused?.();
            if (paused) failure = 'This computer is reserved for local use. Check machine limits.';
            put(1, {
              protocol: 2,
              ...(paused && { paused: true }),
              revision,
              provider: req.provider,
              ...(req.provider !== 'demo' && { checkout: 'isolated' }),
            });
            const task = offer.parse(await read(1));
            if (paused) throw Error();
            failure = mismatch;
            if (task.revision !== revision) throw Error();
            check();
            failure = 'The worker cannot start this task. Check its account and hardware.';
            const checkWorker = () => {
              if ((permission === 'ask' && opts.permission?.() !== 'ask') || opts.blocked()) throw Error();
              if (opts.workerPaused?.()) {
                failure = 'This computer is reserved for local use. Check machine limits.';
                throw Error();
              }
              if ((task.team && task.automatic) || (task.route && !task.automatic)) throw Error();
              if (task.automatic) {
                const host = opts.local?.();
                const intent = taskIntent(task.prompt, task.compute);
                if (
                  (task.route?.projectCheckedAt !== undefined &&
                    (!host?.separatePython ||
                      task.route.projectCheckedAt !== host.projectCheckedAt ||
                      !intent.torch)) ||
                  (intent.torch &&
                    intent.demand !== 'cpu' &&
                    separatePython(opts.cwd) &&
                    (!task.route?.projectCheckedAt ||
                      !host?.separatePython ||
                      !host.projectCheckedAt ||
                      !host.gpus.some((g) => g.projectTorch === true)))
                ) {
                  failure = 'Check the project Python environment before sending a PyTorch task manually.';
                  throw Error();
                }
                if (
                  !host ||
                  host.onBattery === true ||
                  host.agents !== 0 ||
                  fitCompute(intent, [host], true).use === 'unavailable' ||
                  (task.route?.faster &&
                    assessCompute(intent, host, {
                      automaticPeer: true,
                      requireProof: task.route.faster === 'gpu',
                    }).use !== task.route.faster)
                )
                  throw Error();
              }
            };
            if (clean(task.prompt) !== task.prompt) throw Error();
            checkWorker();
            if (
              task.reservation.transfer !== channel.transfer ||
              task.reservation.worker !== opts.identity.deviceId
            )
              throw Error();
            put(2, task.reservation.leaseId);
            const begin = start.parse(await read(2));
            const proof = makeTaskProof(
              { ...task.reservation, fence: begin.fence },
              {
                coordinator: req.peer,
                coordinatorHub: peerHub!,
                workerHub: opts.hub,
                team: task.team,
                revision,
                provider: req.provider,
                prompt: task.prompt,
                compute: task.compute,
                automatic: task.automatic,
                route: task.route,
              },
            );
            if (begin.requestHash !== proof.requestHash || (await stamp(opts.cwd, signal)) !== revision)
              throw Error();
            check();
            checkWorker();
            const t = engine.beginHandoff('worker', channel.transfer, {
              ...task,
              proof,
              provider: req.provider,
              accountId: req.accountId,
            });
            current.thread = t.id;
            failure = uncertain;
            phase('running', 'Running one task on this computer…');
            const result = await monitor(() => {
              if (t.status === 'running' || t.status === 'approval') return undefined;
              if (t.status !== 'idle' || !t.lastCompute) throw Error();
              return taskResult(proof, t.lastCompute.use, answer(t.messages));
            });
            check();
            if (t.paired?.digest !== result.digest || t.paired.use !== result.use)
              throw Error('Worker reply changed.');
            put(61, result);
            failure = 'Task finished here. Delivery was not confirmed. Check the sender before retrying.';
            deadline = now() + 90000;
            if ((await read(62)) !== result.digest) throw Error();
            check();
            engine.finishHandoff(t.id, 'Response saved by the paired computer.', true);
            committed = true;
            phase('done', 'Response saved by the paired computer.');
          }
        } catch {
          if (!committed) {
            if (reservation) safe(() => leases().cancel(reservation!));
            if (connected) safe(() => put(63, 'stop'));
            const message = engine.writeFailed
              ? 'Project storage failed. Check both computers for partial work.'
              : signal.aborted || thread()?.status === 'stopped'
                ? 'Task stopped. Check both computers for partial work.'
                : failure;
            if (current.thread) safe(() => engine.finishHandoff(current.thread!, message));
            phase('failed', message);
          }
        } finally {
          // Measure the sender's setup time only. A long provider turn is not
          // evidence of a slow connection. User stops do not lower reliability.
          safe(() => {
            if (
              sender &&
              (committed || lostLink) &&
              !engine.writeFailed &&
              !signal.aborted &&
              thread()?.status !== 'stopped' &&
              opts.trust.isTrusted(req.peer)
            ) {
              const ended = now();
              opts.costs.record(req.peer, setupMs ?? ended - startedAt, committed, ended);
              preview = undefined;
            }
          });
          advertised = undefined;
          for (const [index, packet] of own) {
            if (index >= 62) continue;
            safe(() => {
              if (box.remove(channel.transfer, lane, index, packet))
                opts.cleanup.forget(folder, channel.transfer, lane, index);
            });
          }
          controller = undefined;
          pending = undefined;
          notify();
        }
      }
      pending = Promise.resolve().then(carry);
      notify();
      return current.thread ?? '';
    } catch (e) {
      checking = undefined;
      controller = undefined;
      advertised = undefined;
      throw e;
    }
  }
  return {
    request,
    placement,
    previewPlacement,
    recordLocal(provider: Provider, assignment: ComputeAssignment, elapsed: number) {
      if (
        closed ||
        !opts.folder() ||
        assignment.intent.devicePinned ||
        assignment.intent.environmentPinned ||
        assignment.intent.systemPython
      )
        return;
      opts.durations.record(opts.project, 'local', durationKey(provider, assignment), elapsed, now());
      preview = undefined;
    },
    grant,
    uncertainTasks,
    receiptOnly,
    state: () => state,
    busy: () => !!controller,
    cancel,
    async close() {
      closed = true;
      cancel();
      clearInterval(timer);
      await checking?.catch(() => {});
      await pending;
      ledger?.close();
    },
  };
}

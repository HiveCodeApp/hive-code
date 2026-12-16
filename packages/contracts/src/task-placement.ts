// Decides where a NEW task should run when the person has not picked a machine. Pure and
// browser-safe: every input is supplied by the caller.
//
// This is a suggestion only. A peer's report (its load, its grant) is the peer's own claim
// and authorizes nothing: the handoff that follows verifies the peer's identity, trust and
// grant again on both ends before any work moves.

import { assessCompute, fitCompute, type ComputeHost } from '../../worker/src/compute-fit.ts';
import { computePromptLimit } from '../../worker/src/task-compute.ts';
import { poolHosts, taskIntent, type ComputeChoice, type ComputeAssignment } from './compute.ts';
import type { PoolMachine, Provider } from './index.ts';

export const routingScopes = ['all', 'gpu', 'required', 'build-test'] as const;
export type RoutingScope = (typeof routingScopes)[number];

// Match the request, before the worker chooses hardware or falls back to CPU.
export function scopeAllows(scope: RoutingScope | undefined, intent: ReturnType<typeof taskIntent>) {
  switch (scope) {
    case undefined:
    case 'all':
      return true;
    case 'gpu':
      return intent.demand === 'prefer-gpu' || intent.demand === 'require-gpu';
    case 'required':
      return intent.demand === 'require-gpu';
    case 'build-test':
      return intent.workload === 'build' || intent.workload === 'test';
    default:
      return false;
  }
}

export type LinkCost = { samples: number; overheadMs: number; successRate: number };
export type TaskPlacement = { peer: string | null; code?: string; reason: string; faster?: 'cpu' | 'gpu' };

const DEVICE = /^[A-Za-z0-9_-]{43}$/;
const CODE = /^[0-9a-f]{12}$/;
/** A grant lives at most this long past the report that carries it. */
const MAX_GRANT_TTL_MS = 10 * 60_000;
const MIN_SAMPLES = 3;
const MIN_SUCCESS_RATE = 0.75;
const MAX_OVERHEAD_MS = 30_000;
/** Overheads this close to the best one count as equal. */
const OVERHEAD_TIE_MS = 1_000;

export type TaskDuration = { samples: number; medianMs: number; lowMs: number; highMs: number };
export type TaskDurations = Record<string, Record<string, TaskDuration>>;

// Deliberately exclude prompt text, machine names, accounts and model IDs.
// Compare only jobs using the same family of tools and the same compute mode.
export function durationKey(provider: Provider, { intent, use }: ComputeAssignment) {
  return [provider, intent.workload, use, intent.backend, intent.torch ? 'torch' : 'plain'].join(':');
}

export function taskDuration(
  durations: TaskDurations | undefined,
  machine: string,
  provider: Provider,
  assignment: ComputeAssignment,
) {
  const key = durationKey(provider, assignment);
  const history = durations && Object.hasOwn(durations, machine) ? durations[machine] : undefined;
  const sample = history && Object.hasOwn(history, key) ? history[key] : undefined;
  if (!sample) return;
  const { samples, lowMs, medianMs, highMs } = sample;
  if (
    ![samples, lowMs, medianMs, highMs].every(Number.isSafeInteger) ||
    samples < 1 ||
    samples > 9 ||
    lowMs <= 0 ||
    lowMs > medianMs ||
    medianMs > highMs ||
    highMs > 3600000
  )
    return;
  return sample;
}

// A whole turn includes provider latency and can involve very different amounts of work.
// Require non-overlapping ranges plus a margin. Never treat a missing history as a slow host.
function fasterWorker(
  tier: ComputeHost[],
  durations: TaskDurations | undefined,
  provider: Provider,
  assignment: ComputeAssignment,
) {
  if (!durations || tier.length < 2) return;
  const observed = [];
  for (const host of tier) {
    const sample = taskDuration(durations, host.id, provider, assignment);
    if (!sample || sample.samples < MIN_SAMPLES) return;
    observed.push({ host, ...sample });
  }
  observed.sort((a, b) => a.highMs - b.highMs);
  const [first, ...others] = observed;
  const threshold = first.highMs + Math.max(1000, Math.ceil(first.highMs * 0.2));
  if (others.every((other) => threshold < other.lowMs)) return first.host;
}

// The only strings ever returned as `reason`: no machine names, paths or prompt text.
const REASON = {
  cpu: 'You selected CPU, so this task stays on this machine.',
  local: 'This machine can run the task, so it stays here.',
  gpuOnly: 'Only GPU work moves to another computer automatically, so this task stays here.',
  gpu: 'This machine cannot run the task right now. A paired machine with a free matching GPU offered to take it.',
  toGpu:
    'This machine would run the task on its CPU. A paired machine with a free, checked matching GPU offered to take it.',
  cpuHere:
    'No paired machine with a free, checked matching GPU offered to take this task, so it stays here and uses the CPU.',
  noGpu:
    'This machine cannot run the task right now, and no paired machine that offered to take it has a free matching GPU.',
  slow: 'This machine cannot run the task right now, and the connection to each paired machine that offered to take it has been slow or unreliable.',
  none: 'This machine cannot run the task right now, and no idle paired machine has offered to take it.',
} as const;

/** The measured cost of a link, once there are enough samples to judge it. */
function measured(costs: Record<string, LinkCost> | undefined, id: string): LinkCost | null {
  const cost = costs && Object.hasOwn(costs, id) ? costs[id] : undefined;
  if (
    !cost ||
    !Number.isSafeInteger(cost.samples) ||
    cost.samples > 12 ||
    cost.overheadMs < 0 ||
    cost.successRate < 0 ||
    cost.successRate > 1 ||
    !Number.isFinite(cost.overheadMs) ||
    !Number.isFinite(cost.successRate) ||
    cost.samples < MIN_SAMPLES
  )
    return null;
  return cost;
}

export function placeTask(input: {
  local: ComputeHost;
  machines: PoolMachine[];
  deviceId: string;
  provider: Provider;
  prompt: string;
  compute: ComputeChoice;
  now: number;
  scopes?: Record<string, RoutingScope>;
  costs?: Record<string, LinkCost>;
  durations?: TaskDurations;
  separatePython?: true;
  preferFaster?: boolean;
  /** Time already spent connecting. Only set by the sender after selecting a worker. */
  connectingMs?: number;
}): TaskPlacement {
  const { deviceId, provider, now, costs } = input;
  if (input.compute === 'cpu') return { peer: null, reason: REASON.cpu };
  // Instructions about privacy, device selection or environments can also
  // appear after the classifier's bounded input. Never transfer an unseen tail.
  if (input.prompt.length > computePromptLimit)
    return {
      peer: null,
      reason:
        'This prompt is too long to check all routing instructions. It stays here unless you choose a worker.',
    };
  const intent = taskIntent(input.prompt, input.compute);
  // Only work that benefits from a GPU moves automatically, and only onto a
  // worker's GPU. CPU work stays here even when this machine is busy.
  if (intent.demand === 'cpu') return { peer: null, reason: REASON.gpuOnly };
  const needsProjectPython = intent.torch;
  const environmentReason =
    'Host checks cannot verify the project Python environment. Check it on the worker before sending manually.';
  if (intent.localOnly || intent.systemPython)
    return { peer: null, reason: 'The requested computer or system environment keeps this task here.' };
  if (intent.environmentPinned)
    return {
      peer: null,
      reason: 'This task specifies a Python environment. Verify it on the worker before sending manually.',
    };
  // Ordinals and visibility masks have meaning only in the original environment.
  if (intent.devicePinned)
    return {
      peer: null,
      reason:
        'This task names a device index or visibility mask. Confirm the device on the worker before sending manually.',
    };
  const here = assessCompute(intent, input.local);
  const localSample =
    here.use !== 'unavailable' && input.preferFaster && intent.workload !== 'general'
      ? taskDuration(input.durations, 'local', provider, { intent, use: here.use })
      : undefined;
  // Work that would fall back to this machine's CPU still looks for a worker's GPU.
  if (here.use === 'gpu' && (!localSample || localSample.samples < MIN_SAMPLES))
    return { peer: null, reason: REASON.local };

  let restricted = false;
  let isolated = false;
  const codes = new Map<string, string>();
  const granted: PoolMachine[] = [];
  for (const machine of input.machines) {
    const { id, lastReportAt, activity } = machine;
    const grant = activity?.taskGrant;
    if (
      grant &&
      lastReportAt !== null &&
      !codes.has(id) &&
      id !== deviceId &&
      id !== input.local.id &&
      DEVICE.test(id) &&
      grant.forDevice === deviceId &&
      grant.provider === provider &&
      CODE.test(grant.code) &&
      Number.isSafeInteger(grant.expiresAt) &&
      grant.expiresAt > now &&
      grant.expiresAt > lastReportAt &&
      grant.expiresAt - lastReportAt <= MAX_GRANT_TTL_MS &&
      activity.onBattery !== true &&
      activity.agents === 0
    ) {
      if (!scopeAllows(input.scopes?.[id], intent)) {
        restricted = true;
        continue;
      }
      if (
        needsProjectPython &&
        (input.separatePython || grant.separatePython) &&
        (!grant.separatePython || !grant.projectRuntime)
      ) {
        isolated = true;
        continue;
      }
      codes.set(id, grant.code);
      granted.push(machine);
    }
  }
  // poolHosts dates each report, and fitCompute refuses a stale or incomplete one.
  const offered = poolHosts(granted, now);
  const healthy = (host: ComputeHost) => {
    const cost = measured(costs, host.id);
    return !cost || (cost.successRate >= MIN_SUCCESS_RATE && cost.overheadMs <= MAX_OVERHEAD_MS);
  };
  // Measured times first, then a link with a known low overhead, then load and a stable order.
  const rank = (tier: ComputeHost[]) => {
    const faster = fasterWorker(tier, input.durations, provider, { intent, use: 'gpu' });
    if (faster) return { peer: faster.id, timed: true };
    const known = tier.flatMap((host) => {
      const cost = measured(costs, host.id);
      return cost ? [{ host, overheadMs: Math.max(0, cost.overheadMs) }] : [];
    });
    if (known.length) {
      const best = Math.min(...known.map((k) => k.overheadMs));
      tier = known.filter((k) => k.overheadMs <= best + OVERHEAD_TIE_MS).map((k) => k.host);
    }
    return { peer: fitCompute(intent, tier, true).hostId ?? tier[0].id, timed: false };
  };
  if (here.use === 'cpu') {
    // The worker is bound to run the task on its GPU, so it needs current
    // runtime proof on a card that fits. A CPU-only worker never qualifies.
    // Older workers cannot bind the route to their GPU, so they sit out.
    const tier = offered.filter(
      (host, index) =>
        !!granted[index]?.activity?.taskGrant?.measuredRouting &&
        healthy(host) &&
        assessCompute(intent, host, { automaticPeer: true, requireProof: true }).use === 'gpu',
    );
    if (!tier.length) return { peer: null, reason: REASON.cpuHere };
    const { peer } = rank(tier);
    return { peer, code: codes.get(peer), faster: 'gpu', reason: REASON.toGpu };
  }
  if (here.use === 'gpu' && localSample) {
    // Moving useful local work requires stronger evidence than a capacity
    // fallback. Compare end-to-end times from the same project and workload
    // using the actual compute mode on each host. The observed remote totals
    // already include setup, so the current connection estimate is a floor.
    const elapsed = input.connectingMs ?? 0;
    const wins = offered.flatMap((host, index) => {
      if (
        !granted[index]?.activity?.taskGrant?.measuredRouting ||
        !Number.isFinite(elapsed) ||
        elapsed < 0 ||
        elapsed > MAX_OVERHEAD_MS
      )
        return [];
      const link = measured(costs, host.id);
      if (!link || link.successRate < MIN_SUCCESS_RATE || link.overheadMs > MAX_OVERHEAD_MS) return [];
      const { use } = assessCompute(intent, host, { automaticPeer: true });
      if (use !== 'gpu') return [];
      if (assessCompute(intent, host, { automaticPeer: true, requireProof: true }).use !== 'gpu') return [];
      const sample = taskDuration(input.durations, host.id, provider, { intent, use });
      if (!sample || sample.samples < MIN_SAMPLES) return [];
      // The prior end-to-end times include a setup cost. Account for any
      // overrun on this attempt without charging normal setup twice.
      const ceiling = Math.max(link.overheadMs, sample.highMs) + Math.max(0, elapsed - link.overheadMs);
      if (ceiling + Math.max(1000, Math.ceil(ceiling * 0.2)) >= localSample.lowMs) return [];
      return [{ host, use, ceiling }];
    });
    if (!wins.length)
      return {
        peer: null,
        reason:
          'Keeping this task here. Recent results do not show a clear time saving after setup and delivery.',
      };
    // Among proven improvements, near-equal finish times defer to hardware
    // pressure and the stable device ordering.
    const best = Math.min(...wins.map((w) => w.ceiling));
    const tier = wins.filter((w) => w.ceiling <= best + OVERHEAD_TIE_MS);
    const pick = fitCompute(
      intent,
      tier.map((w) => w.host),
      true,
    ).hostId;
    const winner = tier.find((w) => w.host.id === pick) ?? tier[0];
    return {
      peer: winner.host.id,
      code: codes.get(winner.host.id),
      faster: winner.use,
      reason:
        'This worker consistently finished similar tasks sooner, including setup and delivery. Both computers have at least three recent results.',
    };
  }
  const usable = (hosts: ComputeHost[]) => {
    const fit = fitCompute(intent, hosts, true);
    return { fit, ids: new Set(fit.candidates.filter((c) => c.use === fit.use).map((c) => c.id)) };
  };
  if (!usable(offered).fit.hostId) {
    if (restricted && !granted.length && !isolated)
      return { peer: null, reason: 'Project routing rules exclude this task on the available workers.' };
    if (isolated || (needsProjectPython && input.separatePython))
      return { peer: null, reason: environmentReason };
    if (intent.backend !== 'any' && fitCompute(intent, offered).use === 'gpu')
      return {
        peer: null,
        reason: 'On the worker, go to Settings → Machines → Check GPU runtimes before sending automatically.',
      };
    return { peer: null, reason: REASON.none };
  }

  const hosts = offered.filter(healthy);
  // fitCompute picks the hardware class: a GPU that fits beats any CPU-only machine.
  const { fit, ids } = usable(hosts);
  if (!fit.hostId) return { peer: null, reason: REASON.slow };
  if (fit.use !== 'gpu') return { peer: null, reason: REASON.noGpu };
  const { peer, timed } = rank(hosts.filter((host) => ids.has(host.id)));
  return {
    peer,
    code: codes.get(peer),
    reason: timed
      ? 'This computer lacks capacity. This GPU worker finished similar tasks sooner, including setup and delivery.'
      : REASON.gpu,
  };
}

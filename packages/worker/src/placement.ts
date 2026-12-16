// Placement scoring for render jobs (M5). Pure: every input is supplied by the caller,
// so decisions are reproducible and testable with synthetic hosts.
//
//   predicted finish delay = queue wait + wake and setup + missing input transfer
//                          + measured processing time + output return + verification
//
// Hosts are eliminated first (trust, compatibility, capacity, policy), then ranked.
// A remote host must beat local by more than the combined uncertainty to win.

export interface RenderJob {
  id: string;
  /** Capabilities the renderer needs, e.g. 'ffmpeg>=7', 'codec:hevc', 'font:Inter'. */
  requires: string[];
  /** Needs GPU acceleration that was verified by a test encode, not just a device. */
  needsGpu: boolean;
  inputBytes: number;
  outputBytes: number;
  /** Working disk needed on the host that renders. */
  scratchBytes: number;
  verifyMs: number;
  /** User pin: only this host may run the job. */
  pinnedHostId?: string;
  /** Host already running this job. Its `processing` must be the time remaining. */
  currentHostId?: string;
  /** Checkpoint, restart and revalidation cost of leaving the current host. */
  switchCostMs?: number;
}

export interface ProcessingEstimate {
  ms: number;
  /** Comparable past runs or benchmark samples behind `ms`. */
  samples: number;
  /** Observed spread (for example one standard deviation) of those runs. */
  spreadMs: number;
}

export interface RenderCandidate {
  id: string;
  local: boolean;
  trusted: boolean;
  /** This host is allowed to receive the job's assets. */
  assetsPermitted: boolean;
  reachable: boolean;
  asleep: boolean;
  wakeSupported: boolean;
  capabilities: string[];
  gpuPresent: boolean;
  gpuVerified: boolean;
  /** Age of the capability and load report. */
  reportAgeMs: number;
  diskAvailable: number;
  /** Result of the host's own admission check, null when it would admit the job. */
  admissionBlock: string | null;
  queueWaitMs: number;
  /** Wake and setup time. */
  setupMs: number;
  /** Input bytes already on the host (deduplicated by hash). */
  presentInputBytes: number;
  /** Bytes per second towards and back from the host. Null when unknown. */
  uploadBytesPerSec: number | null;
  downloadBytesPerSec: number | null;
  /** Link speeds come from a recent measurement rather than a guess. */
  linkMeasured: boolean;
  /** Null when there is no history or benchmark for this job on this host. */
  processing: ProcessingEstimate | null;
  onBattery: boolean;
  batteryPercent: number | null;
  interactive: boolean;
  gaming: boolean;
  quietHours: boolean;
}

export interface PlacementPolicy {
  name: string;
  allowRemote: boolean;
  allowWake: boolean;
  /** Use remote hosts someone is actively working on. */
  allowInteractiveRemote: boolean;
  /** Also keep the local machine free when it is in interactive use or gaming. */
  protectLocalUse: boolean;
  allowBattery: boolean;
  minBatteryPercent: number;
  maxReportAgeMs: number;
  /** Multiplies uncertainty in comparisons. Higher means harder to leave local. */
  uncertaintyWeight: number;
  /** Extra gain a remote host must show over local. */
  localMarginMs: number;
}

export type ProfileName = 'balanced' | 'fastest' | 'quiet' | 'local-only';

export const PROFILES: Record<ProfileName, PlacementPolicy> = {
  balanced: {
    name: 'balanced',
    allowRemote: true,
    allowWake: false,
    allowInteractiveRemote: false,
    protectLocalUse: false,
    allowBattery: true,
    minBatteryPercent: 50,
    maxReportAgeMs: 60_000,
    uncertaintyWeight: 1,
    localMarginMs: 5_000,
  },
  fastest: {
    name: 'fastest',
    allowRemote: true,
    allowWake: true,
    allowInteractiveRemote: true,
    protectLocalUse: false,
    allowBattery: true,
    minBatteryPercent: 20,
    maxReportAgeMs: 60_000,
    uncertaintyWeight: 0.5,
    localMarginMs: 0,
  },
  quiet: {
    name: 'quiet',
    allowRemote: true,
    allowWake: false,
    allowInteractiveRemote: false,
    protectLocalUse: true,
    allowBattery: false,
    minBatteryPercent: 100,
    maxReportAgeMs: 60_000,
    uncertaintyWeight: 1.5,
    localMarginMs: 10_000,
  },
  'local-only': {
    name: 'local-only',
    allowRemote: false,
    allowWake: false,
    allowInteractiveRemote: false,
    protectLocalUse: false,
    allowBattery: true,
    minBatteryPercent: 0,
    maxReportAgeMs: 60_000,
    uncertaintyWeight: 1,
    localMarginMs: 0,
  },
};

export interface PlacementEstimate {
  hostId: string;
  local: boolean;
  queueWaitMs: number;
  setupMs: number;
  inputTransferMs: number;
  processingMs: number;
  outputReturnMs: number;
  verifyMs: number;
  predictedMs: number;
  /** Plus or minus, in the same units. Not a guarantee. */
  uncertaintyMs: number;
  /** What the processing time rests on. */
  basis: string;
  bytesToSend: number;
  bytesToReturn: number;
}

export interface PlacementResult {
  jobId: string;
  profile: string;
  chosen: string | null;
  decision: 'fastest' | 'prefer-local' | 'keep-current' | 'only-eligible' | 'none';
  estimates: PlacementEstimate[];
  rejected: { hostId: string; reasons: string[] }[];
  /** What would move if the choice stands. Nothing has moved yet. */
  moves: { hostId: string; inputBytes: number; outputBytes: number } | null;
  /** Plain-language account of the decision, safe to show to the user. */
  explanation: string[];
  /** What the user can do when no host qualifies. Empty otherwise. */
  recovery: string[];
}

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1024 ** 2).toFixed(0)} MiB`;
}

function eliminate(job: RenderJob, host: RenderCandidate, policy: PlacementPolicy): string[] {
  const reasons: string[] = [];
  if (job.pinnedHostId !== undefined && job.pinnedHostId !== host.id) {
    return [`job is pinned to ${job.pinnedHostId}`];
  }
  // An explicit pin is the user's override of profile preferences. Safety checks still apply.
  const pinned = job.pinnedHostId === host.id;
  if (!host.local && !policy.allowRemote && !pinned)
    return [`profile "${policy.name}" keeps work on this machine`];
  if (!host.trusted) reasons.push('not in the trusted pool');
  if (!host.local && !host.assetsPermitted) reasons.push("not permitted to receive this job's assets");
  if (!host.reachable && !host.asleep) reasons.push('unreachable');
  if (host.asleep) {
    if (!host.wakeSupported) reasons.push('asleep and wake is not supported');
    else if (!policy.allowWake && !pinned)
      reasons.push(`asleep, and profile "${policy.name}" does not wake machines`);
  }
  if (host.reportAgeMs > policy.maxReportAgeMs && !host.asleep) {
    reasons.push(`capability report is ${duration(host.reportAgeMs)} old: needs a fresh probe`);
  }
  const missing = job.requires.filter((need) => !host.capabilities.includes(need));
  if (missing.length > 0) reasons.push(`missing ${missing.join(', ')}`);
  if (job.needsGpu && !host.gpuVerified) {
    reasons.push(host.gpuPresent ? 'GPU present but acceleration is unverified for this renderer' : 'no GPU');
  }
  if (host.diskAvailable < job.scratchBytes) {
    reasons.push(
      `needs ${megabytes(job.scratchBytes)} of working disk, has ${megabytes(host.diskAvailable)}`,
    );
  }
  if (host.admissionBlock !== null) reasons.push(`host is not admitting work: ${host.admissionBlock}`);
  if (host.onBattery && !pinned) {
    if (!policy.allowBattery) reasons.push(`on battery, and profile "${policy.name}" uses mains power only`);
    else if (host.batteryPercent === null) reasons.push('on battery with unknown charge');
    else if (host.batteryPercent < policy.minBatteryPercent) {
      reasons.push(`battery at ${host.batteryPercent}%, below the ${policy.minBatteryPercent}% threshold`);
    }
  }
  const protectedHost = !pinned && (!host.local || policy.protectLocalUse);
  if (host.gaming && protectedHost) reasons.push('in use for gaming');
  if (host.interactive && !pinned && (host.local ? policy.protectLocalUse : !policy.allowInteractiveRemote)) {
    reasons.push('in interactive use');
  }
  if (host.quietHours && protectedHost) reasons.push('in quiet hours');
  if (host.processing === null) {
    reasons.push('no measured or benchmarked render time for this job: benchmark a sample first');
  }
  const bytesToSend = host.local ? 0 : Math.max(0, job.inputBytes - host.presentInputBytes);
  if (bytesToSend > 0 && !(host.uploadBytesPerSec !== null && host.uploadBytesPerSec > 0)) {
    reasons.push('upload speed to this host is unknown, so transfer time cannot be estimated');
  }
  if (
    !host.local &&
    job.outputBytes > 0 &&
    !(host.downloadBytesPerSec !== null && host.downloadBytesPerSec > 0)
  ) {
    reasons.push('download speed from this host is unknown, so output return cannot be estimated');
  }
  return reasons;
}

function estimate(job: RenderJob, host: RenderCandidate, processing: ProcessingEstimate): PlacementEstimate {
  const bytesToSend = host.local ? 0 : Math.max(0, job.inputBytes - host.presentInputBytes);
  const bytesToReturn = host.local ? 0 : job.outputBytes;
  const inputTransferMs = bytesToSend > 0 ? (bytesToSend / (host.uploadBytesPerSec ?? 1)) * 1000 : 0;
  const outputReturnMs = bytesToReturn > 0 ? (bytesToReturn / (host.downloadBytesPerSec ?? 1)) * 1000 : 0;
  const transferMs = inputTransferMs + outputReturnMs;

  // Thin history is widened to at least half the estimate; unmeasured links to half the transfer.
  const weak = processing.samples < 3;
  const processingUncertainty = weak
    ? Math.max(processing.spreadMs, processing.ms * 0.5)
    : processing.spreadMs;
  const transferUncertainty = transferMs * (host.linkMeasured ? 0.15 : 0.5);
  const queueUncertainty = host.queueWaitMs * 0.25;

  const basis =
    `${processing.samples} measured run${processing.samples === 1 ? '' : 's'}` +
    (weak ? ' (weak history, uncertainty widened)' : '') +
    (transferMs > 0 && !host.linkMeasured ? '; link speed is assumed, not measured' : '');

  return {
    hostId: host.id,
    local: host.local,
    queueWaitMs: host.queueWaitMs,
    setupMs: host.setupMs,
    inputTransferMs,
    processingMs: processing.ms,
    outputReturnMs,
    verifyMs: job.verifyMs,
    predictedMs:
      host.queueWaitMs + host.setupMs + inputTransferMs + processing.ms + outputReturnMs + job.verifyMs,
    uncertaintyMs: processingUncertainty + transferUncertainty + queueUncertainty,
    basis,
    bytesToSend,
    bytesToReturn,
  };
}

function describe(e: PlacementEstimate): string {
  const parts = [`render ${duration(e.processingMs)}`];
  if (e.queueWaitMs > 0) parts.push(`queue ${duration(e.queueWaitMs)}`);
  if (e.setupMs > 0) parts.push(`wake/setup ${duration(e.setupMs)}`);
  if (e.inputTransferMs > 0) parts.push(`send ${megabytes(e.bytesToSend)} in ${duration(e.inputTransferMs)}`);
  if (e.outputReturnMs > 0)
    parts.push(`return ${megabytes(e.bytesToReturn)} in ${duration(e.outputReturnMs)}`);
  if (e.verifyMs > 0) parts.push(`verify ${duration(e.verifyMs)}`);
  return `${e.hostId}${e.local ? ' (this machine)' : ''}: about ${duration(e.predictedMs)} ± ${duration(e.uncertaintyMs)} (${parts.join(', ')}; based on ${e.basis})`;
}

function recoveryFor(
  job: RenderJob,
  hosts: RenderCandidate[],
  rejected: PlacementResult['rejected'],
): string[] {
  const steps: string[] = [];
  const all = rejected.flatMap((r) => r.reasons).join('\n');
  if (job.needsGpu && !hosts.some((h) => h.gpuVerified)) {
    const unverified = hosts.filter((h) => h.gpuPresent).map((h) => h.id);
    steps.push(
      unverified.length > 0
        ? `No host has verified GPU acceleration. Run a test encode on ${unverified.join(', ')} to verify it.`
        : 'No GPU worker is available. Bring one online and re-probe it.',
    );
    steps.push(
      'Or resubmit without the GPU requirement to allow a slower CPU render, if the output settings permit.',
    );
  }
  if (all.includes('fresh probe')) steps.push('Re-probe hosts with stale capability reports.');
  if (all.includes('benchmark a sample'))
    steps.push('Benchmark a short sample of this job so there is a measured render time.');
  if (all.includes('speed')) steps.push('Measure the link to the remote hosts.');
  if (all.includes('not admitting work'))
    steps.push('Wait for host pressure to clear; the job can stay queued.');
  if (
    all.includes('battery') ||
    all.includes('interactive') ||
    all.includes('gaming') ||
    all.includes('quiet hours') ||
    all.includes('asleep') ||
    all.includes('profile "')
  ) {
    steps.push(
      'Choose a less restrictive profile, or pin the job to a host to override. Trust, asset permission, compatibility, disk and admission checks still apply to a pinned host.',
    );
  }
  if (all.includes('working disk'))
    steps.push('Free disk space through the cleanup preview. Nothing is deleted automatically.');
  if (job.pinnedHostId !== undefined)
    steps.push(`Remove the pin to ${job.pinnedHostId} to consider other hosts.`);
  steps.push('Nothing was started and no data was moved.');
  return steps;
}

/**
 * Choose where a render job should run. Reserves nothing and moves nothing: the caller
 * must reserve the chosen host before transferring data and call again if admission fails.
 */
export function placeRender(
  job: RenderJob,
  hosts: RenderCandidate[],
  profile: ProfileName | PlacementPolicy = 'balanced',
): PlacementResult {
  const policy = typeof profile === 'string' ? PROFILES[profile] : profile;
  const estimates: PlacementEstimate[] = [];
  const rejected: PlacementResult['rejected'] = [];

  for (const host of hosts) {
    const reasons = eliminate(job, host, policy);
    if (reasons.length > 0 || host.processing === null) rejected.push({ hostId: host.id, reasons });
    else estimates.push(estimate(job, host, host.processing));
  }
  estimates.sort((a, b) => a.predictedMs - b.predictedMs || Number(b.local) - Number(a.local));

  const explanation: string[] = [];
  const rejectionLines = rejected.map((r) => `Ruled out ${r.hostId}: ${r.reasons.join('; ')}.`);
  const fastest = estimates[0];

  if (fastest === undefined) {
    explanation.push(`No host can run ${job.id} under profile "${policy.name}".`, ...rejectionLines);
    return {
      jobId: job.id,
      profile: policy.name,
      chosen: null,
      decision: 'none',
      estimates,
      rejected,
      moves: null,
      explanation,
      recovery: recoveryFor(job, hosts, rejected),
    };
  }

  let chosen = fastest;
  let decision: PlacementResult['decision'] = estimates.length === 1 ? 'only-eligible' : 'fastest';
  let why =
    estimates.length === 1
      ? `${fastest.hostId} is the only host that qualifies.`
      : `${fastest.hostId} has the shortest predicted time to a verified result.`;

  const local = estimates.find((e) => e.local);
  if (local && !chosen.local) {
    const gain = local.predictedMs - chosen.predictedMs;
    const bar =
      policy.uncertaintyWeight * (local.uncertaintyMs + chosen.uncertaintyMs) + policy.localMarginMs;
    if (gain <= bar) {
      why = `${chosen.hostId} is predicted ${duration(gain)} faster, but that is within the ${duration(bar)} of uncertainty and margin, so the job stays on this machine and no data moves.`;
      chosen = local;
      decision = 'prefer-local';
    } else {
      why = `${chosen.hostId} is predicted ${duration(gain)} faster than this machine, more than the ${duration(bar)} of uncertainty and margin, including transfer both ways.`;
    }
  }

  const current =
    job.currentHostId === undefined ? undefined : estimates.find((e) => e.hostId === job.currentHostId);
  if (current && current.hostId !== chosen.hostId) {
    const gain = current.predictedMs - chosen.predictedMs;
    const bar =
      policy.uncertaintyWeight * (current.uncertaintyMs + chosen.uncertaintyMs) + (job.switchCostMs ?? 0);
    if (gain <= bar) {
      why = `The job is already running on ${current.hostId}. Moving to ${chosen.hostId} would save about ${duration(Math.max(0, gain))}, not more than the ${duration(bar)} of uncertainty and restart cost, so it stays.`;
      chosen = current;
      decision = 'keep-current';
    }
  }

  explanation.push(`Chose ${chosen.hostId} for ${job.id} under profile "${policy.name}". ${why}`);
  explanation.push(...estimates.map(describe));
  explanation.push(...rejectionLines);
  explanation.push(
    chosen.local
      ? 'Nothing leaves this machine.'
      : `Would send ${megabytes(chosen.bytesToSend)} of inputs to ${chosen.hostId} and return ${megabytes(chosen.bytesToReturn)} of output. Reserve the host before any transfer.`,
  );
  explanation.push(
    'Times are estimates from past runs, not guarantees. Pin the job to a host to override this choice.',
  );

  return {
    jobId: job.id,
    profile: policy.name,
    chosen: chosen.hostId,
    decision,
    estimates,
    rejected,
    moves: chosen.local
      ? null
      : { hostId: chosen.hostId, inputBytes: chosen.bytesToSend, outputBytes: chosen.bytesToReturn },
    explanation,
    recovery: [],
  };
}

/** A healthy made-up candidate for tests and simulations. Override the fields under test. */
export function syntheticCandidate(overrides: Partial<RenderCandidate> & { id: string }): RenderCandidate {
  return {
    local: false,
    trusted: true,
    assetsPermitted: true,
    reachable: true,
    asleep: false,
    wakeSupported: false,
    capabilities: [],
    gpuPresent: false,
    gpuVerified: false,
    reportAgeMs: 1_000,
    diskAvailable: 100 * 1024 ** 3,
    admissionBlock: null,
    queueWaitMs: 0,
    setupMs: 0,
    presentInputBytes: 0,
    uploadBytesPerSec: 50 * 1024 ** 2,
    downloadBytesPerSec: 50 * 1024 ** 2,
    linkMeasured: true,
    processing: { ms: 60_000, samples: 5, spreadMs: 5_000 },
    onBattery: false,
    batteryPercent: null,
    interactive: false,
    gaming: false,
    quietHours: false,
    ...overrides,
  };
}

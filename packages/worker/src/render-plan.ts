// What-if render planning. Pure: it turns host reports and the user's guesses into a preview
// job for placeRender and returns the decision. It starts, reserves and transfers nothing.
//
// Encode times come from three measured encodes per codec of a generated 3 s 720p30 H.264
// clip on each host. Transfer rates are the user's guesses, so they are never treated as measured.

import { admission } from './admission.ts';
import type { HostSample } from './host.ts';
import {
  placeRender,
  PROFILES,
  type PlacementResult,
  type ProcessingEstimate,
  type RenderCandidate,
} from './placement.ts';

export type RenderHost = {
  id: string;
  local: boolean;
  trusted: boolean;
  ageMs: number;
  blocked?: string | null;
  cpuPercent: number;
  memoryAvailable: number;
  memoryTotal: number;
  diskAvailable: number;
  diskTotal: number;
  agents: number;
  samples: { codec: string; ms: number[]; bytes: number }[];
  measuredAt: number | null;
};

export type RenderPlanInput = {
  seconds: number;
  inputMB: number;
  outputMB: number;
  uploadMbps: number;
  downloadMbps: number;
  needsGpu: boolean;
  profile: 'balanced' | 'fastest' | 'local-only';
  pinnedHostId?: string;
};

const CPU_CODEC = 'libx264';
const GPU_CODECS = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'];
const SAMPLE_CLIP_SECONDS = 3;
const SAMPLE_RUNS = 3;
const MAX_REPORT_AGE_MS = 30_000;
const MAX_EVIDENCE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Peers stamp their own benchmarks, so a slightly fast clock is not treated as bad evidence. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_SAMPLE_MS = 120_000;
const MAX_SECONDS = 24 * 60 * 60;
const MAX_MB = 1_000_000;
const MAX_MBPS = 100_000;
const NO_TIMING = 'no measured or benchmarked render time for this job: benchmark a sample first';

function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function inputProblems(input: RenderPlanInput): string[] {
  const problems: string[] = [];
  const check = (name: string, value: number, max: number, unit: string, zero: boolean) => {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > max ||
      (!zero && value === 0)
    )
      problems.push(`${name} must be a number ${zero ? 'from 0' : 'above 0'} up to ${max} ${unit}`);
  };
  check('seconds', input.seconds, MAX_SECONDS, 'seconds', false);
  check('inputMB', input.inputMB, MAX_MB, 'MB', true);
  check('outputMB', input.outputMB, MAX_MB, 'MB', true);
  check('uploadMbps', input.uploadMbps, MAX_MBPS, 'Mbps (0 means unknown)', true);
  check('downloadMbps', input.downloadMbps, MAX_MBPS, 'Mbps (0 means unknown)', true);
  if (!Object.hasOwn(PROFILES, input.profile) || input.profile === ('quiet' as string))
    problems.push('profile must be balanced, fastest or local-only');
  return problems;
}

type Timing = { codec: string; processing: ProcessingEstimate };

/** Usable timings on a host for a clip of `seconds`, or the reason there are none. */
function timings(host: RenderHost, seconds: number, now: number): Timing[] | string {
  const at = host.measuredAt;
  if (typeof at !== 'number' || !Number.isFinite(at))
    return 'encode timings have no measurement date, so they cannot be trusted: run the encode benchmark';
  if (at > now + CLOCK_SKEW_MS) return 'encode timings are dated in the future: run the encode benchmark';
  if (now - at > MAX_EVIDENCE_AGE_MS) {
    return `encode timings are ${Math.floor((now - at) / 86_400_000)} days old (limit 7 days): rerun the encode benchmark`;
  }
  const scale = seconds / SAMPLE_CLIP_SECONDS;
  const found = new Map<string, Timing>();
  for (const sample of Array.isArray(host.samples) ? host.samples : []) {
    if (sample === null || typeof sample !== 'object') continue;
    if (sample.codec !== CPU_CODEC && !GPU_CODECS.includes(sample.codec)) continue;
    // An encode that wrote nothing proves nothing, and anything but three runs has no median.
    if (!Number.isFinite(sample.bytes) || sample.bytes <= 0 || sample.bytes > 64 * 1024 * 1024) continue;
    if (!Array.isArray(sample.ms) || sample.ms.length !== SAMPLE_RUNS) continue;
    if (!sample.ms.every((ms) => Number.isFinite(ms) && ms > 0 && ms <= MAX_SAMPLE_MS)) continue;
    const [low, median, high] = [...sample.ms].sort((a, b) => a - b) as [number, number, number];
    const timing: Timing = {
      codec: sample.codec,
      processing: {
        ms: Math.ceil(median * scale),
        samples: SAMPLE_RUNS,
        spreadMs: Math.ceil((high - low) * scale),
      },
    };
    // A codec reported twice keeps its slower set.
    const seen = found.get(sample.codec);
    if (!seen || worst(timing) > worst(seen)) found.set(sample.codec, timing);
  }
  if (found.size === 0) {
    return `no complete set of ${SAMPLE_RUNS} encode timings for a known H.264 encoder: run the encode benchmark`;
  }
  // On a tie the CPU encoder wins: it needs no driver.
  const gpu = (t: Timing) => Number(t.codec !== CPU_CODEC);
  return [...found.values()].sort((a, b) => worst(a) - worst(b) || gpu(a) - gpu(b));
}

function worst(timing: Timing): number {
  return timing.processing.ms + timing.processing.spreadMs;
}

function admissionBlock(host: RenderHost, reserveDiskBytes: number, now: number): string | null {
  if (!Number.isFinite(host.ageMs) || host.ageMs < 0) return 'report age is unknown: take a fresh sample';
  if (!Number.isInteger(host.agents) || host.agents < 0) return 'active agent count is unknown';
  if (host.agents > 0) {
    return `${host.agents} active agent${host.agents === 1 ? '' : 's'} on this host, and a render would compete with ${host.agents === 1 ? 'it' : 'them'}`;
  }
  // A stale report is ruled out by placement itself, with its own reason.
  if (host.ageMs > MAX_REPORT_AGE_MS) return null;
  // Only the fields the host actually reported. Pressure stall figures are not part of a RenderHost.
  const sample = {
    sampledAt: now - host.ageMs,
    cpuPercent: host.cpuPercent,
    memoryAvailable: host.memoryAvailable,
    memoryTotal: host.memoryTotal,
    diskAvailable: host.diskAvailable,
    diskTotal: host.diskTotal,
    memoryPressure10: null,
    ioPressure10: null,
  } as HostSample;
  return admission(sample, 0, 1, { maxSampleAgeMs: MAX_REPORT_AGE_MS, reserveDiskBytes }, now);
}

/**
 * Preview where a render of `input.seconds` would run. A what-if: nothing is executed,
 * reserved or transferred, and the answer carries no speed guarantee.
 * `codecs` maps each host that got an estimate to the encoder that estimate assumes.
 */
export function planRender(
  input: RenderPlanInput,
  hosts: RenderHost[],
  now: number,
): PlacementResult & { codecs: Record<string, string> } {
  const problems = inputProblems(input);
  if (!Number.isFinite(now)) problems.push('the current time is unknown');
  if (problems.length > 0) {
    return {
      jobId: 'preview',
      profile: String(input.profile),
      chosen: null,
      decision: 'none',
      estimates: [],
      rejected: [],
      moves: null,
      explanation: [
        'No plan was made because the request is out of bounds.',
        ...problems.map((p) => `${p}.`),
      ],
      recovery: ['Correct the values and preview again.', 'Nothing was started and no data was moved.'],
      codecs: {},
    };
  }

  const inputBytes = Math.ceil(input.inputMB * 1e6);
  const outputBytes = Math.ceil(input.outputMB * 1e6);
  // Megabits per second to bytes per second, rounded down. Zero means the user gave no guess.
  const rate = (mbps: number) => (mbps > 0 ? Math.max(1, Math.floor((mbps * 1e6) / 8)) : null);
  const upload = rate(input.uploadMbps);
  const download = rate(input.downloadMbps);

  const codecs: Record<string, string> = {};
  const compared = new Map<string, Timing[]>();
  const timingReasons = new Map<string, string>();
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const candidates: RenderCandidate[] = [];

  for (const host of hosts) {
    if (seen.has(host.id)) {
      duplicates.push(host.id);
      continue;
    }
    seen.add(host.id);
    const local = host.local === true;
    const evidence = timings(host, input.seconds, now);
    const usable = typeof evidence === 'string' ? [] : evidence;
    const gpu = usable.filter((t) => t.codec !== CPU_CODEC);
    const pick = (input.needsGpu ? gpu : usable)[0];
    if (pick) {
      codecs[host.id] = pick.codec;
      compared.set(host.id, usable);
    } else {
      timingReasons.set(
        host.id,
        typeof evidence === 'string'
          ? evidence
          : 'only CPU encode timings are measured here, and this render needs a verified hardware encoder',
      );
    }
    const fresh = Number.isFinite(host.ageMs) && host.ageMs >= 0;
    candidates.push({
      id: host.id,
      local,
      trusted: host.trusted === true,
      // The what-if assumes the user allows this job's files to go to any trusted peer.
      assetsPermitted: host.trusted === true,
      reachable: true,
      asleep: false,
      wakeSupported: false,
      capabilities: [],
      gpuPresent: Array.isArray(host.samples) && host.samples.some((s) => GPU_CODECS.includes(s?.codec)),
      gpuVerified: gpu.length > 0,
      reportAgeMs: fresh ? host.ageMs : 0,
      diskAvailable: Number.isFinite(host.diskAvailable) ? Math.max(0, host.diskAvailable) : 0,
      // The output lands on the rendering host, and a peer also has to hold the inputs.
      admissionBlock: host.blocked ?? admissionBlock(host, outputBytes + (local ? 0 : inputBytes), now),
      // Hosts with active agents are ruled out, and no queue or setup time is measured: none is invented.
      queueWaitMs: 0,
      setupMs: 0,
      presentInputBytes: 0,
      uploadBytesPerSec: upload,
      downloadBytesPerSec: download,
      linkMeasured: false,
      processing: pick ? pick.processing : null,
      onBattery: false,
      batteryPercent: null,
      interactive: false,
      gaming: false,
      quietHours: false,
    });
  }

  const pinnedHostId =
    typeof input.pinnedHostId === 'string' && input.pinnedHostId !== '' ? input.pinnedHostId : undefined;
  const result = placeRender(
    {
      id: 'preview',
      requires: [],
      needsGpu: input.needsGpu === true,
      inputBytes,
      outputBytes,
      scratchBytes: 0,
      verifyMs: 0,
      ...(pinnedHostId === undefined ? {} : { pinnedHostId }),
    },
    candidates,
    { ...PROFILES[input.profile], maxReportAgeMs: MAX_REPORT_AGE_MS },
  );

  // Say why the timing evidence was refused instead of the generic "no measured time".
  const line = (r: { hostId: string; reasons: string[] }) =>
    `Ruled out ${r.hostId}: ${r.reasons.join('; ')}.`;
  const rewritten = new Map<string, string>();
  const rejected = result.rejected.map((r) => {
    const reason = timingReasons.get(r.hostId);
    if (reason === undefined || !r.reasons.includes(NO_TIMING)) return r;
    const next = { hostId: r.hostId, reasons: r.reasons.map((x) => (x === NO_TIMING ? reason : x)) };
    rewritten.set(line(r), line(next));
    return next;
  });
  for (const id of duplicates)
    rejected.push({ hostId: id, reasons: ['listed more than once: only the first report is used'] });
  const explanation = result.explanation.map((text) => rewritten.get(text) ?? text);
  for (const id of duplicates) explanation.push(`Ignored a repeated report for ${id}.`);

  const estimated = new Set(result.estimates.map((e) => e.hostId));
  for (const [id, list] of compared) {
    if (!estimated.has(id)) continue;
    const rest = list.filter((t) => t.codec !== codecs[id]);
    const show = (t: Timing) =>
      `${t.codec} about ${duration(t.processing.ms)} ± ${duration(t.processing.spreadMs)}`;
    explanation.push(
      `${id} is estimated with ${show(list.find((t) => t.codec === codecs[id]) as Timing)}` +
        (rest.length > 0
          ? `, compared with ${rest.map(show).join(', ')}.`
          : ', the only encoder measured there.'),
    );
  }
  for (const id of Object.keys(codecs)) if (!estimated.has(id)) delete codecs[id];

  explanation.push(
    `What-if only: nothing was started, reserved or sent. Encode times are scaled from ${SAMPLE_RUNS} test encodes of a ${SAMPLE_CLIP_SECONDS}s 720p30 clip on each host, so real footage can take longer or shorter.`,
  );
  if (candidates.some((c) => !c.local)) {
    explanation.push(
      'Transfer times use the upload and download rates you entered. They are guesses, not measurements, and no speed is guaranteed.',
    );
  }

  return { ...result, rejected, explanation, codecs };
}

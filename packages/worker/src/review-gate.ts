import { admission } from './admission.ts';
import type { HostSample } from './host.ts';
import type { LeaseBook, LeaseResult, LeaseState, RejectCode } from './leases.ts';
import type { openTrustStore } from './trust-store.ts';

export interface ReviewGateOptions {
  trust: Pick<ReturnType<typeof openTrustStore>, 'isTrusted'>;
  leases: LeaseBook;
  /** Authoritative coordinator policy. Query the current project grant on every operation. */
  mayReview: (workerId: string, projectId: string) => boolean;
  /** Authenticated telemetry for this worker and the volume containing this project. */
  sample: (workerId: string, projectId: string) => HostSample | undefined;
  clock?: () => number;
}

export type ReviewAction =
  | {
      kind: 'reserve';
      jobId: string;
      requestId: string;
      generation: number;
      memoryBytes: number;
      diskBytes: number;
    }
  | { kind: 'claim'; leaseId: string; claimId: string }
  | { kind: 'heartbeat'; leaseId: string; fence: number }
  | {
      kind: 'complete';
      leaseId: string;
      fence: number;
      outcome: 'succeeded' | 'failed' | 'cancelled';
      result: unknown;
    };

export type ReviewDecision =
  | { ok: false; code: RejectCode | 'access-denied' }
  | {
      ok: true;
      leaseId: string;
      state: LeaseState;
      replayed: boolean;
      cancelRequested: boolean;
      expiresAt: number;
      fence?: number;
    };

// A ledger conflict can include somebody else's lease, result or fence.
// Only a successful claim needs the fence in its reply.
function receipt(result: LeaseResult, claiming = false): ReviewDecision {
  if (!result.ok) return { ok: false, code: result.code };
  const { leaseId, state, cancelRequested, expiresAt, fence } = result.lease;
  return {
    ok: true,
    leaseId,
    state,
    replayed: result.replayed,
    cancelRequested,
    expiresAt,
    ...(claiming && fence !== null ? { fence } : {}),
  };
}

const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 256 && !!value.trim();

/** Pass the authenticated peer separately from the action. Only the coordinator supplies policy. */
export function createReviewGate(options: ReviewGateOptions) {
  const { leases, trust, mayReview, sample, clock = Date.now } = options;
  const denied = { ok: false, code: 'access-denied' } as const;
  const pressure = { ok: false, code: 'host-pressure' } as const;

  function measured(workerId: string, projectId: string, memoryBytes: number, diskBytes: number) {
    const reading = sample(workerId, projectId);
    const now = clock();
    if (
      !reading ||
      !Number.isSafeInteger(reading.sampledAt) ||
      reading.sampledAt > now ||
      [reading.memoryPressure10, reading.ioPressure10].some(
        (value) => value !== null && (!Number.isFinite(value) || value < 0),
      ) ||
      reading.memoryAvailable > reading.memoryTotal ||
      reading.diskAvailable > reading.diskTotal ||
      admission(reading, 0, 1, { reserveMemoryBytes: memoryBytes, reserveDiskBytes: diskBytes }, now)
    )
      return;
    return reading;
  }

  return function review(workerId: string, projectId: string, action: ReviewAction): ReviewDecision {
    if (
      !validId(workerId) ||
      !validId(projectId) ||
      !trust.isTrusted(workerId) ||
      mayReview(workerId, projectId) !== true
    )
      return denied;

    // An exact, unambiguous project prefix survives restarts in the job ID.
    // Worker-independent job IDs let the ledger prevent duplicate dispatch.
    const prefix = JSON.stringify(['hive-review-v1', projectId]) + ':';
    if (action.kind === 'reserve') {
      if (
        !validId(action.jobId) ||
        !validId(action.requestId) ||
        !Number.isSafeInteger(action.memoryBytes) ||
        action.memoryBytes < 0 ||
        !Number.isSafeInteger(action.diskBytes) ||
        action.diskBytes < 0
      )
        return denied;
      const reading = measured(workerId, projectId, action.memoryBytes, action.diskBytes);
      if (!reading) return pressure;
      // Enumerate fields so action data cannot replace the identity, policy, sample or class.
      return receipt(
        leases.request({
          workerId,
          jobClass: 'review',
          jobId: prefix + action.jobId,
          requestId: prefix + action.requestId,
          generation: action.generation,
          memoryBytes: action.memoryBytes,
          diskBytes: action.diskBytes,
          sample: reading,
        }),
      );
    }

    const lease = leases.get(action.leaseId);
    if (
      !lease ||
      lease.workerId !== workerId ||
      lease.jobClass !== 'review' ||
      !lease.jobId.startsWith(prefix)
    )
      return denied;

    switch (action.kind) {
      case 'claim': {
        // Capacity may have disappeared since the offer. Include all pending
        // reservations, including this one, before allowing a new start.
        if (lease.state === 'reserved') {
          let memory = 0,
            disk = 0;
          for (const pending of leases.list({ workerId, state: 'reserved' })) {
            memory += pending.memoryBytes;
            disk += pending.diskBytes;
          }
          if (!measured(workerId, projectId, memory, disk)) return pressure;
        }
        return receipt(leases.claim(action.leaseId, workerId, action.claimId), true);
      }
      case 'heartbeat':
        return receipt(leases.heartbeat(action.leaseId, action.fence));
      case 'complete':
        return receipt(leases.complete(action.leaseId, action.fence, action.outcome, action.result));
      default:
        return denied;
    }
  };
}

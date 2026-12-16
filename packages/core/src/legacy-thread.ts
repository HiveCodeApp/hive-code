import type { Thread, Work } from '../../contracts/src/index.ts';

// Hive once paired machines through a shared sync folder and sent single tasks
// between them. Chats saved by those builds can still carry its markers. Drop
// them on load, keeping every message. A task that was still out with the other
// machine can never report back, so it ends as stopped.
type LegacyWork = Work & {
  pairedReports?: unknown;
  automaticHandoff?: unknown;
  handoffRoute?: unknown;
  handoffBase?: unknown;
};
type LegacyThread = Thread & {
  handoff?: unknown;
  paired?: unknown;
  pairedRound?: unknown;
  transferId?: unknown;
};

const threadKeys = ['handoff', 'paired', 'pairedRound', 'transferId'] as const;
const workKeys = ['pairedReports', 'automaticHandoff', 'handoffRoute', 'handoffBase'] as const;

function forgetWork(work: LegacyWork | undefined) {
  if (work) for (const key of workKeys) delete work[key];
}

export function legacyThread(row: Thread): Thread {
  const t = row as LegacyThread;
  const away = t.handoff !== undefined;
  for (const key of threadKeys) delete t[key];
  for (const work of [...(t.queue ?? []), t.active, t.preparing, t.lastFailed]) forgetWork(work);
  if (away) {
    delete t.active;
    delete t.approval;
    delete t.secretRequest;
    delete t.canSteer;
    delete t.reason;
    delete t.lastFailed;
    t.queue = [];
    t.status = 'stopped';
  }
  return t;
}

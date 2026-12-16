import type { AccountUsage, Thread } from './index.ts';

const dayMs = 24 * 60 * 60 * 1000;
const timestamp = (value: number) => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;

// An explicit time means wait until then, null means no safe time to suggest,
// and undefined means no applicable exhausted window remains.
function exhaustion(thread: Thread, usage: AccountUsage[], now: number): number | null | undefined {
  const { accountId, provider } = thread;
  const head = thread.queue[0];
  const retry = head?.quotaRetry;
  if (
    provider === 'demo' ||
    !accountId ||
    !retry ||
    retry.accountId !== accountId ||
    retry.provider !== provider ||
    !timestamp(now) ||
    !timestamp(head.at) ||
    head.at > now
  )
    return null;

  let latest: number | undefined;
  for (const account of usage) {
    if (account.accountId !== accountId || account.provider !== provider) continue;
    for (const { label, updatedAt, status, usedPercent, resetsAt } of account.windows) {
      // The usage ledger retains old buckets. Only trust readings since this
      // request, and never infer a subscription reset from a paid allowance.
      if (
        !timestamp(updatedAt) ||
        updatedAt < head.at ||
        updatedAt > now ||
        /(?:^|[ ._-])(?:overage|paid|credits?)(?:$|[ ._-])/i.test(label) ||
        (usedPercent !== 100 && status !== 'rejected')
      )
        continue;
      // A stale time cannot trigger a retry. If it still predicts exhaustion,
      // do not let a more recent, shorter window trigger one early either.
      if (now - updatedAt >= dayMs) {
        if (resetsAt !== undefined && resetsAt > now) return null;
        continue;
      }
      // A second exhausted window with unknown duration can outlast every
      // known reset. Don't recommend a time that depends on guessing it.
      if (resetsAt === undefined || !timestamp(resetsAt) || !resetsAt) return null;
      if (resetsAt > now && (!latest || resetsAt > latest)) latest = resetsAt;
    }
  }
  return latest;
}

// A suggestion for an explicit sleep decision. The caller still checks profile
// connectivity. Reports are per account and may survive a switch or a restart.
export function quotaReset(thread: Thread, usage: AccountUsage[], now: number): number | undefined {
  if (thread.status !== 'blocked') return;
  return exhaustion(thread, usage, now) ?? undefined;
}

// At wake, even a newly exhausted window with no reported reset must block.
export function quotaStillBlocked(thread: Thread, usage: AccountUsage[], now: number): boolean {
  return exhaustion(thread, usage, now) !== undefined;
}

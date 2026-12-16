import type { Snapshot, Thread } from './index.ts';

// Intentionally excludes streaming progress. A queue submission addresses the
// chosen chat and its team, even if the previous turn has just completed.
export function draftTarget(thread: Thread | undefined, permission: Snapshot['permission']) {
  return JSON.stringify([
    permission,
    thread && [
      thread.id,
      thread.provider,
      thread.accountId,
      thread.model,
      thread.effort,
      thread.chatMode,
      thread.peer,
      thread.reviewAccountId,
      thread.delegate,
      thread.isolated,
      thread.separateWorkers,
      thread.personal?.profile?.id,
      thread.personal?.profile?.revision,
      thread.reviewers?.map((r) => [
        r.provider,
        r.accountId,
        r.model,
        r.profile?.id,
        r.profile?.revision,
        r.focus,
        r.after,
      ]),
    ],
  ]);
}

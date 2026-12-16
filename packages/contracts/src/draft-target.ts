import type { Snapshot, Thread } from './index.ts';

// A profile switch can redirect work before the first transcript message exists.
// Bind confirmation to exactly the queued items on screen, without including text,
// file names or attachment bodies. Streaming and host telemetry are irrelevant.
export function accountTarget(thread: Thread) {
  return JSON.stringify([
    thread.id,
    thread.provider,
    thread.accountId,
    thread.model,
    thread.effort,
    thread.status,
    thread.active?.id,
    thread.lastFailed?.id,
    thread.schedule && (thread.schedule.revision ?? true),
    thread.queue.map((item) => item.id),
    // A broadcast can append a clarification to a queued assignment in
    // place. Its queue id stays the same, but the child gains a notice.
    thread.parent && thread.queue.length ? thread.messages.at(-1)?.id : undefined,
  ]);
}

// The workers in an active round can switch accounts independently of
// their lead. Use the same identity for recipient checkboxes and dispatch.
// Turn progress, receipt timestamps and streamed text never change it.
export function recipientTarget(child: Thread) {
  return JSON.stringify([
    child.id,
    child.provider,
    child.accountId,
    child.model,
    child.effort,
    child.personal?.profile?.id,
    child.personal?.profile?.revision,
  ]);
}

// Intentionally excludes streaming progress. A queue submission addresses the
// chosen chat and its team, even if the previous turn has just completed.
export function draftTarget(
  thread: Thread | undefined,
  permission: Snapshot['permission'],
  team?: ReadonlyMap<string, Thread>,
) {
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
      team
        ? [
            'team',
            ...(thread.reviewBatch ?? []).map((id) => {
              const child = team.get(id);
              return child && child.parent === thread.id && !child.retired ? recipientTarget(child) : null;
            }),
          ]
        : thread.reviewers?.map((r) => [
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

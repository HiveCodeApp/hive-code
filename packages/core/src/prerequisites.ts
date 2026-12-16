import type { Reviewer, Thread, Work } from '../../contracts/src/index.ts';
import { prerequisiteSlots, validPrerequisites } from '../../contracts/src/agents.ts';

type Readiness =
  | { state: 'waiting'; reason: string }
  | { state: 'skip'; reason: string }
  | { state: 'ready'; reports: Work['prerequisiteReport'] };

export function waitingFor(slots: number[]) {
  return 'Waiting for ' + (slots.length === 1 ? 'agent ' : 'agents ') + slots.join(', ') + ' to finish.';
}

// Recheck every edge against the current round, including after a restore.
// A failure takes precedence over a still-running sibling, in any order.
export function prerequisites(
  child: Thread,
  index: number,
  lead: Thread,
  reviewers: Reviewer[],
  threads: ReadonlyMap<string, Thread>,
): Readiness {
  const after = reviewers[index]?.after;
  const ids = Array.isArray(child.prerequisite) ? child.prerequisite : [child.prerequisite];
  const unavailable = { state: 'skip', reason: 'the prerequisite was unavailable' } as const;
  if (!validPrerequisites(after, index) || !child.swarmWorker || child.parent !== lead.id) return unavailable;
  const slots = prerequisiteSlots(after);
  if (!slots.length || slots.length !== ids.length || new Set(ids).size !== ids.length) return unavailable;
  const enrolled = (worker: Thread, i: number) =>
    reviewers[i]?.provider === worker.provider && reviewers[i].accountId === worker.accountId;
  let share = enrolled(child, index);
  const waiting: number[] = [];
  const completed: { slot: number; text: string }[] = [];
  for (const [i, slot] of slots.entries()) {
    const id = ids[i];
    const source = id && threads.get(id);
    if (
      !source ||
      lead.reviewBatch?.[slot - 1] !== id ||
      source.parent !== lead.id ||
      !source.swarmWorker ||
      source.retired ||
      source === child
    )
      return unavailable;
    if (!['idle', 'failed', 'stopped'].includes(source.status)) {
      waiting.push(slot);
      continue;
    }
    if (source.status !== 'idle' || !source.reviewResult)
      return { state: 'skip', reason: 'agent ' + slot + ' did not return a completed report' };
    share &&= source.reviewResultAccountId === source.accountId && enrolled(source, slot - 1);
    completed.push({ slot, text: source.reviewResult });
  }
  if (waiting.length) return { state: 'waiting', reason: waitingFor(waiting) };
  // Never expose a partial bundle after an account change. Share a single
  // budget across the whole set, even with the maximum number of workers.
  if (!share) return { state: 'ready', reports: undefined };
  const limit = Math.floor(4000 / completed.length);
  const reports = completed.map(({ slot, text }) => ({
    slot,
    text: text.slice(-limit).replace(/^[\uDC00-\uDFFF]/, ''),
  }));
  return { state: 'ready', reports: reports.length === 1 ? reports[0] : reports };
}

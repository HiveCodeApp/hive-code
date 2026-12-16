import type { Provider, Thread } from '../../../packages/contracts/src/index.ts';

type ReviewThread = Pick<Thread, 'children' | 'reviewers' | 'reviewBatch' | 'lastReviewBatch'>;

// The engine clears reviewBatch after collecting the reports but retains all past children.
export function latestReviews(thread: ReviewThread) {
  return thread.reviewBatch?.length
    ? thread.reviewBatch
    : (thread.lastReviewBatch ?? thread.children.slice(-Math.max(1, thread.reviewers?.length ?? 1)));
}

export function providerCounts(agents: Pick<Thread, 'provider'>[]) {
  const counts = new Map<Provider, number>();
  for (const { provider } of agents) counts.set(provider, (counts.get(provider) ?? 0) + 1);
  return Array.from(counts, ([provider, count]) => ({ provider, count }));
}

export function threadAgents(threads: (ReviewThread & Pick<Thread, 'id' | 'provider'>)[]) {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const groups = new Map<string, { provider: Provider; count: number }[]>();
  for (const thread of threads) {
    if (!thread.children.length) continue;
    const children = latestReviews(thread).flatMap((id) => byId.get(id) ?? []);
    if (children.length) groups.set(thread.id, providerCounts(children));
  }
  return groups;
}

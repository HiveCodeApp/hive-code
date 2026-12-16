import type { Flight } from '../../../../packages/extensions/src/api.ts';
export type { Flight } from '../../../../packages/extensions/src/api.ts';
import type { Snapshot, Thread } from '../../../../packages/contracts/src/index.ts';
import type { ArcadeNotice } from '../../../../packages/extensions/src/popout.ts';
import { busy } from '../threadOrder';

export const pilots = { gold: '#ffcb65', mint: '#52ffda', coral: '#ff927b' };
const modes = { plan: 'Planning', summary: 'Summarizing', review: 'Reviewing', chat: 'Working' } as const;
export function flight(state: Pick<Snapshot, 'threads' | 'host'>, selected?: Thread): Flight {
  const active = state.threads.filter((t) => t.active);
  const focus = selected?.active ? selected : (active[0] ?? selected);
  const pilot = focus?.provider;
  return {
    pilot: pilot === 'codex' ? 'mint' : pilot === 'claude' ? 'coral' : 'gold',
    mode: focus?.active ? (modes[focus.active.kind] ?? 'Working') : 'Free play',
    count: active.length,
    economical: state.host.cpuPercent >= 80 || state.host.memoryAvailable < 1.5 * 1024 ** 3,
  };
}
export function nextQuestion(threads: Thread[], selected?: Thread) {
  const root = selected?.parent ?? selected?.id;
  const score = (t: Thread) => (t.id === selected?.id ? 0 : root && (t.parent ?? t.id) === root ? 1 : 2);
  return threads
    .filter((t) => !t.retired && !t.snoozedUntil && (t.approval || t.goalPaused))
    .sort(
      (a, b) => Number(!!b.approval) - Number(!!a.approval) || score(a) - score(b) || a.updated - b.updated,
    )[0];
}

// The owner remembers only the last activity already seen for each thread.
// A running thread or an unopened finish stays out of this map until opened.
export function arcadeNotices() {
  let seen: Map<string, number | undefined> | undefined;
  let target: { id: string; approval?: string; at?: number; notice: ArcadeNotice } | undefined;
  let revision = 0;
  return {
    observe(threads?: Thread[], selected?: Thread): ArcadeNotice | null {
      if (!threads) {
        seen = undefined;
        target = undefined;
        return null;
      }
      const next = new Map<string, number | undefined>();
      let finished: Thread | undefined;
      for (const row of threads) {
        if (row.active || busy(row)) continue;
        // A short follow-up can finish between snapshots. Ignore metadata edits
        // and explicit sidebar moves, both of which leave an idle thread idle.
        const changed =
          seen && (!seen.has(row.id) || (row.settled === undefined && seen.get(row.id) !== row.activityAt));
        if (
          !changed ||
          row.status !== 'idle' ||
          row.retired ||
          row.snoozedUntil ||
          row.goalPaused ||
          row.queue.length
        ) {
          next.set(row.id, row.activityAt);
          continue;
        }
        if (!finished || (row.activityAt ?? row.updated) > (finished.activityAt ?? finished.updated))
          finished = row;
      }
      seen = next;
      const question = nextQuestion(threads, selected);
      const row = question ?? finished;
      if (!row) {
        target = undefined;
        return null;
      }
      const kind = question ? 'reply' : 'finished';
      const approval = row.approval?.id;
      const at = question ? undefined : row.activityAt;
      if (
        target?.id !== row.id ||
        target.approval !== approval ||
        target.at !== at ||
        target.notice.kind !== kind
      )
        target = { id: row.id, approval, at, notice: { kind, revision: ++revision } };
      return target.notice;
    },
    open(requested: number) {
      if (target?.notice.revision !== requested) return;
      if (target.notice.kind === 'finished') seen?.set(target.id, target.at);
      return target.id;
    },
  };
}

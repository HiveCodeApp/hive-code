import type { Thread } from '../../../packages/contracts/src/index.ts';

import type { ProjectThread, ProjectThreads } from '../../../packages/contracts/src/projects.ts';

export type SidebarThread = Thread | ProjectThread;

export function sidebarRows(
  local: Thread[],
  catalog: ProjectThreads | undefined,
  project: string,
  query: string,
  now: number,
  group: (row: ProjectThread) => string | undefined = (row) => row.project,
) {
  const here = new Set(local.map((t) => t.id));
  // After a move to this computer the catalog can still show the copy until its next refresh.
  const other = (catalog?.threads ?? []).filter((t) => !t.copy || !here.has(t.id));
  // A move to another project here can complete before the open project's next snapshot.
  const moved = new Set(other.map((t) => t.id));
  const rows: SidebarThread[] =
    project && !catalog?.projects.some((p) => p.current && p.id === project)
      ? []
      : local.filter((t) => !moved.has(t.id));
  for (const t of other) {
    if (project && group(t) !== project) continue;
    // Closed databases have no engine ticking to wake these rows.
    rows.push(
      t.snoozedUntil && t.snoozedUntil <= now
        ? { ...t, activityAt: t.snoozedUntil, settled: false, snoozedUntil: undefined }
        : t,
    );
  }
  return rows.filter((t) => t.title.toLowerCase().includes(query.toLowerCase()));
}

export type ThreadGroupName = 'working' | 'settled';
export type ThreadOrder = Partial<Record<ThreadGroupName, string[]>>;
export type ThreadDrop = { group: ThreadGroupName; anchor?: string; after?: boolean };

export const busy = (t: SidebarThread) => ['running', 'queued', 'approval', 'waiting'].includes(t.status);

// Manually restored threads join new requests without reporting a running task.
const active = (t: SidebarThread) => busy(t) || t.settled === false;

function newest(a: SidebarThread, b: SidebarThread) {
  return (
    (b.activityAt ?? b.created) - (a.activityAt ?? a.created) ||
    b.created - a.created ||
    a.id.localeCompare(b.id)
  );
}

// New arrivals precede the arranged rows. Activity never reshuffles a saved order.
function arranged<T extends SidebarThread>(rows: T[], ids?: string[]) {
  if (!ids?.length) return rows;
  const rank = new Map(ids.map((id, index) => [id, index]));
  // Keep closed projects in their natural slots, outside this project's saved order.
  const local = rows
    .filter((t) => !('project' in t))
    .sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1));
  let index = 0;
  return rows.map((t) => ('project' in t ? t : local[index++]));
}

export function threadGroups<T extends SidebarThread>(threads: T[], order: ThreadOrder = {}) {
  const working = threads
    .filter((t) => !t.settled && !t.snoozedUntil)
    .sort((a, b) => Number(active(b)) - Number(active(a)) || newest(a, b));
  return {
    working: [
      ...arranged(
        working.filter((t) => t.pinned),
        order.working,
      ),
      ...arranged(
        working.filter((t) => !t.pinned),
        order.working,
      ),
    ],
    snoozed: threads.filter((t) => t.snoozedUntil).sort((a, b) => a.snoozedUntil! - b.snoozedUntil!),
    settled: arranged(threads.filter((t) => t.settled && !t.snoozedUntil).sort(newest), order.settled),
  };
}

// Resolve against all rows, including those hidden by a search. A heading means first.
export function placeThread(threads: Thread[], order: ThreadOrder, id: string, drop: ThreadDrop) {
  const { group, anchor, after } = drop;
  const source = threads.find((t) => t.id === id);
  if (anchor === id || !source || source.snoozedUntil) return;
  if (group === 'working' && anchor && !!source.pinned !== !!threads.find((t) => t.id === anchor)?.pinned)
    return;
  const rows = threadGroups(threads, order)[group].map((t) => t.id);
  const ids = rows.filter((row) => row !== id);
  const first =
    group === 'working' && !source.pinned ? threads.filter((t) => t.pinned && !t.snoozedUntil).length : 0;
  const index = anchor ? ids.indexOf(anchor) : first;
  if (index < 0) return;
  ids.splice(index + Number(!!after), 0, id);
  if (rows.indexOf(id) === ids.indexOf(id)) return;
  return { ...order, [group]: ids };
}

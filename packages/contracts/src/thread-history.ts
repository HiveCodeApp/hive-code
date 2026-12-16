import type { Snapshot, Thread } from './index.ts';

// Existing clients get a full snapshot. A reader opts in even on its first
// read, so it can start from an acknowledged baseline on the next request.
export const historyHeader = 'x-hive-history';
export const focusHeader = 'x-hive-focus';
const threadId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export function historyHeaders(cursor?: string, focus?: string): Record<string, string> {
  const headers: Record<string, string> = { [historyHeader]: cursor ?? 'start' };
  if (focus === '' || (focus && threadId.test(focus))) headers[focusHeader] = focus || 'new';
  return headers;
}

export type HistoryThread = Omit<Thread, 'session'> & {
  reuseMessages?: { count: number; through: string };
  historyDeferred?: true;
};
type History = { cursor: string; base?: string; focus?: string };
export type HistorySnapshot = Omit<Snapshot, 'threads'> & {
  threads: HistoryThread[];
  history?: History;
};

function parse(cursor: string) {
  const match = /^v1\.([\w-]{1,64}(?:~[a-z\d]{1,7})?)\.(0|[1-9]\d{0,15})$/.exec(cursor);
  if (match && Number.isSafeInteger(Number(match[2]))) return { scope: match[1], revision: Number(match[2]) };
}

// The selected child also shows native workers from its lead. Swarm boards
// consult older rounds for receipts and elapsed times, including when collapsed.
function focusedThreads(threads: readonly Thread[], focus: string) {
  const leads = new Set<string>();
  for (const t of threads) {
    if (t.id !== focus && !t.active && !t.approval && t.status !== 'running' && t.status !== 'approval')
      continue;
    leads.add(t.id);
    if (t.parent) leads.add(t.parent);
  }
  const include = new Set(leads);
  for (const t of threads) {
    if (leads.has(t.id)) for (const id of t.children) include.add(id);
  }
  return include;
}

// A few long-running chats can be bigger than hundreds of new ones.
// Stop after a bounded number of rows even on an unusually large workspace.
function largeProject(threads: readonly Thread[]) {
  if (threads.length > 12) return true;
  let rows = 0,
    characters = 0;
  for (const thread of threads) {
    rows += thread.messages.length;
    if (rows > 512) return true;
    for (const message of thread.messages) {
      characters += message.text.length;
      if (characters > 256 * 1024) return true;
    }
  }
  return false;
}

// A cheap cache hint avoids an extra full read when another family becomes
// active. Even on collision the reader refuses to reuse a deferred history.
function selectionKey(focus: string, include: ReadonlySet<string>) {
  let hash = 2166136261;
  for (const id of [focus, ...include])
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

// One random scope per service instance. A restart or restore can produce
// identical revision numbers for different histories, even in the same folder.
export function historyRequest(
  scope: string,
  revision: number,
  header: string | string[] | undefined,
  selected?: string | string[],
  threads?: readonly Thread[],
): { since?: number; history?: History; include?: ReadonlySet<string> } {
  if (typeof header !== 'string' || !Number.isSafeInteger(revision) || revision < 0) return {};
  let include: ReadonlySet<string> | undefined;
  let focus: string | undefined;
  if (
    threads &&
    largeProject(threads) &&
    typeof selected === 'string' &&
    (selected === 'new' || threadId.test(selected))
  ) {
    focus = selected === 'new' ? '' : selected;
    include = focusedThreads(threads, focus);
    scope += '~' + selectionKey(focus, include);
  }
  const history: History = { cursor: `v1.${scope}.${revision}` };
  if (focus !== undefined) history.focus = focus;
  const base = parse(header);
  if (base && base.scope === scope && base.revision <= revision)
    return { since: base.revision, history: { ...history, base: header }, include };
  return { history, include };
}

// Headers, membership and ordering always come from the latest response.
// Any missing prefix invalidates the entire response. The caller can then
// make one fresh read before displaying or acting on any of these threads.
export function mergeHistory(next: HistorySnapshot, previous?: HistorySnapshot): HistorySnapshot {
  const invalid = () => Error('A fresh Hive snapshot is required.');
  const cursor = next.history && parse(next.history.cursor);
  if (next.history && (!cursor || cursor.revision !== next.revision)) throw invalid();
  let prior: Map<string, HistoryThread> | undefined;
  const base = next.history?.base;
  if (base !== undefined) {
    const from = parse(base);
    if (
      !from ||
      !cursor ||
      from.scope !== cursor.scope ||
      from.revision > cursor.revision ||
      !previous ||
      previous.history?.cursor !== base ||
      previous.history?.focus !== next.history?.focus ||
      previous.revision !== from.revision ||
      previous.project !== next.project
    )
      throw invalid();
    prior = new Map(previous.threads.map((thread) => [thread.id, thread]));
  }
  const focus = next.history?.focus;
  const required = focus !== undefined ? focusedThreads(next.threads, focus) : undefined;
  const threads = next.threads.map((thread) => {
    if (thread.historyDeferred && (!required || required.has(thread.id) || thread.messages.length))
      throw invalid();
    if (thread.reuseMessages === undefined) return thread;
    const { reuseMessages, ...row } = thread;
    const old = prior?.get(row.id);
    const { count, through } = reuseMessages;
    if (
      !old ||
      old.reuseMessages ||
      old.historyDeferred ||
      row.historyDeferred ||
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      count > old.messages.length ||
      old.messages[count - 1].id !== through
    )
      throw invalid();
    if (count === old.messages.length && !row.messages.length) return { ...row, messages: old.messages };
    // Later snapshots append new IDs. A live reply may also change its
    // contents in-place, even if this response carries its final version.
    if (count < old.messages.length) {
      if (!old.active || count + row.messages.length < old.messages.length) throw invalid();
      for (let i = count; i < old.messages.length; i++)
        if (old.messages[i].id !== row.messages[i - count].id) throw invalid();
    }
    return { ...row, messages: old.messages.slice(0, count).concat(row.messages) };
  });
  return { ...next, threads };
}

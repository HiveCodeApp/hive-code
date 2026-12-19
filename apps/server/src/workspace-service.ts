import { statfs } from 'node:fs/promises';
import { openRetention, policy, type Retention } from './retention.ts';
import { measureWorkspaces } from '../../../packages/worker/src/storage-meter.ts';
import {
  storagePageSize,
  type WorkspaceState,
  type ProjectStorage,
} from '../../../packages/contracts/src/workspaces.ts';
import { z } from 'zod';
import type { Engine } from '../../../packages/core/src/engine.ts';
import { integrationService } from './integration-service.ts';
import { analyzeOverlaps, inventory } from './overlaps.ts';
import type { FactsByWorkspace, WorkspaceFacts } from '../../../packages/contracts/src/coordination.ts';
import { openWorkspaces } from '../../../packages/worker/src/workspaces.ts';

const action = z.union([
  z.strictObject({ kind: z.literal('list') }),
  z.strictObject({ kind: z.literal('auto'), value: z.boolean() }),
  z.strictObject({ kind: z.literal('retention'), previous: policy, value: policy }),
  z.strictObject({ kind: z.literal('pin'), id: z.uuid(), value: z.boolean() }),
  z.strictObject({ kind: z.enum(['inspect', 'clean']), id: z.uuid() }),
]);
const storageRequest = z.strictObject({ ids: z.array(z.uuid()).max(storagePageSize) });

async function driveSpace(root: string | undefined, stop: AbortSignal) {
  if (!root) return null;
  try {
    const signal = AbortSignal.any([stop, AbortSignal.timeout(2000)]);
    const stat = await Promise.race([
      statfs(root),
      new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true })),
    ]);
    if (!stat) return null;
    const available = stat.bavail * stat.bsize,
      total = stat.blocks * stat.bsize;
    if (
      Number.isSafeInteger(available) &&
      Number.isSafeInteger(total) &&
      available >= 0 &&
      total > 0 &&
      available <= total
    )
      return { available, total };
  } catch {
    /* No reading. Never substitute another volume. */
  }
  return null;
}

// Serialize ledger changes, including the final pre-removal checks. Jobs themselves
// still run in parallel and retain their scheduler slots while provisioning.
export function workspaceService(
  root: string | undefined,
  project: string,
  engine: Engine,
  now = Date.now,
  changed?: () => void,
) {
  let ledger: ReturnType<typeof openWorkspaces> | undefined;
  const setting = root ? openRetention(root, project) : undefined;
  if (root) {
    try {
      ledger = openWorkspaces(root, project);
    } catch {
      /* Shared and non-Git projects keep working. */
    }
  }
  const book = ledger;
  let pending = Promise.resolve(),
    busy = 0,
    closed = false;
  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    if (closed) return Promise.reject(Error('Closing'));
    busy++;
    const operation = pending.then(run).finally(() => {
      busy--;
    });
    pending = operation.then(
      () => {},
      () => {},
    );
    return operation;
  }
  const previews = new Map<string, { id: string; revision: number; until: number }>();
  function members(id: string) {
    return engine.list.filter((t) => t.id === id || (t.parent === id && !t.separateWorkers));
  }
  function inactiveSince(id: string) {
    return Math.max(0, ...members(id).map((t) => t.updated));
  }
  const integrate = integrationService((id) => {
    const item = book?.list().find((entry) => entry.id === id);
    const path = book?.path(id);
    if (closed || !item || !path || engine.workspaceBlocker(id) || members(id).some((t) => t.retired))
      throw Error('Workspace is unavailable');
    return {
      id,
      path,
      base: item.base,
      updated: inactiveSince(id),
      workspaceInputs: engine.list.find((t) => t.id === id)?.workspaceInputs,
    };
  }, now);
  // A thread that moved to another project can leave an unchanged worktree behind.
  const left = (id: string) => !engine.list.some((t) => t.id === id);
  async function inspect(id: string) {
    if (!book) throw Error();
    const blocker = left(id) ? null : engine.workspaceBlocker(id);
    if (blocker) return blocker;
    return (await book.inspect(id)) ?? (left(id) ? null : engine.workspaceBlocker(id));
  }
  function idle(id: string, created: number, rule?: Retention) {
    return (
      rule?.auto &&
      !closed &&
      !engine.writeFailed &&
      Math.max(created, inactiveSince(id)) <= now() - rule.days * 86400000 &&
      // A stopped thread is as finished as an idle one, as it is for cleanup by hand.
      members(id).every((t) => t.status === 'idle' || t.status === 'stopped') &&
      (left(id) || !engine.workspaceBlocker(id))
    );
  }
  // Bound background work even for projects with many retained checkouts.
  let cursor = 0;
  async function sweep() {
    if (closed || engine.writeFailed || busy || !book || !setting) return;
    await enqueue(async () => {
      const rule = setting.read();
      if (!rule.auto) return;
      const candidates = book.list().filter((item) => !item.pin && idle(item.id, item.created, rule));
      if (!candidates.length) return;
      const { id, created } = candidates[cursor++ % candidates.length];
      if ((await inspect(id)) || !idle(id, created, setting.read())) return;
      if (!left(id)) engine.retireWorkspace(id);
      await book.clean(id);
    });
  }
  // Changed files per checkout for the thread board. Read-only and bounded, so
  // it stays outside the ledger queue: a slow provision never delays a dispatch,
  // and a checkout that disappears mid-read is simply reported as unknown.
  const read = new Map<string, { at: number; facts: Promise<WorkspaceFacts | undefined> }>();
  function facts(keys: string[]): Promise<FactsByWorkspace> {
    const deadline = performance.now() + 2500;
    const rows = book?.list() ?? [];
    const one = (key: string) => {
      const cached = read.get(key);
      if (cached && now() - cached.at < 4000) return cached.facts;
      const base = key === 'shared' ? 'HEAD' : rows.find((item) => item.id === key)?.base;
      const path = key === 'shared' ? project : book?.path(key);
      const facts =
        closed || !base || !path
          ? Promise.resolve(undefined)
          : inventory({ id: key, path, base }, deadline).then(
              (found) =>
                found
                  ? {
                      paths: Array.from(found.files.values()).sort().slice(0, 400),
                      truncated: found.truncated || found.files.size > 400,
                      head: found.head.slice(0, 12),
                    }
                  : undefined,
              () => undefined,
            );
      if (read.size > 64) read.clear();
      read.set(key, { at: now(), facts });
      return facts;
    };
    return Promise.all(
      Array.from(new Set(keys))
        .slice(0, 10)
        .map(async (key) => [key, await one(key)] as const),
    ).then(Object.fromEntries);
  }
  // Whether a new thread can get its own worktree here. The answer follows the
  // project's HEAD, so it is checked again every 15 seconds while someone asks.
  let probe: { at: number; ok: Promise<boolean> } | undefined;
  let supported = false;
  function isolable() {
    if (!book || closed) return Promise.resolve(false);
    if (!probe || now() - probe.at > 15000) {
      const ok = book.supported().then((value) => {
        if (closed || probe?.ok !== ok) return value;
        if (supported !== value) {
          supported = value;
          changed?.();
        }
        return value;
      });
      probe = { at: now(), ok };
    }
    return probe.ok;
  }
  // Only one bounded, read-only scan at a time. It never occupies the Git
  // queue or creates a cleanup preview, and it can race a removal safely.
  const stop = new AbortController();
  let scanning: Promise<ProjectStorage> | undefined;
  async function measure(body: unknown): Promise<ProjectStorage> {
    const { ids } = storageRequest.parse(body);
    if (new Set(ids).size !== ids.length) throw Error();
    const roots = ids.flatMap((id) => {
      const path = book?.path(id);
      if (!path && !book?.list().some((row) => row.id === id)) throw Error();
      return path ? [{ id, path }] : [];
    });
    const stats = engine.storage();
    const [drive, sizes] = await Promise.all([
      driveSpace(root, stop.signal),
      measureWorkspaces(roots, stop.signal),
    ]);
    if (closed) throw Error();
    return { ...stats, drive, workspaces: sizes.filter(({ id }, i) => book?.path(id) === roots[i].path) };
  }
  void isolable();
  return {
    async storage(body: unknown) {
      if (closed || scanning) throw Error('Storage unavailable');
      scanning = measure(body);
      try {
        return await scanning;
      } finally {
        scanning = undefined;
      }
    },
    get busy() {
      return busy > 0;
    },
    facts,
    isolable,
    // The last known answer, for callers that must not wait on Git.
    get isolation() {
      void isolable();
      return supported;
    },
    sweep,
    view(id: string) {
      const item = book?.list().find((x) => x.id === id);
      if (!item || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(item.base)) return null;
      const path = book?.path(id);
      return path ? { path, base: item.base } : null;
    },
    integration(body: unknown, session: string) {
      if (busy || !book) throw Error('Workspace busy');
      return enqueue(() => integrate(project, body, session));
    },
    compare(id: string) {
      // A comparison is an explicit, bounded read. Keep it out of the way of
      // provision and cleanup, and never accept paths from a renderer.
      if (busy || !book) throw Error('Workspace busy');
      return enqueue(async () => {
        const all = book.list();
        const source = all.find((item) => item.id === id);
        if (!source || !book.path(id)) throw Error('Workspace unavailable');
        const peers = all
          .filter((item) => item.id !== id)
          .reverse()
          .slice(0, 8);
        const inputs = [source, ...peers].map((item) => ({
          id: item.id,
          base: item.base,
          path: book.path(item.id) ?? '',
        }));
        const report = await analyzeOverlaps(inputs, id, project);
        if (all.length > inputs.length) report.truncated = true;
        return report;
      });
    },
    // Run a move between projects while no other ledger change can start. Its
    // old worktree must hold nothing the thread made, because it stays behind.
    release(id: string, move: () => void): Promise<string | null> {
      return enqueue(async () => {
        const item = book?.list().find((entry) => entry.id === id);
        if (!item && engine.list.find((t) => t.id === id)?.isolated)
          return 'Hive couldn’t check this thread’s worktree, so it stays in this project.';
        if (item && book) {
          // The overlap preview filters ignored and generated paths. Reuse the
          // full cleanup checks before detaching a thread from its workspace.
          const reason = await book.inspect(id);
          if (reason) return 'This thread’s worktree may have changes that would stay behind. ' + reason;
        }
        move();
        // Recheck on removal. If the files changed in between, keep the worktree listed in Storage.
        if (item) await book?.clean(id).catch(() => false);
        return null;
      });
    },
    acquire(id: string, signal: AbortSignal, fromLead?: string) {
      return enqueue(async () => {
        signal.throwIfAborted();
        if (!book || closed) throw Error('Isolation unavailable');
        return book.acquire(id, signal, fromLead);
      });
    },
    /** A worktree for a chat from another computer. Undefined where this project can't have one. */
    adopt(id: string, snapshot: string, signal: AbortSignal): Promise<string | undefined> {
      return enqueue(async () => {
        signal.throwIfAborted();
        if (!book || closed || !(await book.supported(signal))) return;
        return book.adopt(id, snapshot, signal);
      });
    },
    rename(from: string, to: string) {
      book?.rename(from, to);
    },
    request(body: unknown, session: string): Promise<WorkspaceState> {
      return enqueue(async () => {
        const cmd = action.parse(body);
        if (engine.writeFailed && cmd.kind !== 'list') throw Error('Project storage unavailable');
        const preview = previews.get(session);
        previews.delete(session);
        if (!book || !setting) {
          if (cmd.kind === 'list') return { items: [], auto: false, days: 7, unavailable: true };
          throw Error();
        }
        let checked: WorkspaceState['checked'];
        if (cmd.kind === 'retention') {
          const current = setting.read();
          if (cmd.previous.auto !== current.auto || cmd.previous.days !== current.days) throw Error();
          setting.save(cmd.value);
        } else if (cmd.kind === 'auto') {
          // Older clients never send a duration. Don't overwrite an unreadable
          // policy with a shorter one based on the display fallback.
          const current = setting.readValid();
          if (!current) throw Error();
          setting.save({ ...current, auto: cmd.value });
        } else if (cmd.kind !== 'list') {
          const id = cmd.id;
          if (!book.list().some((item) => item.id === id)) throw Error();
          if (cmd.kind === 'pin') {
            previews.clear();
            book.pin(id, cmd.value);
          } else {
            const updated = inactiveSince(id);
            const blocker = await inspect(id);
            if (cmd.kind === 'inspect') {
              checked = { id, blocker };
              if (!blocker) previews.set(session, { id, revision: updated, until: now() + 120000 });
            } else {
              if (
                closed ||
                engine.writeFailed ||
                blocker ||
                preview?.id !== id ||
                preview.until < now() ||
                preview.revision !== inactiveSince(id)
              )
                throw Error();
              // Freeze the family durably before Git can remove anything. A crash
              // or Git refusal leaves history frozen for inspection.
              if (!left(id)) engine.retireWorkspace(id);
              previews.clear();
              if (!(await book.clean(id))) throw Error();
            }
          }
        }
        const updated = new Map<string, number>();
        for (const thread of engine.list) {
          const id = thread.parent && !thread.separateWorkers ? thread.parent : thread.id;
          updated.set(id, Math.max(updated.get(id) ?? 0, thread.updated));
        }
        const items = book
          .list()
          .map((item) => ({ ...item, lastUsed: Math.max(item.created, updated.get(item.id) ?? 0) }));
        return { ...setting.read(), items, checked };
      });
    },
    async close() {
      closed = true;
      stop.abort();
      await Promise.allSettled([pending, scanning]);
      book?.close();
    },
  };
}

import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  seenProject,
  type ComputerProjectList,
  type ElsewhereReport,
  type SeenProject,
} from '../../../packages/contracts/src/computer-projects.ts';
import { thisComputer, type Computer } from '../../../packages/contracts/src/computers.ts';
import { hostProjectId } from '../../../packages/contracts/src/host-projects.ts';
import { scratchProject } from '../../../packages/contracts/src/projects.ts';
import { savePrivateJson } from './private-json.ts';

// The other computer's answer is checked like any other input. Older hosts can add fields.
const hostList = z.object({
  projects: z
    .array(
      z.object({
        id: hostProjectId,
        name: z.string(),
        repo: z.string().optional(),
        open: z.boolean(),
        working: z.number(),
        waiting: z.number(),
        unavailable: z.literal(true).optional(),
      }),
    )
    .max(10000),
});
type Live = NonNullable<ComputerProjectList['projects']>[number];

const cacheFile = z.record(
  z.string(),
  z.object({ seen: z.int().nonnegative(), projects: z.array(seenProject).max(200) }),
);
type Cache = z.infer<typeof cacheFile>;

/** At most this many projects of one computer go to another, so a report stays small. */
const reportLimit = 100;

export type ComputerProjectOptions = {
  /** Remembers the last list of each computer, by host, for when it is offline. */
  file: string;
  computers: () => Computer[];
  /** This PC's own name, which another computer shows instead of "This PC". */
  localName: string;
  /** This PC's saved projects, with the one the window has open. */
  local: () => { projects: SeenProject[]; current?: string } | undefined;
  get: (id: string, path: string) => Promise<{ status: number; body: unknown } | undefined>;
  post: (id: string, path: string, body: unknown) => Promise<{ status: number } | undefined>;
  now?: () => number;
};

const plain = ({ id, name, repo }: SeenProject): SeenProject | undefined => {
  const parsed = seenProject.safeParse({ id, name, ...(repo && { repo }) });
  return parsed.success ? parsed.data : undefined;
};

/** Every linked computer's projects: live where it is connected, otherwise as last seen. */
export function computerProjects(opts: ComputerProjectOptions) {
  const now = opts.now ?? Date.now;
  let cache: Cache = {};
  try {
    cache = cacheFile.parse(JSON.parse(readFileSync(opts.file, 'utf8')));
  } catch {
    // Nothing seen yet, or an older format. Each computer is read again when it connects.
  }
  function remember(host: string, projects: Live[]) {
    const next = { seen: now(), projects: projects.flatMap((p) => plain(p) ?? []).slice(0, 200) };
    const before = cache[host];
    cache = { ...cache, [host]: next };
    // Write only when the list itself changed, not on every look.
    if (JSON.stringify(before?.projects) === JSON.stringify(next.projects)) return;
    try {
      savePrivateJson(opts.file, cache);
    } catch {
      // Still remembered until Hive restarts.
    }
  }
  async function one(computer: Computer): Promise<ComputerProjectList> {
    const base = {
      id: computer.id,
      ...(computer.host && { host: computer.host }),
      name: computer.name,
      phase: computer.phase,
      current: computer.current,
    };
    if (computer.id === thisComputer) {
      const own = opts.local();
      if (!own) return base;
      const projects = own.projects.map((p) => ({ ...p, open: p.id === own.current }));
      if (computer.host) remember(computer.host, projects);
      return { ...base, projects };
    }
    if (computer.phase === 'connected') {
      const answer = await opts.get(computer.id, '/api/host-projects').catch(() => undefined);
      const parsed = answer?.status === 200 ? hostList.safeParse(answer.body) : undefined;
      if (parsed?.success) {
        const projects = parsed.data.projects.map(
          ({ id, name, repo, open, working, waiting, unavailable }) => ({
            id,
            name,
            ...(repo && { repo }),
            open,
            working,
            waiting,
            ...(unavailable && { unavailable }),
          }),
        );
        if (computer.host) remember(computer.host, projects);
        return { ...base, projects };
      }
    }
    const last = computer.host ? cache[computer.host] : undefined;
    return last ? { ...base, seen: last.seen, projects: last.projects } : base;
  }
  const list = () => Promise.all(opts.computers().map(one));

  /** Leaves each connected computer what this app sees on the others. */
  async function report(lists?: ComputerProjectList[]) {
    lists ??= await list();
    const at = now();
    const sent = lists.flatMap((l) => {
      if (!l.host || !l.projects) return [];
      return [
        {
          host: l.host,
          name: (l.id === thisComputer ? opts.localName : l.name).trim().slice(0, 64) || 'Computer',
          seen: l.seen ?? at,
          projects: l.projects
            .flatMap((p) => (p.id === scratchProject ? [] : (plain(p) ?? [])))
            .slice(0, reportLimit),
        },
      ];
    });
    await Promise.all(
      lists
        .filter((l) => l.id !== thisComputer && l.phase === 'connected' && l.host)
        .map((target) => {
          const body: ElsewhereReport = {
            name: target.name.trim().slice(0, 64) || 'Computer',
            computers: sent.filter((c) => c.host !== target.host),
          };
          return opts.post(target.id, '/api/elsewhere', body).catch(() => undefined);
        }),
    );
  }
  return { list, report };
}

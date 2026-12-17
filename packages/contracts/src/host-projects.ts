import { z } from 'zod';
import { folderName, githubRepository, scratchProject, type ProjectThread } from './projects.ts';

// One Hive host can keep several projects running. Each browser tab works in
// one of them and names it in every request, so a background project never
// depends on which tab happens to be open.

/** A saved project's ID, or `scratch`. Never a path. */
export const hostProjectId = z.union([z.literal(scratchProject), z.string().regex(/^[a-f0-9]{64}$/)]);

/**
 * Requests for one project are `/api/p/<id>/state`, `/api/p/<id>/events` and so on.
 * The same request without the prefix reaches the project the host started with.
 */
export const projectPrefix = '/api/p/';

export function projectRoute(path: string) {
  const match = /^\/api\/p\/(scratch|[a-f0-9]{64})(\/.*)$/.exec(path);
  return match ? { project: match[1], path: '/api' + match[2] } : undefined;
}

/** `path` is an ordinary route such as `/api/state`. */
export function projectRequestPath(project: string | undefined, path: string) {
  return project && path.startsWith('/api/') ? projectPrefix + project + path.slice('/api'.length) : path;
}

export type HostProject = {
  id: string;
  name: string;
  repo?: string;
  /** Its agents, queue and schedules are running on this host. */
  open: boolean;
  /** The folder is missing or its repository changed. It can't be opened until that is fixed. */
  unavailable?: true;
  /** The project this request was made in. */
  current: boolean;
  /** Threads with a turn in progress or queued. Zero when closed. */
  working: number;
  /** Threads waiting for an approval or a key. Zero when closed. */
  waiting: number;
  /** The owner chose to keep its chats on this computer. */
  shared?: false;
};

export type HostProjects = {
  /** The name of the computer these projects are on. */
  machine: string;
  /** What the owner calls this computer in the desktop app, once the desktop has said. */
  label?: string;
  /** The owner's other computers and their projects, as the desktop app last saw them. */
  elsewhere?: import('./computer-projects.ts').SeenComputer[];
  /** Where cloned and created projects go, shortened for display. */
  folder: string;
  projects: HostProject[];
  /** Leads from every project except the current one and copies from other computers, newest first. */
  threads: ProjectThread[];
};

/** POST /api/host-projects. Opening, cloning and creating answer with `{ id }` once the project is ready. */
export const hostProjectRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('open'), id: hostProjectId }),
  // Stops the project's agents. Refused while it has work, unless `force` is set.
  z.strictObject({ kind: z.literal('close'), id: hostProjectId, force: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('clone'), repo: z.string().refine((s) => !!githubRepository(s)) }),
  z.strictObject({ kind: z.literal('create'), name: z.string().refine(folderName) }),
  // An existing folder on the host, typed by the owner. Absolute, or starting with `~/`.
  z.strictObject({ kind: z.literal('folder'), path: z.string().trim().min(1).max(4096) }),
]);
export type HostProjectRequest = z.infer<typeof hostProjectRequest>;

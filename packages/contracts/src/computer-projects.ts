import { z } from 'zod';
import { hostProjectId } from './host-projects.ts';
import { hostId } from './library.ts';
import type { ComputerPhase } from './computers.ts';

// The project picker shows the projects of every computer the owner linked. The desktop
// app reads them live. A browser that reaches one computer directly can't reach the
// others, so the desktop leaves that computer a copy of what it last saw elsewhere.
// Only names and repositories travel. Never a folder path.

const projectName = z.string().trim().min(1).max(255);
const repo = z.string().max(200);
const computerName = z.string().trim().min(1).max(64);

export const seenProject = z.strictObject({
  id: hostProjectId,
  name: projectName,
  repo: repo.optional(),
});
export type SeenProject = z.infer<typeof seenProject>;

/** POST /api/elsewhere, from the owner's desktop app. Replaces the previous report. */
export const elsewhereReport = z.strictObject({
  /** What the owner calls this computer in the desktop app. */
  name: computerName,
  /** The owner's other computers, each with its projects when the desktop last read them. */
  computers: z
    .array(
      z.strictObject({
        host: hostId,
        name: computerName,
        /** When the desktop last read this list. */
        seen: z.int().nonnegative(),
        projects: z.array(seenProject).max(200),
      }),
    )
    .max(16),
});
export type ElsewhereReport = z.infer<typeof elsewhereReport>;
export type SeenComputer = ElsewhereReport['computers'][number];

/** One computer's projects, as the desktop app shows them in the picker. */
export type ComputerProjectList = {
  /** `local` for this PC, or the saved computer's ID. */
  id: string;
  host?: string;
  name: string;
  phase: ComputerPhase;
  /** The window shows this computer now. */
  current: boolean;
  /** Absent while the list is live. Otherwise when it was last read. */
  seen?: number;
  /** Absent when Hive has never read this computer's projects. */
  projects?: (SeenProject & { open?: boolean; working?: number; waiting?: number; unavailable?: true })[];
};

/** A repository key that ignores case, so `Team/App` and `team/app` match. */
export const repoKey = (repo: string | undefined) => repo?.toLowerCase();

/**
 * The other computers that have each repository. Projects without a repository
 * only match on the same computer, so they never appear here.
 */
export function sharedRepositories(lists: { name: string; projects?: { repo?: string }[] }[]) {
  const names = new Map<string, string[]>();
  for (const list of lists)
    for (const project of list.projects ?? []) {
      const key = repoKey(project.repo);
      if (!key) continue;
      const known = names.get(key) ?? [];
      if (!known.includes(list.name)) names.set(key, [...known, list.name]);
    }
  return (repo: string | undefined) => names.get(repoKey(repo) ?? '') ?? [];
}

/** `Also on Studio and Tower`. */
export function alsoOn(names: string[]) {
  if (!names.length) return '';
  const list = names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names.at(-1);
  return 'Also on ' + list;
}

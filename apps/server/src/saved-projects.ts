import { execFile } from 'node:child_process';
import { existsSync, realpathSync, rmdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { githubRepository, type ProjectThread } from '../../../packages/contracts/src/projects.ts';
import { threadReader } from './project-threads.ts';
import type { Project } from './runtime.ts';

// What the desktop's project picker and a host's project catalog share: the
// saved projects of one Hive home, and the few Git commands they may run.

/** A refusal whose message is safe to show the owner. */
export class CatalogError extends Error {}

/** `id` is the name of the project's database file. The host drops its extension. */
export type SavedFolder = { id: string; cwd: string; repo: string | null };

export const sameRepository = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

const git = (args: string[], timeout: number, signal?: AbortSignal) =>
  promisify(execFile)('git', args, {
    windowsHide: true,
    timeout,
    signal,
    maxBuffer: 128 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  });

export async function origin(cwd: string) {
  if (!existsSync(join(cwd, '.git'))) return;
  try {
    const { stdout } = await git(['-C', cwd, 'config', '--local', '--get', 'remote.origin.url'], 5000);
    if (/^(https:\/\/github\.com\/|git@github\.com:)/i.test(stdout)) return githubRepository(stdout);
  } catch {
    // Ordinary folders and local-only repositories can still be opened.
  }
}

export const githubUrl = 'https://github.com/';

/**
 * Clones into an empty folder the caller just made. `source` stands in for GitHub
 * in tests. The checkout still records its GitHub address as the remote.
 */
export async function clone(
  repo: string,
  target: string,
  { source = githubUrl, signal }: { source?: string; signal?: AbortSignal } = {},
) {
  const redirect = source === githubUrl ? [] : ['-c', `url.${source}.insteadOf=${githubUrl}`];
  try {
    await git([...redirect, 'clone', '--quiet', '--', githubUrl + repo + '.git', target], 300000, signal);
  } catch {
    // Only remove our empty reservation. Never delete files after a failed clone.
    try {
      rmdirSync(target);
    } catch {}
    // Git's own message can contain a credential from its configuration.
    throw new CatalogError(
      'Could not clone the repository. Check Git, your connection and GitHub access. You can also open an existing checkout.',
    );
  }
}

/** Creates an empty repository in a folder. Returns whether it worked. */
export const initialize = (cwd: string) =>
  git(['-C', cwd, 'init', '--quiet'], 10000).then(
    () => true,
    () => false,
  );

/** Refuses a saved folder that is gone, moved behind a link or now holds another repository. */
export async function checkSaved(saved: SavedFolder) {
  if (!existsSync(saved.cwd) || realpathSync(saved.cwd) !== saved.cwd)
    throw new CatalogError('Saved folder unavailable. Restore the folder or open its new location.');
  const repo = await origin(saved.cwd);
  if (saved.repo && !sameRepository(repo, saved.repo))
    throw new CatalogError('The GitHub remote changed. Open the folder directly to confirm the new project.');
  return repo;
}

/**
 * The saved projects of one home. Desktop builds of any age share this file and
 * insert into `projects` by position, so never add a column to that table.
 */
export function savedProjects(root: string) {
  const db = new DatabaseSync(join(root, 'projects.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS projects (id TEXT UNIQUE, cwd TEXT NOT NULL, repo TEXT)');
  return {
    db,
    /** Newest first. */
    entries: () =>
      db.prepare('SELECT id, cwd, repo FROM projects ORDER BY rowid DESC').all() as SavedFolder[],
    async remember(project: Project) {
      if (project.scratchWorkspace) return;
      const repo = await origin(project.cwd);
      db.prepare('INSERT OR REPLACE INTO projects VALUES (?, ?, ?)').run(
        basename(project.db),
        project.cwd,
        repo ?? null,
      );
    },
    close: () => db.close(),
  };
}

/** Reads the leads of closed projects, newest first. Their databases are only read. */
export function closedThreads() {
  const read = threadReader();
  return (projects: { id: string; db: string }[]): ProjectThread[] =>
    projects
      .flatMap(({ id, db }) => read(db, id))
      .sort((a, b) => (b.activityAt ?? b.created) - (a.activityAt ?? a.created));
}

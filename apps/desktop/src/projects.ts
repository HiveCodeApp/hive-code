import { ProjectSearch } from './project-search.ts';
import { threadReader } from './project-threads.ts';
import { moveProjectChats } from '../../../packages/core/src/move-project-chats.ts';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import {
  folderName,
  githubRepository,
  scratchProject,
  type ProjectRequest,
  type ProjectThreads,
} from '../../../packages/contracts/src/projects.ts';
import { checkProject, type openHome, type Project } from '../../server/src/runtime.ts';

type Home = ReturnType<typeof openHome>;
type Entry = { id: string; cwd: string; repo: string | null };
type Pick = (repo?: string, create?: string) => Promise<string | undefined>;
export class ProjectError extends Error {}

const git = (args: string[], timeout: number) =>
  promisify(execFile)('git', args, {
    windowsHide: true,
    timeout,
    maxBuffer: 128 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  });

async function origin(cwd: string) {
  if (!existsSync(join(cwd, '.git'))) return;
  try {
    const { stdout } = await git(['-C', cwd, 'config', '--local', '--get', 'remote.origin.url'], 5000);
    if (/^(https:\/\/github\.com\/|git@github\.com:)/i.test(stdout)) return githubRepository(stdout);
  } catch {
    // Ordinary folders and local-only repositories can still be opened.
  }
}

async function clone(repo: string, target: string) {
  try {
    mkdirSync(target);
  } catch {
    throw new ProjectError(
      'Choose a writable folder without an existing ' +
        basename(target) +
        ' subfolder, or open the existing folder directly.',
    );
  }
  try {
    await git(['clone', '--quiet', '--', 'https://github.com/' + repo + '.git', target], 300000);
  } catch {
    // Only remove our empty reservation. Never delete files after a failed clone.
    try {
      rmdirSync(target);
    } catch {}
    throw new ProjectError(
      'Could not clone the repository. Check Git, your connection and GitHub access. You can also open an existing checkout.',
    );
  }
}

// Only opaque saved IDs or normalized GitHub names cross the renderer boundary.
// File paths originate in the native picker and stay in this private catalog.
export class Projects {
  private db: DatabaseSync;
  readonly search: ProjectSearch;
  private readonly read = threadReader();
  constructor(
    private home: Home,
    roots: string[] = [],
  ) {
    this.search = new ProjectSearch(home.root, roots);
    this.db = new DatabaseSync(join(home.root, 'projects.sqlite'));
    this.db.exec('CREATE TABLE IF NOT EXISTS projects (id TEXT UNIQUE, cwd TEXT NOT NULL, repo TEXT)');
  }
  close() {
    this.db.close();
  }
  private entries() {
    return this.db.prepare('SELECT id, cwd, repo FROM projects ORDER BY rowid DESC').all() as Entry[];
  }
  list(current: string, recent: { repo: string; chats: number }[]) {
    const saved = this.entries().map(({ id, cwd, repo }) => ({
      id,
      name: basename(cwd),
      repo: repo ?? undefined,
      current: cwd === current,
    }));
    const known = new Set(saved.map((p) => p.repo?.toLowerCase()));
    return {
      scratch: current === this.home.scratch,
      saved,
      recent: recent
        .filter(({ repo }) => githubRepository(repo) === repo && !known.has(repo.toLowerCase()))
        .slice(0, 12),
    };
  }
  /** Every project, with the threads of those that aren't open. */
  threads(current: string): ProjectThreads {
    const saved = this.entries().filter((entry) => entry.cwd !== this.home.scratch);
    const all = [
      ...saved.map(({ id, cwd }) => ({ id, cwd, name: basename(cwd), db: join(this.home.root, id) })),
      { id: scratchProject, cwd: this.home.scratch, name: 'Scratch', db: this.home.project().db },
    ];
    const threads = all.filter(({ cwd }) => cwd !== current).flatMap(({ id, db }) => this.read(db, id));
    threads.sort((a, b) => (b.activityAt ?? b.created) - (a.activityAt ?? a.created));
    return { projects: all.map(({ id, name, cwd }) => ({ id, name, current: cwd === current })), threads };
  }
  moveChats(project: Project) {
    const repo = this.entries().find((e) => e.cwd === project.cwd)?.repo;
    return repo ? moveProjectChats(this.home.project().db, project.db, repo) : 0;
  }
  async remember(project: Project) {
    if (project.scratchWorkspace) return;
    const repo = await origin(project.cwd);
    this.db
      .prepare('INSERT OR REPLACE INTO projects VALUES (?, ?, ?)')
      .run(basename(project.db), project.cwd, repo ?? null);
  }
  async resolve(request: ProjectRequest, pick: Pick) {
    if (request.kind === 'local') {
      const path = await this.search.resolve(request.id);
      if (!path) throw new ProjectError('Folder unavailable. Search again or open it in the folder picker.');
      return this.home.project(path);
    }
    if (request.kind === 'create') {
      if (!folderName(request.name)) throw new ProjectError('Choose a simple folder name.');
      const parent = await pick(undefined, request.name);
      if (!parent) return;
      const target = join(realpathSync(parent), request.name);
      checkProject(target, this.home.root, homedir());
      try {
        mkdirSync(target);
      } catch {
        throw new ProjectError(
          'Cannot create this folder. Pick a writable location where the name is available.',
        );
      }
      return this.home.project(target);
    }
    if (request.kind === 'scratch') return this.home.project();
    if (request.kind === 'folder') {
      const selected = await pick();
      return selected ? this.home.project(selected) : undefined;
    }
    const repo = request.kind === 'repository' && githubRepository(request.repo);
    const saved = this.entries().find((entry) =>
      request.kind === 'saved'
        ? entry.id === request.id
        : repo && entry.repo?.toLowerCase() === repo.toLowerCase(),
    );
    if (saved) {
      if (!existsSync(saved.cwd) || realpathSync(saved.cwd) !== saved.cwd)
        throw new ProjectError('Saved folder unavailable. Restore the folder or open its new location.');
      if (saved.repo && (await origin(saved.cwd))?.toLowerCase() !== saved.repo.toLowerCase())
        throw new ProjectError(
          'The GitHub remote changed. Open the folder directly to confirm the new project.',
        );
      return this.home.project(saved.cwd);
    }
    if (!repo) throw new ProjectError('Enter a GitHub repository as owner/repo or paste its URL.');
    const parent = await pick(repo);
    if (!parent) return;
    const target = join(realpathSync(parent), repo.split('/')[1]);
    checkProject(target, this.home.root, homedir());
    await clone(repo, target);
    return this.home.project(target);
  }
}

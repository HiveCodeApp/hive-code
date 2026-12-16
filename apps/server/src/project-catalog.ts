import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  folderName,
  githubRepository,
  scratchProject,
  type ProjectThread,
} from '../../../packages/contracts/src/projects.ts';
import type { HostProjectRequest } from '../../../packages/contracts/src/host-projects.ts';
import { checkProject, type openHome, type Project } from './runtime.ts';
import {
  CatalogError,
  checkSaved,
  clone,
  closedThreads,
  initialize,
  origin,
  sameRepository,
  savedProjects,
  type SavedFolder,
} from './saved-projects.ts';

export { CatalogError };

export type CatalogEntry = {
  /** `scratch`, or the SHA-256 of the folder that also names its database. */
  id: string;
  name: string;
  repo?: string;
  /** Reopen it when the host starts. */
  open: boolean;
  unavailable?: true;
};

/**
 * The projects saved on a host. It decides which folders may be opened and
 * remembers which were running. The service decides when to start and stop them.
 */
export interface ProjectCatalog {
  /** Saved projects, newest first, then scratch. */
  list(): CatalogEntry[];
  /** Finds, clones or creates the folder and saves it. Throws CatalogError for a refusal. */
  resolve(request: Exclude<HostProjectRequest, { kind: 'close' }>): Promise<{ id: string; project: Project }>;
  setOpen(id: string, open: boolean): void;
  /** Leads stored in these closed projects, newest first. Their databases are only read. */
  threads(closed: string[]): ProjectThread[];
  /** Where cloned and created projects go, shortened for display. */
  readonly folder: string;
  close(): void;
}

export type CatalogOptions = {
  /** Where cloned and created projects go. Defaults to `HIVE_PROJECTS`, then `~/projects`. */
  folder?: string;
  /** Stands in for `https://github.com/` in offline tests. */
  source?: string;
};

const extension = '.sqlite';
const partial = '.hive-clone-';

/** The owner types paths as in a shell, where `~/` is their home folder. */
const expand = (path: string) =>
  path === '~' || /^~[\\/]/.test(path) ? join(homedir(), path.slice(1)) : path;

function shorten(path: string) {
  const rel = relative(homedir(), path);
  return rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel) ? join('~', rel) : path;
}

function isFolder(path: string) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The catalog for a host without a desktop. It needs no window, file picker or Electron. */
export function openProjectCatalog(
  home: ReturnType<typeof openHome>,
  options: CatalogOptions = {},
): ProjectCatalog {
  const saved = savedProjects(home.root);
  // Its own table, because older desktop builds insert into `projects` by position.
  saved.db.exec('CREATE TABLE IF NOT EXISTS open_projects (id TEXT PRIMARY KEY)');
  const root = resolve(expand(options.folder || process.env.HIVE_PROJECTS || '~/projects'));
  const scratch = home.project();
  const read = closedThreads();
  const closing = new AbortController();
  const pending = new Map<string, Promise<{ id: string; project: Project }>>();

  const idOf = (entry: SavedFolder) => entry.id.slice(0, -extension.length);
  const entries = () =>
    saved.entries().filter((entry) => /^[a-f0-9]{64}\.sqlite$/.test(entry.id) && entry.cwd !== home.scratch);

  function open(path: string) {
    let project: Project;
    try {
      project = home.project(path);
    } catch (error) {
      // The folder rules explain themselves. A file system error would only repeat the path.
      throw new CatalogError(
        (error as NodeJS.ErrnoException).code
          ? 'Hive cannot find or read that folder on this computer. Check the path.'
          : (error as Error).message,
      );
    }
    return {
      id: project.scratchWorkspace ? scratchProject : basename(project.db, extension),
      project,
    };
  }
  async function keep(path: string) {
    const opened = open(path);
    await saved.remember(opened.project);
    return opened;
  }
  async function reopen(entry: SavedFolder) {
    const repo = await checkSaved(entry);
    // A project created here can gain its GitHub remote later.
    if (repo && !entry.repo)
      saved.db.prepare('UPDATE projects SET repo = ? WHERE id = ?').run(repo, entry.id);
    return open(entry.cwd);
  }

  /** A path in the projects folder, which is made on first use. */
  function destination(name: string) {
    let parent: string;
    try {
      mkdirSync(root, { recursive: true });
      parent = realpathSync(root);
    } catch {
      throw new CatalogError(`Hive cannot create or open ${shorten(root)}. Check that you can write there.`);
    }
    const target = join(parent, name);
    try {
      checkProject(target, home.root, homedir());
    } catch (error) {
      throw new CatalogError((error as Error).message);
    }
    return { parent, target };
  }
  const occupied = (name: string) =>
    new CatalogError(
      `${join(shorten(root), name)} already exists. Open it by its path, or rename it and try again.`,
    );

  async function cloneProject(repo: string) {
    const name = repo.split('/')[1];
    const known = entries().filter((entry) => sameRepository(entry.repo, repo));
    const found = known.find((entry) => isFolder(entry.cwd));
    if (found) return reopen(found);
    const { parent, target } = destination(name);
    // Its folder was deleted. Cloning to the same place brings its chats back.
    // Anywhere else, the owner probably moved it, and a second copy would hide that.
    if (known.length && !known.some((entry) => entry.cwd === target)) await checkSaved(known[0]);
    if (existsSync(target)) {
      if (sameRepository(await origin(target), repo)) return keep(target);
      throw occupied(name);
    }
    sweep(parent);
    // Clone beside the target and rename it when complete. A host that is killed
    // halfway must not leave something that looks like a finished checkout.
    const temporary = join(parent, partial + randomUUID());
    try {
      mkdirSync(temporary);
    } catch {
      throw new CatalogError(`Hive cannot write to ${shorten(root)}. Check its permissions.`);
    }
    await clone(repo, temporary, { source: options.source, signal: closing.signal });
    try {
      renameSync(temporary, target);
    } catch {
      rmSync(temporary, { recursive: true, force: true });
      throw occupied(name);
    }
    return keep(target);
  }

  /** Removes what a killed host left behind. A clone never runs for more than five minutes. */
  function sweep(parent: string) {
    try {
      for (const name of readdirSync(parent)) {
        const path = join(parent, name);
        if (name.startsWith(partial) && Date.now() - statSync(path).mtimeMs > 3600000)
          rmSync(path, { recursive: true, force: true });
      }
    } catch {
      // Cleanup must never stop a clone.
    }
  }

  async function createProject(name: string) {
    const { target } = destination(name);
    try {
      mkdirSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw occupied(name);
      throw new CatalogError(`Hive cannot write to ${shorten(root)}. Check its permissions.`);
    }
    // Threads get their own worktrees only in a Git project, and Hive looks for the
    // repository once, when the project opens. Without this, an agent running `git init`
    // later would leave every thread sharing the folder until the host restarts. Git
    // needs a commit to branch from, so worktrees begin after the first one. The folder
    // still works if this fails.
    await initialize(target);
    return keep(target);
  }

  /** Two windows asking for the same thing share one clone. */
  function once(key: string, action: () => Promise<{ id: string; project: Project }>) {
    const running = pending.get(key);
    if (running) return running;
    const next = action().finally(() => pending.delete(key));
    pending.set(key, next);
    return next;
  }

  return {
    folder: shorten(root),
    // Runs on every refresh of the project list. Never start Git from here.
    list() {
      const opened = new Set(
        saved.db
          .prepare('SELECT id FROM open_projects')
          .all()
          .map((row) => String(row.id)),
      );
      return [
        ...entries().map((entry) => ({
          id: idOf(entry),
          name: basename(entry.cwd),
          ...(entry.repo && { repo: entry.repo }),
          open: opened.has(idOf(entry)),
          ...(!isFolder(entry.cwd) && { unavailable: true as const }),
        })),
        { id: scratchProject, name: 'Scratch', open: opened.has(scratchProject) },
      ];
    },
    async resolve(request) {
      if (request.kind === 'open') {
        if (request.id === scratchProject) return { id: scratchProject, project: scratch };
        const entry = entries().find((item) => idOf(item) === request.id);
        if (!entry) throw new CatalogError('This project is not saved on this computer.');
        return reopen(entry);
      }
      if (request.kind === 'clone') {
        const repo = githubRepository(request.repo);
        if (!repo) throw new CatalogError('Enter a GitHub repository as owner/repo or paste its URL.');
        return once('clone ' + repo.toLowerCase(), () => cloneProject(repo));
      }
      if (request.kind === 'create') {
        if (!folderName(request.name)) throw new CatalogError('Choose a simple folder name.');
        return once('create ' + request.name, () => createProject(request.name));
      }
      const path = expand(request.path.trim());
      if (!isAbsolute(path)) throw new CatalogError('Enter a full path, or one that starts with ~/.');
      return keep(path);
    },
    setOpen(id, open) {
      if (!open) saved.db.prepare('DELETE FROM open_projects WHERE id = ?').run(id);
      else if (id === scratchProject || entries().some((entry) => idOf(entry) === id))
        saved.db.prepare('INSERT OR IGNORE INTO open_projects VALUES (?)').run(id);
      else throw new CatalogError('This project is not saved on this computer.');
    },
    threads(closed) {
      const wanted = new Set(closed);
      return read([
        ...entries()
          .filter((entry) => wanted.has(idOf(entry)))
          .map((entry) => ({ id: idOf(entry), db: join(home.root, entry.id) })),
        ...(wanted.has(scratchProject) ? [{ id: scratchProject, db: scratch.db }] : []),
      ]);
    },
    close() {
      closing.abort();
      saved.close();
    },
  };
}

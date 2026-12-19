import { ProjectSearch } from './project-search.ts';
import { moveProjectChats } from '../../../packages/core/src/move-project-chats.ts';
import { mkdirSync, realpathSync } from 'node:fs';
import { opendir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import {
  folderName,
  githubRepository,
  scratchProject,
  type ProjectRequest,
  type ProjectThread,
  type ProjectThreads,
} from '../../../packages/contracts/src/projects.ts';
import type { HostCapacity } from '../../../packages/contracts/src/placement.ts';
import { checkProject, type openHome, type Project } from '../../server/src/runtime.ts';
import {
  CatalogError as ProjectError,
  checkSaved,
  clone,
  closedThreads,
  labeledProjects,
  sameRepository,
  savedProjects,
} from '../../server/src/saved-projects.ts';

type Home = ReturnType<typeof openHome>;
type Pick = (repo?: string, create?: string) => Promise<string | undefined>;
export { ProjectError };

// Only opaque saved IDs or normalized GitHub names cross the renderer boundary.
// File paths originate in the native picker and stay in this private catalog.
export class Projects {
  private saved: ReturnType<typeof savedProjects>;
  readonly search: ProjectSearch;
  private readonly read = closedThreads();
  constructor(
    private home: Home,
    roots: string[] = [],
  ) {
    this.search = new ProjectSearch(home.root, roots);
    this.saved = savedProjects(home.root);
  }
  close() {
    this.saved.close();
  }
  private entries() {
    return this.saved.entries().filter((entry) => entry.cwd !== this.home.scratch);
  }
  currentId(current: string) {
    if (current === this.home.scratch) return scratchProject;
    return this.entries()
      .find((entry) => entry.cwd === current)
      ?.id.replace(/\.sqlite$/, '');
  }
  list(current: string, recent: { repo: string; chats: number }[]) {
    const saved = labeledProjects(this.entries()).map(({ id, cwd, repo, name }) => ({
      id,
      name,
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
  /**
   * Every project, with the threads of those that aren't open. `copied` holds the
   * chats of the owner's other computers, from the service's `copiedThreads`.
   */
  threads(current: string, copied: ProjectThread[] = [], live: ProjectThread[] = []): ProjectThreads {
    const saved = labeledProjects(this.entries());
    const all = [
      ...saved.map(({ id, cwd, name }) => ({ id, cwd, name, db: join(this.home.root, id) })),
      { id: scratchProject, cwd: this.home.scratch, name: 'Scratch', db: this.home.project().db },
    ];
    const elsewhere = new Set(copied.map((t) => t.id));
    const running = new Set(live.map((t) => t.project));
    const threads = this.read(all.filter(({ cwd, id }) => cwd !== current && !running.has(id)))
      .concat(live)
      .filter((t) => !elsewhere.has(t.id))
      .concat(copied)
      .sort((a, b) => (b.activityAt ?? b.created) - (a.activityAt ?? a.created));
    return { projects: all.map(({ id, name, cwd }) => ({ id, name, current: cwd === current })), threads };
  }
  /** For choosing where a chat runs. IDs are the ones other computers see. */
  shared(shared: (project: string) => boolean = () => true): HostCapacity['projects'] {
    return [
      ...this.entries()
        .filter((entry) => entry.cwd !== this.home.scratch)
        .map(({ id, cwd, repo }) => ({
          id: id.replace(/\.sqlite$/, ''),
          name: basename(cwd),
          ...(repo && { repo }),
        })),
      { id: scratchProject, name: 'Scratch' },
    ].map((project) => ({ ...project, ...(!shared(project.id) && { shared: false as const }) }));
  }
  repository(project: Project) {
    return this.entries().find((e) => e.cwd === project.cwd)?.repo;
  }
  moveChats(project: Project) {
    const repo = this.repository(project);
    return repo ? moveProjectChats(this.home.project().db, project.db, repo) : 0;
  }
  remember(project: Project) {
    return this.saved.remember(project);
  }
  private async localFolder(path: string | undefined, id?: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const folder = path ?? (await this.search.resolve(id!));
      if (!folder)
        throw new ProjectError('Folder unavailable. Search again or open it in the folder picker.');
      // Check actual directory access without walking the checkout or requiring Git.
      const dir = await opendir(folder);
      await dir.close();
      return folder;
    };
    try {
      const folder = await Promise.race([
        check(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new ProjectError(
                  'The folder took too long to respond. Make sure it is available offline, then try again.',
                ),
              ),
            10000,
          );
        }),
      ]);
      return this.home.project(folder);
    } catch (error) {
      if (error instanceof ProjectError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new ProjectError('That folder moved or was deleted. Choose its new location.');
      if ((error as NodeJS.ErrnoException).code)
        throw new ProjectError(
          'Hive couldn’t read the folder. Check its permissions and make sure its files are available offline.',
        );
      throw new ProjectError(
        'Choose the project folder itself, outside Hive storage and below your home folder or drive.',
      );
    } finally {
      clearTimeout(timer);
    }
  }
  async resolve(request: ProjectRequest, pick: Pick) {
    if (request.kind === 'local') return this.localFolder(undefined, request.id);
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
      return selected ? this.localFolder(selected) : undefined;
    }
    const repo = request.kind === 'repository' && githubRepository(request.repo);
    const saved = this.entries().find((entry) =>
      request.kind === 'saved' ? entry.id === request.id : repo && sameRepository(entry.repo, repo),
    );
    if (saved) {
      await checkSaved(saved);
      return this.home.project(saved.cwd);
    }
    if (request.kind === 'saved')
      throw new ProjectError('Saved project unavailable. Open the folder directly to confirm it.');
    if (!repo) throw new ProjectError('Enter a GitHub repository as owner/repo or paste its URL.');
    const parent = await pick(repo);
    if (!parent) return;
    const target = join(realpathSync(parent), repo.split('/')[1]);
    checkProject(target, this.home.root, homedir());
    try {
      mkdirSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new ProjectError(
          'A folder named “' +
            basename(target) +
            '” already exists. Open the existing folder with the folder button above or choose a different location.',
        );
      throw new ProjectError(
        'Hive couldn’t create the project folder. Choose a location where you can save files, such as Documents.',
      );
    }
    await clone(repo, target, { desktopSignIn: true });
    return this.home.project(target);
  }
}

import type { Computers } from '../../../packages/contracts/src/computers';
import type { ProjectThread, ProjectThreads, SavedProject } from '../../../packages/contracts/src/projects';

export function ownerOf(computers: Computers | undefined, host: string) {
  return computers?.computers.find((computer) => computer.host === host);
}

// Keep navigation IDs intact. Two unrelated computers can both have a project called scratch.
export function projectGroups(projects: SavedProject[], threads: ProjectThread[]) {
  const options: SavedProject[] = [];
  const repositories = new Map<string, SavedProject>();
  const ids = new Map<string, string>();
  function add(project: SavedProject) {
    const repo = project.repo?.toLowerCase();
    const match = repo && repositories.get(repo);
    if (match) {
      if (project.current) match.current = true;
      ids.set(project.id, match.id);
    } else {
      options.push({ ...project });
      if (repo) repositories.set(repo, options.at(-1)!);
      ids.set(project.id, project.id);
    }
  }
  for (const project of projects) add(project);
  for (const { project, copy } of threads) {
    if (!copy) continue;
    const id = copy.host + '/' + project;
    if (!ids.has(id)) add({ id, name: copy.projectName, repo: copy.repo, current: false });
  }
  return {
    options,
    group: (row: ProjectThread) => ids.get(row.copy ? row.copy.host + '/' + row.project : row.project),
  };
}

export function groupCatalog(catalog: ProjectThreads | undefined) {
  return projectGroups(catalog?.projects ?? [], catalog?.threads ?? []);
}

export function copyAge(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return 'just now';
  const [n, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / 1440), 'day'];
  return n + ' ' + unit + (n === 1 ? '' : 's') + ' ago';
}

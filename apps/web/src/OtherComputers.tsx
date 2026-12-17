import { startTransition, useEffect, useState, ViewTransition } from 'react';
import { Folder, GitFork, Monitor } from 'lucide-react';
import {
  alsoOn,
  repoKey,
  sharedRepositories,
  type ComputerProjectList,
  type SeenComputer,
} from '../../../packages/contracts/src/computer-projects';
import type { Computers } from '../../../packages/contracts/src/computers';
import { copyAge } from './computerProjects';
import { scratchProject } from '../../../packages/contracts/src/projects';

export type OtherProject = NonNullable<ComputerProjectList['projects']>[number];

/** Every computer's projects from the desktop app, or nothing in a browser or an older app. */
export function useComputerProjects(computers: Computers | undefined) {
  const [lists, set] = useState<ComputerProjectList[]>();
  const read = window.hiveDesktop?.computers?.projects;
  // Phases and names arrive through `computers`. Read the lists again when they change.
  const phases = computers?.computers.map((c) => c.id + c.phase + c.name + c.current).join();
  useEffect(() => {
    if (!read) return;
    let active = true;
    const load = () =>
      void read()
        .then((value) => {
          if (active) startTransition(() => set(value));
        })
        .catch(() => {});
    load();
    window.addEventListener('focus', load);
    return () => {
      active = false;
      window.removeEventListener('focus', load);
    };
  }, [read, phases]);
  return lists;
}

/** A browser's copy of what the desktop last saw, shaped like the live lists. */
export function seenLists(seen: SeenComputer[] | undefined): ComputerProjectList[] {
  return (seen ?? []).map((c) => ({
    id: c.host,
    host: c.host,
    name: c.name,
    phase: 'offline',
    current: false,
    seen: c.seen,
    projects: c.projects,
  }));
}

/** Names of the other computers that have the same repository. */
export function alsoElsewhere(lists: ComputerProjectList[], except?: string) {
  return sharedRepositories(lists.filter((l) => l.id !== except));
}

function sectionStatus(list: ComputerProjectList, live: boolean, now: number) {
  if (!list.projects) return list.phase === 'connected' ? 'Reading projects…' : 'Not seen yet';
  if (list.seen === undefined) return '';
  const age = copyAge(list.seen, now);
  return live && list.phase !== 'connected' ? 'Offline · as of ' + age : 'As of ' + age;
}

function rowStatus(p: OtherProject, live: boolean, reachable: boolean) {
  if (!live || !reachable || p.open === undefined) return '';
  if (p.unavailable) return 'Unavailable';
  if (!p.open) return 'Closed';
  return (
    'Running' + (p.working !== undefined ? ' · ' + p.working + ' working · ' + p.waiting + ' waiting' : '')
  );
}

export function SavedHeading({ name, hidden }: { name?: string; hidden: boolean }) {
  return (
    <ViewTransition default="thread-move">
      <div className="project-match" hidden={hidden}>
        <div>
          <h3 className="saved-heading">
            {name && <Monitor size={14} />}
            <span>{name ? 'Saved projects on ' + name : 'Saved projects'}</span>
          </h3>
        </div>
      </div>
    </ViewTransition>
  );
}

/**
 * The projects of the owner's other computers, one section each. `live` lists come
 * from the desktop app and open there. Otherwise they are a copy, and a project can
 * only be opened here: the same repository, or a clone of it.
 */
export function OtherComputers({
  lists,
  live,
  here,
  hereName,
  matches,
  busy,
  choose,
}: {
  lists: ComputerProjectList[];
  live: boolean;
  /** Repositories saved on the computer this page shows. */
  here: Set<string>;
  hereName: string;
  matches(text: string): boolean;
  busy: boolean;
  choose(list: ComputerProjectList, project: OtherProject): void;
}) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => startTransition(() => tick(Date.now())), 60000);
    return () => clearInterval(timer);
  }, []);
  return lists.map((list) => {
    const reachable = list.id === 'local' || list.phase === 'connected';
    const others = sharedRepositories(lists.filter((l) => l.id !== list.id));
    // Every computer has a scratch of its own, so another one's says nothing here.
    const projects = (list.projects ?? []).filter((p) => p.id !== scratchProject);
    const shown = projects.filter((p) => matches(p.repo || p.name));
    const status = sectionStatus(list, live, now);
    return (
      <ViewTransition key={list.id} default="thread-move">
        <div
          className="project-match other-computer"
          hidden={!shown.length && (projects.length > 0 || !matches(''))}
        >
          <div>
            <h3>
              <Monitor size={14} />
              <span>{list.name}</span>
              {status && <small>{status}</small>}
            </h3>
            {projects.map((p) => {
              const key = repoKey(p.repo);
              const sameHere = !!key && here.has(key);
              const also = [...(sameHere ? [hereName] : []), ...others(p.repo)];
              // From a browser, only a project with a repository can come here.
              const usable = live ? reachable && !p.unavailable : !!p.repo;
              const action = live
                ? undefined
                : sameHere
                  ? 'Open here'
                  : p.repo
                    ? 'Clone here'
                    : 'Only on ' + list.name;
              const detail = [rowStatus(p, live, reachable), action, alsoOn(also)]
                .filter(Boolean)
                .join(' · ');
              return (
                <ViewTransition key={p.id} default="thread-move">
                  <div className="project-match" hidden={!matches(p.repo || p.name)}>
                    <div className="host-row">
                      <button
                        disabled={busy || !usable}
                        data-unavailable={!usable}
                        data-current={list.current && p.open}
                        onClick={() => choose(list, p)}
                        aria-label={(p.repo || p.name) + ' on ' + list.name}
                      >
                        {p.repo ? <GitFork size={16} /> : <Folder size={16} />}
                        <span>
                          <b>{p.repo || p.name}</b>
                          {detail && <small data-waiting={usable && !!p.waiting}>{detail}</small>}
                        </span>
                      </button>
                    </div>
                  </div>
                </ViewTransition>
              );
            })}
            {list.projects && !projects.length && <small className="other-empty">No saved projects.</small>}
          </div>
        </div>
      </ViewTransition>
    );
  });
}

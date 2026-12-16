import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { tabProject } from './api';
import type { HostProjects } from '../../../packages/contracts/src/host-projects';
import { readPreference, savePreference } from './browserPreference';
import type { ProjectThreads } from '../../../packages/contracts/src/projects.ts';

// A filter lasts until another project opens, which it would otherwise hide.
// Opening a thread from the filtered project keeps it.
export function projectFilter(saved: string, chosenIn: string | null, projects: ProjectThreads['projects']) {
  if (projects.length < 2 || !projects.some((p) => p.id === saved)) return '';
  const current = projects.find((p) => p.current)?.id;
  return saved === current || chosenIn === current ? saved : '';
}

export function useSidebarProjects(ready: boolean) {
  const [catalog, setCatalog] = useState<ProjectThreads | HostProjects>();
  const [choice, save] = useState(() => ({
    saved: readPreference('hive.projectFilter') ?? '',
    chosenIn: readPreference('hive.projectFilterOpen') ?? null,
  }));
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const desktop = window.hiveDesktop;
    if (desktop && !desktop.projectThreads) return;
    const version = ++request.current;
    let next: ProjectThreads | HostProjects;
    if (desktop) next = await desktop.projectThreads!();
    else {
      const response = await fetch(
        '/api/host-projects' + (tabProject ? '?project=' + encodeURIComponent(tabProject) : ''),
      );
      if (response.status === 404) {
        if (version === request.current) setCatalog(undefined);
        return;
      }
      if (!response.ok) return;
      next = await response.json();
    }
    if (version === request.current) startTransition(() => setCatalog(next));
  }, []);
  useEffect(() => {
    if (!ready && !window.hiveDesktop) return;
    const load = () => void refresh().catch(() => {}); // Keep the last usable list on a failed focus refresh.
    load();
    const visible = () => {
      if (!document.hidden) load();
    };
    const timer = window.hiveDesktop ? undefined : window.setInterval(visible, 15000);
    if (!window.hiveDesktop) document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', load);
      request.current++;
    };
  }, [refresh, ready]);
  useEffect(() => {
    const now = Date.now();
    const wakes =
      catalog?.threads.flatMap((t) => (t.snoozedUntil && t.snoozedUntil > now ? [t.snoozedUntil] : [])) ?? [];
    if (!wakes.length) return;
    const timer = setTimeout(
      () => startTransition(() => setCatalog({ ...catalog! })),
      Math.min(2147483647, Math.min(...wakes) - now + 1),
    );
    return () => clearTimeout(timer);
  }, [catalog]);
  const projects = catalog?.projects ?? [];
  const filter = projectFilter(choice.saved, choice.chosenIn, projects);
  function choose(id: string) {
    const chosenIn = projects.find((p) => p.current)?.id ?? '';
    savePreference('hive.projectFilter', id);
    savePreference('hive.projectFilterOpen', chosenIn);
    startTransition(() => save({ saved: id, chosenIn }));
  }
  return {
    host: catalog && 'machine' in catalog ? catalog : undefined,
    catalog,
    projects,
    filter,
    choose,
    refresh,
  };
}

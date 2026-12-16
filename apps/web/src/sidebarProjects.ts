import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectThreads } from '../../../packages/contracts/src/projects.ts';

// A filter lasts until another project opens, which it would otherwise hide.
// Opening a thread from the filtered project keeps it.
export function projectFilter(saved: string, chosenIn: string | null, projects: ProjectThreads['projects']) {
  if (projects.length < 2 || !projects.some((p) => p.id === saved)) return '';
  const current = projects.find((p) => p.current)?.id;
  return saved === current || chosenIn === current ? saved : '';
}

export function useSidebarProjects() {
  const [catalog, setCatalog] = useState<ProjectThreads>();
  const [saved, save] = useState(() => localStorage.getItem('hive.projectFilter') ?? '');
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const desktop = window.hiveDesktop;
    if (!desktop?.projectThreads) return;
    const version = ++request.current;
    const next = await desktop.projectThreads();
    if (version === request.current) startTransition(() => setCatalog(next));
  }, []);
  useEffect(() => {
    const load = () => void refresh().catch(() => {}); // Keep the last usable list on a failed focus refresh.
    load();
    window.addEventListener('focus', load);
    return () => {
      window.removeEventListener('focus', load);
      request.current++;
    };
  }, [refresh]);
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
  const filter = projectFilter(saved, localStorage.getItem('hive.projectFilterOpen'), projects);
  function choose(id: string) {
    localStorage.setItem('hive.projectFilter', id);
    localStorage.setItem('hive.projectFilterOpen', projects.find((p) => p.current)?.id ?? '');
    startTransition(() => save(id));
  }
  return { catalog, projects, filter, choose, refresh };
}

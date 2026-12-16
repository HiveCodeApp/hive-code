import { hostProjectId, projectRequestPath } from '../../../packages/contracts/src/host-projects';

// Only the local desktop can use the PC's project and folder bridge.
export const projectDesktop =
  typeof window === 'undefined' || (window.hiveDesktop?.computer && window.hiveDesktop.computer !== 'local')
    ? undefined
    : window.hiveDesktop;

// Pin requests to this document. Even a late response during navigation belongs
// to the project that started it. Desktop windows have their own service.
export const tabProject =
  typeof window === 'undefined' || projectDesktop
    ? null
    : new URLSearchParams(window.location.search).get('project');
export function apiPath(path: string) {
  if (
    tabProject === null ||
    path === '/api/unlock' ||
    path.startsWith('/api/library/copy/') ||
    path.startsWith('/api/phone/') ||
    path.split('?')[0] === '/api/host-projects'
  )
    return path;
  // An invalid bookmark must never silently write to the default project.
  return projectRequestPath(hostProjectId.safeParse(tabProject).success ? tabProject : 'invalid', path);
}
export function visitProject(id?: string, thread = '') {
  const url = new URL(location.href);
  if (id) url.searchParams.set('project', hostProjectId.parse(id));
  else url.searchParams.delete('project');
  url.hash = thread;
  if (url.href === location.href) return location.reload();
  fadePage();
  location.assign(url);
}
export function fadePage() {
  if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    // Let the outgoing tab fade while the next document starts loading.
    // A cancelled navigation or a bfcache restore must leave it usable.
    for (const el of document.querySelectorAll('.app,.account-screen,dialog[open]')) {
      el.animate([{ opacity: 1 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], {
        duration: 360,
        easing: 'ease-out',
      });
    }
  }
}

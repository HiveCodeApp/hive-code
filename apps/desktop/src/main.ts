import { arcadePointerLock } from './arcade-input.ts';
import { openExternalLink } from './link-panel.ts';
import { Projects, ProjectError } from './projects.ts';
import type { ProjectRequest, ProjectSuggestion } from '../../../packages/contracts/src/projects.ts';
import { extensionExport } from '../../../packages/extensions/src/api.ts';
import { background } from './background.ts';
import { clearedLookKeys, lookKeys, lookMark } from './look.ts';
import { desktopLeave } from './leave.ts';
import { contextMenu } from './text-menu.ts';
import { arcadeWindow } from './arcade.ts';
import { checkArcade } from './arcade-check.ts';
import { checkTerminal } from './terminal-check.ts';
import { windowControls } from './window-controls.ts';
import { workspaces } from './workspaces.ts';
import { pageCover } from './page-cover.ts';
import { terminalDock } from './terminal.ts';
import { isShortcut, shortcutStart } from '../../../packages/contracts/src/shortcut-keys.ts';
import { download, latest, openUrl } from './feed.ts';
import { prepareInstall } from './install.ts';
import { microphonePermission } from './microphone.ts';
import { Updater } from './updater.ts';
import { updateProviders } from './providerUpdates.ts';
import { ask, readJson } from './gateway.ts';
import { openComputers, type ComputerLinks } from './computers.ts';
import { computerProjects } from './computer-projects.ts';
import { sshConsole, word } from './ssh.ts';
import { inspect, installer, tunnelSide } from './server-service.ts';
import { librarySync } from '../../server/src/library-sync.ts';
import type { LibrarySide } from '../../server/src/library-side.ts';
import type { ConsoleCommand } from '../../../packages/contracts/src/console-command.ts';
import { hostProjectId, projectRequestPath } from '../../../packages/contracts/src/host-projects.ts';
import {
  hostCapacity,
  placementIdentities,
  startRequest,
  type HostCapacity,
  type StartReply,
  type StartRequest,
} from '../../../packages/contracts/src/placement.ts';
import { z } from 'zod';
import { forgetMoveRequest, moveRequest } from '../../../packages/contracts/src/moves.ts';
import { MoveProblem, openMoves, type Moves } from './moves.ts';
import { relayAgents } from './agent-relay.ts';
import { scratchProject } from '../../../packages/contracts/src/projects.ts';
import { deliverPlacedChat, placeChat, placementScope } from './placement.ts';
import { shellEnvironment, projectShell } from './terminal-runtime.ts';
import { api, build } from '../../server/src/host-info.ts';
import {
  computerRequest,
  thisComputer,
  type ComputerReply,
} from '../../../packages/contracts/src/computers.ts';
import { restoreThread, restoreWindow, updatePage } from './updateWindow.ts';
import {
  app,
  powerMonitor,
  safeStorage,
  type IpcMainInvokeEvent,
  BrowserWindow,
  dialog,
  Tray,
  Notification,
  ipcMain,
  clipboard,
  Menu,
  net,
  session,
  shell,
} from 'electron';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { hostname, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '../../server/src/server.ts';
import { openHome, turnLimit, type Project } from '../../server/src/runtime.ts';
import { basicInventory } from '../../../packages/worker/src/inventory.ts';
import { installed } from '../../server/src/tools.ts';

declare const __HIVE_BUILD__: number;
declare const __HIVE_PREVIEW__: boolean;
let updater: Updater | undefined;
const backgroundColor = (dark: boolean) => (dark ? '#151619' : '#fffefa');
const smoke = process.argv.includes('--hive-smoke');
const updating = process.argv.includes('--hive-update-window');
const folder = fileURLToPath(new URL('.', import.meta.url));
if (smoke) {
  const temp = mkdtempSync(join(process.env.HIVE_SMOKE_ROOT || tmpdir(), 'hive-package-'));
  app.setPath('userData', temp);
  process.env.HIVE_HOME = join(temp, 'state');
  delete process.env.HIVE_PROJECT;
  app.disableHardwareAcceleration();
}
if (updating) {
  // This copy never opens the workspace, a provider, or the active Chromium profile.
  app.setPath('userData', mkdtempSync(join(process.resourcesPath, 'profile-')));
  if (process.env.HIVE_PATCH_TEST === 'yes') app.disableHardwareAcceleration();
}
app.setName('Hive');
app.setAppUserModelId('com.hive.desktop');
let projects: Projects | undefined;
let current = '';
let home: ReturnType<typeof openHome> | undefined;
let service: Awaited<ReturnType<typeof serve>> | undefined;
let win: BrowserWindow | undefined;
let pages: ReturnType<typeof workspaces> | undefined;
const active = () => pages?.active() ?? win!.webContents;
// An older project open may return after a later machine choice.
let navigation = 0;
let dock: ReturnType<typeof terminalDock> | undefined;
let arcade: ReturnType<typeof arcadeWindow> | undefined;
let preferences: ReturnType<typeof background> | undefined;
let computers: ComputerLinks | undefined;
let moves: Moves | undefined;
let agents: ReturnType<typeof relayAgents> | undefined;
let projectLists: ReturnType<typeof computerProjects> | undefined;
/** Holds the old page over the window while another computer or project loads. */
let cover: ReturnType<typeof pageCover> | undefined;
const covered = <T>(change: () => Promise<T>) => (cover ? cover.during(change) : change());
let reportTimer: ReturnType<typeof setTimeout> | undefined;
/** Soon leaves every connected computer a fresh copy of the others' projects. */
function reportSoon() {
  clearTimeout(reportTimer);
  reportTimer = setTimeout(() => void projectLists?.report().catch(() => {}), 2000);
  reportTimer.unref();
}
/** Every computer, with the chats on their way between them. */
function computerList(id: string) {
  const list = computers!.list();
  for (const computer of list.computers) computer.current = computer.id === id;
  const moving = moves?.list() ?? [];
  return moving.length ? { ...list, moves: moving } : list;
}
const computersChanged = () => {
  if (!win || win.isDestroyed() || quitting || !computers || !pages) return;
  for (const id of [thisComputer, pages.server]) {
    const page = id && pages.page(id);
    if (page && !page.isDestroyed() && !page.isCrashed() && allowed(page.getURL()))
      page.send('hive:computers-changed', computerList(id));
  }
  // Prime only one connected server. Do not open projects or ask for a
  // connection on the owner's behalf.
  if (!service || pages.server || !win.isVisible() || switching || away()) return;
  const target = computers.list().computers.find((c) => c.id !== thisComputer && c.phase === 'connected');
  const origin = target && computers.origin(target.id);
  if (target && origin) {
    const page = pages.ensure(target.id);
    void page.loadURL(origin + '/').catch(() => {
      if (pages?.page(target.id) === page && active() !== page && !page.isLoading()) pages.remove();
    });
  }
};
/** The session of this app's own window, for This PC and every gateway. */
let windowSession = '';
/** The owner clicked or typed, so Hive no longer changes computers by itself. */
let touched = false;
const originOf = (url: string) => url.split('/').slice(0, 3).join('/');
const isLocal = (url: string) => !!service && originOf(url) === service.origin;
/** Pages of this app: This PC's service, or a gateway to another computer. */
const allowed = (url: string) => isLocal(url) || !!computers?.owner(originOf(url));
/** The window shows another computer, where this PC's project doesn't matter. */
const away = () => !!computers && computers.current !== thisComputer;
let tray: Tray | undefined;
let alert: Notification | undefined;
const localLeave = desktopLeave();
const remoteLeave = desktopLeave();
const canInstall = () => localLeave.canInstall(!!dock?.busy()) && remoteLeave.canInstall(false);
let draftRevision = 0;
function restore() {
  if (win?.isMinimized()) win.restore();
  win?.show();
  win?.focus();
}
function stopTray() {
  tray?.destroy();
  tray = undefined;
}
function startTray() {
  if (tray) return;
  const icon = new Tray(join(folder, 'icon.ico'));
  try {
    icon.setToolTip('Hive');
    icon.on('click', restore);
    icon.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Hive', click: restore },
        { type: 'separator' },
        {
          label: 'Quit Hive',
          click: requestQuit,
        },
      ]),
    );
    tray = icon;
  } catch (e) {
    icon.destroy();
    throw e;
  }
}
function observe() {
  if (!win || !service || !preferences || quitting || switching) return;
  const focused = win.isVisible() && win.isFocused();
  preferences.observe(service.threads(), focused && !away());
  for (const { id, phase, current, waiting } of computers?.list().computers ?? [])
    if (id !== thisComputer && phase === 'connected') preferences.elsewhere(id, waiting, focused && current);
}
async function disposeDesktop() {
  arcade?.close();
  alert?.close();
  stopTray();
  await dock?.close();
}

async function showUpdateWindow() {
  const previous = restoreWindow(process.env.HIVE_PATCH_WINDOW);
  if (!previous || !process.connected) return app.exit(1);
  process.once('disconnect', () => app.exit());
  await app.whenReady();
  const testing = process.env.HIVE_PATCH_TEST === 'yes';
  const { x, y, width, height } = previous.normal ?? previous;
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: 'Hive',
    show: false,
    icon: join(folder, 'icon.png'),
    backgroundColor: backgroundColor(previous.dark),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const } : {}),
    skipTaskbar: testing,
    opacity: testing ? 0 : 1,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.on('close', (e) => e.preventDefault());
  const painted = new Promise<void>((resolve) => win!.once('ready-to-show', () => resolve()));
  if (process.platform === 'win32') await windowControls(win, folder, previous.dark);
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(updatePage(previous.dark)));
  await painted;
  if (previous.maximized) win.maximize();
  if (testing) win.showInactive();
  else win.show();
  await signalVisible(win);
}
async function signalVisible(window: BrowserWindow) {
  // Keep the outgoing window until the incoming one has actually painted.
  await active().executeJavaScript(
    'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))',
  );
  if (!window.isVisible()) throw Error('Hive window is not visible');
  if (process.connected) process.send?.('hive-visible');
}
let switching = false,
  quitting = false;
const fail = (message: string) => {
  if (!smoke) dialog.showErrorBox('Hive couldn’t start', message);
  else console.error(message);
  app.exit(1);
};
async function quit(code = 0) {
  if (quitting || updater?.status().phase === 'installing') return;
  quitting = true;
  await updater?.close();
  try {
    await disposeDesktop();
    await moves?.close();
    await agents?.close();
    await computers?.close();
    await service?.close();
    projects?.close();
    home?.close();
  } finally {
    app.exit(code);
  }
}
function confirmLeave(folder?: string, scope: 'all' | 'remote' | 'local' | 'reload' = 'all') {
  const page =
    scope === 'remote' || (scope === 'all' && !remoteLeave.canInstall(false)) ? remoteLeave : localLeave;
  const question = page.question(
    scope === 'all' && !!service?.hasWork(),
    (scope === 'local' || scope === 'all') && !!dock?.busy(),
    folder,
  );
  if (!win || !question) return true;
  if (!win.isVisible() || win.isMinimized()) restore();
  return dialog.showMessageBoxSync(win, question) === 1;
}
function requestQuit() {
  if (!quitting && updater?.status().phase !== 'installing' && confirmLeave()) void quit();
}
// Windows and macOS seal saved keys for the signed-in user. On Linux the same call
// can quietly fall back to a fixed password, so Hive keeps its private file there.
function keyProtector() {
  if (smoke || process.platform === 'linux' || !safeStorage.isEncryptionAvailable()) return;
  return {
    protect: (text: string) => safeStorage.encryptString(text),
    unprotect: (data: Buffer) => safeStorage.decryptString(data),
  };
}
async function launch(project: Project, scrollTop?: number, thread?: string, hidden = false) {
  if (!win) throw Error('Window not ready');
  try {
    if (!service?.projectOpen(project.db) && !service?.projectOpen(home!.project().db))
      projects?.moveChats(project);
  } catch {
    dialog.showErrorBox(
      'Chat move postponed',
      'Hive kept the original chats in scratch. Reopen the project to try again.',
    );
  }
  if (service) await service.selectDesktopProject(project);
  const local = service ?? (await startLocalService(project));
  service = local;
  preferences?.reset();
  preferences?.observe(local.threads(), true);
  current = project.cwd;
  reportSoon();
  await showLocalProject(local, scrollTop, thread, hidden);
}
function startLocalService(project: Project) {
  return serve({
    ...project,
    port: smoke ? 0 : 4318,
    desktopUse: () => ({ onBattery: powerMonitor.isOnBatteryPower() }),
    limit: turnLimit(),
    available: smoke ? ['demo'] : installed(),
    // The disposable patch check and the real launch run back to back. Only
    // the real workspace needs a PowerShell scan. Keep full discovery in CI.
    discover: smoke && process.env.HIVE_SMOKE_ROOT ? async () => basicInventory() : undefined,
    accountRoot: smoke ? undefined : home!.root,
    protector: keyProtector(),
    desktopLogin: dock
      ? async (spec) => {
          if (switching || quitting || updater?.busy || !dock) throw Error('Terminal unavailable');
          await dock.login(spec);
        }
      : undefined,
    webRoot: join(folder, 'web'),
  });
}
async function showLocalProject(
  local: Awaited<ReturnType<typeof serve>>,
  scrollTop?: number,
  thread?: string,
  hidden = false,
) {
  if (!win) throw Error('Window not ready');
  // The server issues a session directly to this isolated desktop session. No reusable key in the renderer.
  await win.webContents.session.cookies.set({
    url: local.origin + '/api/',
    path: '/api',
    name: 'hive',
    value: (windowSession = local.createSession()),
    httpOnly: true,
    sameSite: 'strict',
  });
  const selected = thread ?? process.env.HIVE_RESTORE_THREAD;
  delete process.env.HIVE_RESTORE_THREAD;
  await saveLook(active());
  await openPage(win.webContents, local.origin + (hidden ? '/' : restoreThread(selected, scrollTop)));
  if (!hidden) activate(thisComputer);
}
/** This PC's chats. Read the current service each time. */
const ownLibrary: LibrarySide = {
  request: (...request) =>
    service?.library
      ? service.library.side.request(...request)
      : Promise.reject(Error('No project is open on this PC.')),
};
/** Keeps copies current with each connected computer. */
const syncs = new Map<string, ReturnType<typeof librarySync>>();
function activate(id: string, project?: string) {
  if (active() !== pages!.page(id)) arcade?.close();
  pages!.show(id);
  dock?.use(id);
  dock?.layout();
  computers?.show(id, project);
}

// A live workspace already has the authenticated snapshot, editor and event stream.
// Ask it to select the chat in place, including when the host's default route
// and an explicit project link refer to the same project.
async function resume(ticket: number, id: string, project?: string, thread?: string) {
  const page = pages?.page(id);
  const source = active();
  if (!page || page === source || page.isDestroyed() || page.isCrashed() || page.isLoading()) return false;
  const url = page.getURL();
  if (id === thisComputer ? !isLocal(url) : computers?.owner(originOf(url)) !== id) return false;
  const look = await saveLook(source);
  if (ticket !== navigation || page.isDestroyed() || active() !== source) return false;
  const detail = { project: id === thisComputer ? undefined : project, thread, look: look ?? {} };
  const ready = await Promise.race([
    page
      .executeJavaScript(
        `!window.dispatchEvent(new CustomEvent('hive-resume', {cancelable:true, detail:${JSON.stringify(detail)}}))`,
      )
      .catch(() => false),
    delay(500, false),
  ]);
  if (
    !ready ||
    navigation !== ticket ||
    switching ||
    page.isDestroyed() ||
    pages?.page(id) !== page ||
    active() !== source ||
    quitting
  )
    return false;
  activate(id, new URL(url).searchParams.get('project') ?? undefined);
  return true;
}

async function visit(
  id: string,
  project?: string,
  thread?: string,
  scrollTop?: number,
  ticket = ++navigation,
) {
  const origin = computers?.origin(id);
  if (!win || !computers || !origin) throw Error('Unknown computer');
  await covered(async () => {
    await saveLook(active());
    if (ticket !== navigation || switching || quitting || computers?.origin(id) !== origin) return;
    const page = pages!.ensure(id);
    remoteLeave.replacedProject();
    activate(id, project);
    await openPage(
      page,
      origin + '/' + (project ? '?project=' + project : '') + restoreThread(thread, scrollTop).slice(1),
    );
  });
}
async function openComputer(id: string, project?: string, thread?: string): Promise<ComputerReply> {
  if (!win || !computers || !service || switching || quitting)
    return { ok: false, reason: 'Wait for the current change to finish.' };
  if (updater?.busy) return { ok: false, reason: 'Wait for the update to finish before switching.' };
  const ticket = ++navigation;
  const outdated = () => navigation !== ticket || switching || quitting;
  const cancelled = { ok: false, reason: 'Project switch cancelled.' } as const;
  if (id !== thisComputer) {
    const computer = computers.list().computers.find((c) => c.id === id);
    if (computer?.phase !== 'connected')
      return { ok: false, reason: computer?.detail ?? 'This computer isn’t connected yet.' };
    if (await resume(ticket, id, project, thread)) return { ok: true };
    if (outdated()) return cancelled;
    if (project) {
      // A closed project there would only show that it is unavailable.
      const opened = await askComputer(
        id,
        'POST',
        '/api/host-projects',
        { kind: 'open', id: project },
        60000,
      ).catch(() => undefined);
      if (opened?.status !== 200 || (opened.body as { id?: unknown } | undefined)?.id !== project)
        return {
          ok: false,
          reason: typeof opened?.body === 'string' ? opened.body : 'The project couldn’t be opened there.',
        };
    }
    if (outdated() || !confirmLeave(undefined, 'remote')) return cancelled;
    await visit(id, project, thread, undefined, ticket);
    return { ok: true };
  }
  const here = project && projects?.currentId(current);
  const saved = project && projects?.shared().find((p) => p.id === project);
  if (project && !saved) return { ok: false, reason: 'This project is no longer on this PC.' };
  if (saved && saved.id !== here) {
    const reason = await openProject(
      saved.id === scratchProject
        ? { kind: 'scratch', thread }
        : { kind: 'saved', id: saved.id + '.sqlite', thread },
    );
    if (typeof reason === 'string') return { ok: false, reason };
    if (!service || projects?.currentId(current) !== saved.id)
      return { ok: false, reason: 'Project switch cancelled.' };
    if (!reason) dock?.use(thisComputer);
    return { ok: true };
  }
  if (await resume(ticket, id, project, thread)) return { ok: true };
  if (outdated() || !confirmLeave(undefined, 'reload')) return cancelled;
  const origin = service.origin;
  await covered(async () => {
    await saveLook(active());
    if (outdated()) return;
    localLeave.replacedProject();
    await openPage(win!.webContents, origin + (restoreThread(thread) || '/'));
    activate(thisComputer);
  });
  return { ok: true };
}
/** One request to a computer's service, with a JSON answer. */
async function askComputer(
  id: string,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  limit: number | AbortSignal = 15000,
) {
  const at =
    id === thisComputer
      ? service && {
          port: Number(new URL(service.origin).port),
          origin: service.origin,
          session: windowSession,
        }
      : computers?.upstream(id);
  if (!at) return;
  const answer = await ask(at, method, path, {
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: typeof limit === 'number' ? AbortSignal.timeout(limit) : limit,
  });
  return { status: answer.status, body: await readJson(answer) };
}
async function capacityOf(id: string): Promise<HostCapacity | undefined> {
  if (id !== thisComputer) {
    // An answer that takes longer says enough about starting work there.
    const answer = await askComputer(id, 'GET', '/api/placement', undefined, 4000).catch(() => undefined);
    return answer?.status === 200 ? hostCapacity.parse(answer.body) : undefined;
  }
  if (!service || !projects) return;
  return { ...service.capacity(), projects: projects.shared(service.library?.shared) };
}
const nameOf = (id: string) => computers?.list().computers.find((c) => c.id === id)?.name ?? '';
/** Copies a project from GitHub to a computer that doesn't have it. */
async function cloneOn(id: string, repo: string) {
  if (id === thisComputer) throw new MoveProblem('Open ' + repo + ' on this PC first, then try again.');
  const made = await askComputer(id, 'POST', '/api/host-projects', { kind: 'clone', repo }, 310000).catch(
    () => undefined,
  );
  const project = hostProjectId.safeParse((made?.body as { id?: unknown } | undefined)?.id);
  if (made?.status !== 200 || !project.success)
    throw new MoveProblem(
      nameOf(id) +
        ' couldn’t copy this project from GitHub. Sign in to GitHub there, or open the project there.',
    );
  return project.data;
}
/** The same project on another computer, opened there. */
async function projectOn(id: string, project: { id: string; name: string; repo?: string }) {
  const there = await capacityOf(id).catch(() => undefined);
  if (!there) throw new MoveProblem(nameOf(id) + ' isn’t connected.');
  const matches = there.projects.filter((p) =>
    project.id === scratchProject
      ? p.id === scratchProject
      : p.repo && p.repo.toLowerCase() === project.repo?.toLowerCase(),
  );
  if (matches.length > 1) throw new MoveProblem('More than one project uses this repository there.');
  const found = matches[0]?.id;
  if (!found && !project.repo)
    throw new MoveProblem(
      `${project.name} has no GitHub repository, so ${nameOf(id)} can’t get a copy of it.`,
    );
  const target = found ?? (await cloneOn(id, project.repo!));
  if (id === thisComputer) {
    if (projects?.currentId(current) !== target) {
      const opened = await openComputer(thisComputer, target);
      if (!opened.ok) throw new MoveProblem(opened.reason);
    }
    if (!service || projects?.currentId(current) !== target)
      throw new MoveProblem('The destination project changed. Check it and try again.');
  } else {
    const opened = await askComputer(id, 'POST', '/api/host-projects', { kind: 'open', id: target }, 60000);
    if (opened?.status !== 200 || (opened.body as { id?: unknown } | undefined)?.id !== target)
      throw new MoveProblem(
        typeof opened?.body === 'string' ? opened.body : 'The project couldn’t be opened there.',
      );
  }
  return target;
}
/**
 * The project on this PC for an agent that a lead on another computer sends here. It
 * never changes what the window shows, so the project has to be open already.
 */
async function openHere(project: { id: string; name: string; repo?: string }) {
  const here = await capacityOf(thisComputer);
  const found = here?.projects.find((p) =>
    project.id === scratchProject
      ? p.id === scratchProject
      : p.repo && p.repo.toLowerCase() === project.repo?.toLowerCase(),
  );
  if (!found || projects?.currentId(current) !== found.id)
    throw new MoveProblem(`Open ${project.name} on this PC to run its agents here.`);
  return found.id;
}
/** What the window showed when the owner asked for a move, by chat. */
const followed = new Map<string, string>();
async function finishMove(move: { thread: string; to: string; project: string }) {
  const asked = followed.get(move.thread);
  followed.delete(move.thread);
  for (const sync of syncs.values()) sync.poke();
  const url = win && !win.isDestroyed() ? active().getURL() : undefined;
  // Follow the chat only when the owner is still looking at it, or asked for it here and waited.
  const shown = url?.includes('#' + move.thread);
  if (shown || (url && url === asked && computers?.current === move.to))
    await openComputer(move.to, move.project, move.thread).catch(() => {});
}
async function startChat(request: StartRequest, page: string): Promise<StartReply> {
  const { key, source, permission, project } = request;
  const refuse = (reason: string) => ({ key, ok: false as const, reason });
  const changed = () =>
    refuse('The project, account or permissions changed. Review the draft before sending.');
  const url = new URL(page);
  const route = url.searchParams.get('project') ?? undefined;
  const local = source === thisComputer;
  const original = service;
  const revision = draftRevision;
  const currentPage = () =>
    !switching &&
    !quitting &&
    !updater?.busy &&
    win &&
    !win.isDestroyed() &&
    active().getURL() === page &&
    draftRevision === revision &&
    computers?.current === source &&
    (local
      ? isLocal(page) && original === service && projects?.currentId(current) === project.id
      : computers.owner(url.origin) === source);
  if (!computers || !currentPage() || (route && route !== project.id)) return changed();
  const list = computers.list();
  const known = (id: string, host?: string) =>
    request.destinations.some((d) => d.computer === id && d.host === host);
  const candidates = await Promise.all(
    list.computers.map(async ({ id, name, phase, host }) => ({
      id,
      name,
      capacity:
        phase === 'connected' && (id === source || known(id, host))
          ? await capacityOf(id).catch(() => undefined)
          : undefined,
    })),
  );
  const sourceIsCurrent = async () => {
    if (!currentPage()) return false;
    const answer = await askComputer(source, 'GET', projectRequestPath(route, '/api/state'));
    return (
      answer?.status === 200 &&
      placementScope(answer.body, { ...request, catalogProject: local ? undefined : project.id }) ===
        request.scope &&
      currentPage()
    );
  };
  const place = placeChat(request, source, list.preferred, candidates);
  if ('refused' in place) return refuse(place.refused);
  if (!(await sourceIsCurrent())) return changed();
  if (place.id === source) {
    if (place.project !== project.id) return changed();
    return { key, ok: true, here: true, why: place.why };
  }
  const { id, command } = place;
  const toLocal = id === thisComputer;
  const upstream = computers.upstream(id);
  const sameHost = () =>
    known(id, computers?.list().computers.find((c) => c.id === id)?.host) &&
    (toLocal || (!!upstream && upstream === computers?.upstream(id)));
  if (!sameHost()) return changed();
  let target: string;
  try {
    target = typeof place.project === 'string' ? place.project : await cloneOn(id, place.project.clone);
  } catch (error) {
    return refuse((error as Error).message);
  }
  if (!hostProjectId.safeParse(target).success || !currentPage() || !sameHost()) return changed();
  if (toLocal) {
    // Keep the originating page open until its composer has the receipt.
    if (projects?.currentId(current) !== target) {
      const opened = await openProject(
        target === scratchProject ? { kind: 'scratch' } : { kind: 'saved', id: target + '.sqlite' },
        true,
      );
      if (typeof opened === 'string') return refuse(opened);
    }
    // Cancelling a native switch returns no error, just like a successful switch.
    if (!service || projects?.currentId(current) !== target) return refuse('Project switch cancelled.');
  } else {
    const opened = await askComputer(id, 'POST', '/api/host-projects', { kind: 'open', id: target }, 60000);
    if (opened?.status !== 200 || (opened.body as { id?: unknown } | undefined)?.id !== target)
      return refuse('Could not confirm the project on the other computer.');
  }
  if (!currentPage()) return changed();
  // Recheck both catalogs after a slow clone or switch. Neither a new private
  // project setting nor another checkout with the same repository may be ignored.
  const [from, to] = await Promise.all([capacityOf(source), capacityOf(id)]);
  if (!from || !to) return changed();
  const confirmed = placeChat({ ...request, computer: id }, source, id, [
    { id: source, name: nameOf(source), capacity: from },
    { id, name: nameOf(id), capacity: to },
  ]);
  if (
    'refused' in confirmed ||
    confirmed.project !== target ||
    JSON.stringify(confirmed.command) !== JSON.stringify(command) ||
    !(await sourceIsCurrent())
  )
    return changed();
  const catalogProject = toLocal ? undefined : target;
  const accounts = placementIdentities(command, to.accounts);
  const destination = service;
  const answer = await askComputer(id, 'GET', projectRequestPath(catalogProject, '/api/state'));
  if (answer?.status !== 200 || !accounts || !currentPage() || !sameHost()) return changed();
  if (toLocal && (destination !== service || projects?.currentId(current) !== target)) return changed();
  const scope = placementScope(answer.body, { catalogProject, command, permission, accounts });
  if (!scope) return changed();
  const sent = await deliverPlacedChat(
    { key, command, scope, permission },
    catalogProject,
    async (path, body) =>
      sameHost() && (!toLocal || service === destination)
        ? askComputer(id, 'POST', path, body, 60000)
        : undefined,
  );
  if ('reason' in sent) return { ok: false, key, ...sent };
  return { ok: true, key, here: false, computer: id, project: target, thread: sent.thread, why: place.why };
}
/** A shell in the open project on another computer, over the same confirmed connection. */
async function remoteShell(): Promise<ConsoleCommand> {
  const id = computers!.current;
  const ssh = computers!.ssh(id);
  const upstream = computers!.upstream(id);
  const name = computers!.list().computers.find((c) => c.id === id)?.name ?? '';
  if (!ssh) throw Error('Unknown computer');
  const project = new URL(active().getURL()).searchParams.get('project');
  let cwd: string | undefined;
  if (upstream) {
    const answer = await ask(upstream, 'GET', projectRequestPath(project ?? undefined, '/api/folder'));
    const body = await readJson(answer).catch(() => undefined);
    if (body && typeof body === 'object' && 'cwd' in body && typeof body.cwd === 'string') cwd = body.cwd;
  }
  // A missing folder still leaves a useful shell in the home folder.
  const script = (cwd ? 'cd -- ' + word(cwd) + ' 2>/dev/null; ' : '') + 'exec "${SHELL:-/bin/sh}" -l';
  return {
    ...sshConsole(ssh, 'sh -c ' + word(script)),
    title: name + (cwd ? ' · Project folder' : ''),
    cwd: app.getPath('home'),
    env: shellEnvironment(),
  };
}
async function remoteSignIn(id: string, account: string): Promise<ComputerReply> {
  const ssh = computers?.ssh(id);
  const upstream = computers?.upstream(id);
  if (!ssh || !upstream || !dock) return { ok: false, reason: 'Connect to this computer first.' };
  const answer = await ask(upstream, 'POST', '/api/accounts', {
    body: JSON.stringify({ kind: 'instructions', id: account }),
  });
  const command = await readJson(answer).catch(() => undefined);
  if (answer.status !== 200 || typeof command !== 'string')
    return { ok: false, reason: 'This account can’t sign in now. Check that nothing is using it.' };
  // The login shell finds the same claude and codex as the owner's own terminal.
  await dock.login({
    ...sshConsole(ssh, 'exec "${SHELL:-/bin/sh}" -lc ' + word(command)),
    title: 'Sign in on ' + (computers!.list().computers.find((c) => c.id === id)?.name ?? ''),
    cwd: app.getPath('home'),
    env: shellEnvironment(),
  });
  return { ok: true };
}
const lookFile = () => join(home!.root, 'look.json');
const lookOf = z.record(z.string(), z.string().max(8000));
function storedLook() {
  try {
    const stored = lookOf.parse(JSON.parse(readFileSync(lookFile(), 'utf8')));
    const look = Object.fromEntries(Object.entries(stored).filter(([key]) => lookKeys.includes(key)));
    return { look, current: lookMark in stored };
  } catch {
    return { look: {}, current: false };
  }
}
const readLook = () => storedLook().look;
/** Keeps the saved look in step with the page the owner is using. `current` says these values
    are known to be the owner's latest, which only This PC's page can vouch for after an update. */
function writeLook(values: unknown, current: boolean) {
  const parsed = lookOf.safeParse(values);
  if (!parsed.success) return;
  const look = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => lookKeys.includes(key)));
  const stored = storedLook();
  const mark = current || stored.current;
  if (mark !== stored.current || JSON.stringify(look) !== JSON.stringify(stored.look))
    writeFileSync(lookFile(), JSON.stringify(mark ? { ...look, [lookMark]: '1' } : look), { mode: 0o600 });
  return look;
}
async function saveLook(page: Electron.WebContents) {
  if (smoke || !allowed(page.getURL())) return;
  const read = page.executeJavaScript(
    `Object.fromEntries(${JSON.stringify(lookKeys)}.map(k=>[k,localStorage.getItem(k)??(${JSON.stringify(clearedLookKeys)}.includes(k)?'':null)]).filter(e=>e[1]!==null))`,
  );
  return writeLook(await Promise.race([read.catch(() => undefined), delay(500)]), isLocal(page.getURL()));
}
// Projects share one address. A URL that differs only by its thread would stay
// on the previous project's page, so load that page again from the new service.
async function openPage(page: Electron.WebContents, url: string) {
  const same = url.includes('#') && page.getURL().split('#')[0] === url.split('#')[0];
  await page.loadURL(url);
  if (!same) return;
  await new Promise<void>((resolve, reject) => {
    const loaded = () => {
      page.off('did-fail-load', failed);
      resolve();
    };
    const failed = () => {
      page.off('did-finish-load', loaded);
      reject(Error('Could not load the project'));
    };
    page.once('did-finish-load', loaded);
    page.once('did-fail-load', failed);
    page.reload();
  });
}
async function openProject(request: ProjectRequest, hidden = false, moveChat?: string) {
  if (switching) return 'Another project is still opening. Wait for it to finish and try again.';
  if (!win || !home || !projects || quitting) return;
  if (updater?.busy) return 'Wait for the update to finish before switching projects.';
  navigation++;
  switching = true;
  let slow: ReturnType<typeof setTimeout> | undefined;
  let retired = false;
  const previous = current;
  try {
    const revision = draftRevision;
    if (
      moveChat !== undefined &&
      (request.kind !== 'create' ||
        current !== home.scratch ||
        typeof moveChat !== 'string' ||
        !service?.threads().some((t) => t.id === moveChat && !t.parent))
    )
      return 'Choose a Scratch conversation.';
    const interrupted = 'The draft changed. Review it before switching projects.';
    const project = await projects.resolve(request, async (repo, create) => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
        title: repo
          ? 'Where should Hive create the ' + repo.split('/')[1] + ' folder?'
          : create
            ? 'Choose a parent folder for ' + create
            : 'Select the project folder that contains your files',
        buttonLabel: repo ? 'Clone here' : create ? 'Create ' + create : 'Open folder',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (!canceled && !quitting) return filePaths[0];
    });
    if (!project || quitting) return;
    if (!hidden && (request.kind === 'folder' || request.kind === 'local'))
      win.webContents.send('hive:folder-ready', basename(project.cwd));
    if (draftRevision !== revision) return interrupted;
    if (project.cwd !== current && !confirmLeave(request.kind === 'local' ? project.cwd : undefined, 'local'))
      return;
    await projects.remember(project);
    if (project.cwd === current) return { current: true } as const;
    if (quitting) return;
    if (draftRevision !== revision) return interrupted;
    const change = async () => {
      arcade?.close();
      if (dock) {
        const closed = await Promise.race([dock.close(thisComputer).then(() => true), delay(10000, false)]);
        if (!closed) return 'The terminal is still closing. Wait a moment and try opening the folder again.';
      }
      if (draftRevision !== revision) return interrupted;
      if (moveChat) {
        const reason = await service!.moveThread(moveChat, project);
        if (reason) return 'Project created. ' + reason;
      }
      alert?.close();
      // Retire the document before the same address points to another workspace.
      await win!.webContents.loadURL('about:blank');
      retired = true;
      // Legacy repository imports write both databases. Reopen them only when
      // the entire service is idle. Otherwise defer the import until a safe open.
      const repo = projects!.repository(project);
      if (repo && service && !service.hasWork() && service.scratchMentions(repo)) {
        await service.close();
        service = undefined;
      }
      localLeave.replacedProject();
      const thread = request.kind === 'saved' || request.kind === 'scratch' ? request.thread : undefined;
      await launch(project, undefined, moveChat ?? thread, hidden);
      try {
        writeFileSync(join(home!.root, 'last-project'), project.cwd, { mode: 0o600 });
      } catch {
        dialog.showErrorBox(
          'Project opened',
          'Hive could not save your startup folder. You may need to select it again next time.',
        );
      }
    };
    if (!hidden)
      slow = setTimeout(() => {
        if (!win || win.isDestroyed() || quitting) return;
        void dialog.showMessageBox(win, {
          type: 'info',
          message: 'Still opening ' + basename(project.cwd),
          detail:
            'Hive is switching workspaces. You don’t need to clone the folder again. If this continues, close and reopen Hive, then select the folder again.',
          buttons: ['OK'],
        });
      }, 20000);
    const reason = await (hidden ? change() : covered(change));
    if (reason) return reason;
  } catch (error) {
    clearTimeout(slow);
    if (!retired && error instanceof ProjectError) return error.message;
    const message =
      'Choose an accessible project folder outside Hive storage. Check that the local service port is free.';
    if (retired || win.webContents.getURL() === 'about:blank') {
      // The original IPC caller no longer exists to display an error.
      try {
        if (win.webContents.getURL() !== 'about:blank') await win.webContents.loadURL('about:blank');
        await launch(home.project(previous), undefined, undefined, hidden);
        dialog.showErrorBox(
          'Could not open project',
          'Hive reopened your previous workspace. Check that the selected folder is available locally and try again.',
        );
      } catch {
        dialog.showErrorBox('Could not reopen workspace', 'Restart Hive and choose a folder you can access.');
        await quit(1);
      }
    } else if (!service) {
      dialog.showErrorBox('Could not open project', message);
      await quit(1);
    }
    return message;
  } finally {
    clearTimeout(slow);
    switching = false;
  }
}
async function verify(window: BrowserWindow) {
  const info = await window.webContents.executeJavaScript(`(async()=>{
   const response=await fetch('/api/state')
   if(!response.ok)throw Error('Desktop session is missing')
   const state=await response.json()
   const choices=await window.hiveDesktop.projects()
   if(!choices.scratch||choices.saved.length||choices.recent.length)throw Error('Unexpected project picker state')
   if(typeof window.hiveDesktop.draftsChanged!=='function')throw Error('Desktop draft safeguard is missing')
   return {loaded:!!document.querySelector('textarea,.account-screen h1'),platform:state.host.platform,detected:!!state.specs?.cpu&&state.specs.logicalCores>0&&state.specs.memoryBytes>0,bridge:typeof window.hiveDesktop?.openProject==='function'&&(state.host.platform!=='win32'||(window.hiveDesktop?.customTitle===true&&!!document.querySelector('.desktop-frame .theme-switch'))),isolated:typeof require==='undefined'}
 })()`);
  return info.loaded && info.platform === process.platform && info.detected && info.bridge && info.isolated;
}
async function start() {
  await app.whenReady();
  process.umask(0o077);
  home = openHome(undefined, 'full');
  const saved = join(home.root, 'last-project');
  let project = home.project();
  if (process.env.HIVE_PROJECT) project = home.project(process.env.HIVE_PROJECT);
  else if (existsSync(saved)) {
    try {
      project = home.project(readFileSync(saved, 'utf8'));
    } catch {
      dialog.showErrorBox(
        'Project unavailable',
        'Hive opened the scratch folder instead. Use Open project to choose another folder.',
      );
    }
  }
  projects = new Projects(
    home,
    smoke
      ? []
      : [
          app.getPath('desktop'),
          app.getPath('documents'),
          ...['Projects', 'Code', 'Dev', 'source/repos', 'GitHub'].map((name) =>
            join(app.getPath('home'), name),
          ),
        ],
  );
  await projects.remember(project);
  const isolated = session.fromPartition(smoke ? 'hive-test' : 'persist:hive-desktop');
  let canLock: (consume?: boolean) => boolean = () => false;
  isolated.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      !!win &&
      contents === active() &&
      allowed(origin) &&
      (permission === 'media' || (permission === 'pointerLock' && details.isMainFrame && canLock())),
  );
  const microphone = microphonePermission(app.getPath('userData'));
  ipcMain.handle('hive:forget-microphone', (event) => {
    if (
      !win ||
      event.sender !== active() ||
      event.senderFrame !== active().mainFrame ||
      !allowed(event.senderFrame.url)
    )
      throw Error('Unknown window');
    microphone.forget();
  });
  isolated.setPermissionRequestHandler((contents, permission, respond, details) => {
    if (!win || contents !== active() || !allowed(contents.getURL())) return respond(false);
    // Only the local Hive surface may capture the mouse for first-person arcade play.
    if (permission === 'pointerLock')
      return respond(details.isMainFrame && allowed(details.requestingUrl) && canLock(true));
    if (
      permission !== 'media' ||
      !('mediaTypes' in details) ||
      !details.mediaTypes?.includes('audio') ||
      details.mediaTypes.includes('video')
    )
      return respond(false);
    const owner = win;
    respond(
      microphone.request(
        () =>
          dialog.showMessageBoxSync(owner, {
            type: 'question',
            buttons: ['Cancel', 'Allow microphone'],
            defaultId: 1,
            cancelId: 0,
            message: 'Use the microphone for local dictation?',
            detail:
              'Hive will remember your choice to allow access on this device. You can reset it in Settings.',
          }) === 1,
      ),
    );
  });
  isolated.on('will-download', (e, item, source) => {
    // Only exact extension package JSON from this unlocked loopback host.
    const url = item.getURL();
    if (
      !win ||
      source !== active() ||
      !allowed(source.getURL()) ||
      !allowed(url) ||
      item.getURLChain().length !== 1 ||
      !(item.getMimeType() === 'application/json' && extensionExport.test(url.slice(originOf(url).length)))
    )
      e.preventDefault();
  });
  const previous = restoreWindow(process.env.HIVE_RESTORE_WINDOW);
  delete process.env.HIVE_RESTORE_WINDOW;
  const bounds = previous?.normal ?? previous;
  let isDark = previous?.dark ?? true;
  const workspacePreferences = {
    preload: join(folder, 'preload.cjs'),
    session: isolated,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webviewTag: false,
  };
  win = new BrowserWindow({
    title: 'Hive',
    x: bounds?.x,
    y: bounds?.y,
    width: bounds?.width ?? 1240,
    height: bounds?.height ?? 820,
    minWidth: 720,
    minHeight: 540,
    ...(smoke && previous ? { skipTaskbar: true, opacity: 0 } : {}),
    show: false,
    backgroundColor: backgroundColor(isDark),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden' as const } : {}),
    icon: join(folder, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: workspacePreferences,
  });
  const locks = new WeakMap<Electron.WebContents, ReturnType<typeof arcadePointerLock>>();
  canLock = (consume) => locks.get(active())?.(consume) ?? false;
  const controls =
    process.platform === 'win32' ? await windowControls(win, folder, isDark, active) : undefined;
  if (!smoke) cover = pageCover({ win, active, allowed, raise: () => controls?.raise() });
  ipcMain.on('hive:appearance', (event, dark) => {
    if (
      process.platform !== 'win32' ||
      typeof dark !== 'boolean' ||
      !win ||
      event.sender !== active() ||
      event.senderFrame !== active().mainFrame ||
      !allowed(event.senderFrame.url)
    )
      return;
    isDark = dark;
    dock?.theme(dark);
    controls?.theme(dark);
    win.setBackgroundColor(backgroundColor(dark));
  });
  pages = workspaces(win, workspacePreferences, (page) => {
    locks.set(page, arcadePointerLock(win!, page, allowed));
    page.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown' || input.type === 'keyDown' || input.type === 'rawKeyDown')
        touched = true;
    });
    page.on('did-finish-load', () => {
      if (page === active()) dock?.layout();
    });
    if (page !== win!.webContents) {
      page.on('render-process-gone', () => {
        if (page === active()) arcade?.close();
      });
      page.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
        if (page === active() && isMainFrame && !isSameDocument) arcade?.close();
      });
    }
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-navigate', (e) => {
      // Another computer's page changes projects by loading itself again, like a browser tab.
      const to = new URL(e.url);
      const id = computers?.owner(to.origin);
      if (page === active() && id && id === computers!.current && to.pathname === '/' && !e.frame?.parent)
        return;
      e.preventDefault();
    });
    page.on('did-navigate', (_event, url) => {
      const id = computers?.owner(originOf(url));
      if (page === active() && id) computers!.show(id, new URL(url).searchParams.get('project') ?? undefined);
    });
    page.on('will-redirect', (e) => e.preventDefault());
    page.on('context-menu', (_event, params) => {
      if (
        !win ||
        switching ||
        quitting ||
        page !== active() ||
        params.frame !== page.mainFrame ||
        !allowed(params.pageURL)
      )
        return;
      const items = contextMenu(params, (url) => clipboard.writeText(url));
      if (items.length)
        Menu.buildFromTemplate(items).popup({
          window: win,
          frame: params.frame,
          x: params.x,
          y: params.y,
          sourceType: params.menuSourceType,
        });
    });
  });
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (tray && preferences?.settings().keepRunning && updater?.status().phase !== 'installing') {
      active().send('hive:backgrounding');
      win?.hide();
      return;
    }
    requestQuit();
  });
  app.on('before-quit', (e) => {
    if (quitting) return;
    e.preventDefault();
    requestQuit();
  });
  if (
    !smoke &&
    app.isPackaged &&
    process.platform === 'win32' &&
    process.arch === 'x64' &&
    __HIVE_BUILD__ > 0
  ) {
    // Keep the preview feed and its authenticated downloader out of release builds.
    const preview = __HIVE_PREVIEW__ ? await import('./preview.ts') : undefined;
    updater = new Updater(
      __HIVE_BUILD__,
      () => service,
      async () => {
        if (switching || quitting || !win || !canInstall()) throw Error('Busy');
        quitting = true;
        try {
          await service?.close('update');
          await moves?.close();
          await agents?.close();
          await computers?.close();
          await disposeDesktop();
          projects?.close();
          home?.close();
        } catch (error) {
          quitting = false;
          throw error;
        }
        win.hide();
        // Allow the helper to receive the commit first.
        setImmediate(() => app.exit(0));
      },
      {
        // Chromium's fetch follows the proxy set in Windows.
        latest: (build, runtime) => {
          const release = latest(build, runtime, (url, init) => net.fetch(url, init));
          return preview ? preview.newest(release, preview.latestPreview(build, runtime)) : release;
        },
        download: (patch, resources, signal, progress) =>
          download(patch, resources, signal, progress, ({ source }, stop) => {
            if ('url' in source) return openUrl(source.url, stop, (url, init) => net.fetch(url, init));
            if (!preview) throw Error('Unexpected update source');
            return preview.openPreview(source.preview, stop);
          }),
        prepareInstall,
      },
      app.getVersion(),
    );
    // The helper restores the window after both replacement and rollback.
    let justUpdated = !!previous && process.connected && process.env.HIVE_PATCH_ROLLBACK !== 'yes';
    const providers = justUpdated
      ? await updateProviders().catch(() => 'Provider updates unverified')
      : undefined;
    ipcMain.handle('hive:update', async (event, action, expectedBuild, scrollTop) => {
      if (
        !win ||
        !updater ||
        quitting ||
        switching ||
        event.sender !== active() ||
        event.senderFrame !== active().mainFrame ||
        !allowed(event.senderFrame.url)
      )
        return updater?.status();
      if (action === 'check') void updater.check();
      if (action === 'download') updater.begin(expectedBuild);
      if (action === 'install') {
        void updater.install(
          {
            ...win.getBounds(),
            normal: win.getNormalBounds(),
            maximized: win.isMaximized(),
            dark: isDark,
            scrollTop: Number.isSafeInteger(scrollTop) && scrollTop >= 0 ? scrollTop : undefined,
          },
          new URL(active().getURL()).hash.slice(1),
          () => canInstall(),
        );
      }
      const status = updater.status();
      if (action === 'status' && justUpdated) {
        justUpdated = false;
        return { ...status, justUpdated: true, providers };
      }
      if (action === 'help') void shell.openExternal(updater.page);
      return { ...updater.status(), providers };
    });
  } else ipcMain.handle('hive:update', () => null);
  // Background documents may identify themselves and report their own drafts.
  // Commands, native permissions and file access belong to the foreground only.
  const workspace = (event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) => {
    if (!win || quitting || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return;
    const url = event.senderFrame.url;
    const id = isLocal(url) ? thisComputer : computers?.owner(originOf(url));
    return id && pages?.page(id) === event.sender ? id : undefined;
  };
  const trusted = (event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) =>
    !!workspace(event) && event.sender === active();
  // This PC's folders and projects. A page of another computer has no business with them.
  const trustedHere = (event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) =>
    trusted(event) && isLocal(event.senderFrame!.url);
  ipcMain.on('hive:look', (event) => {
    const stored = workspace(event) && !smoke ? storedLook() : undefined;
    // This PC's page keeps its own storage between runs. A file from before the look followed
    // each change may be older than that storage, so it never replaces it.
    event.returnValue = !stored || (!stored.current && isLocal(event.senderFrame!.url)) ? {} : stored.look;
  });
  // The page reports a changed theme, text size, voice or shortcut as it happens. Saving only
  // when the window moved between projects let a restart bring back an older choice.
  ipcMain.on('hive:look-changed', (event, look) => {
    if (!smoke && trusted(event)) writeLook(look, isLocal(event.senderFrame!.url));
  });
  ipcMain.on('hive:computer', (event) => {
    event.returnValue = workspace(event) ?? thisComputer;
  });
  ipcMain.handle('hive:computers', (event) => {
    const id = workspace(event);
    if (!id || !computers) throw Error('Unavailable');
    return computerList(id);
  });
  ipcMain.handle('hive:computer-projects', async (event) => {
    if (!trusted(event) || !projectLists) throw Error('Unavailable');
    const lists = await projectLists.list();
    void projectLists.report(lists).catch(() => {});
    return lists;
  });
  ipcMain.handle('hive:computers-act', async (event, value): Promise<ComputerReply> => {
    const request = computerRequest.safeParse(value);
    if (!trusted(event) || !computers || quitting) return { ok: false, reason: 'Hive is closing.' };
    if (!request.success) return { ok: false, reason: 'Check the address and try again.' };
    touched = true;
    try {
      if (request.data.kind === 'open')
        return await openComputer(request.data.id, request.data.project, request.data.thread);
      if (request.data.kind === 'sign-in') return await remoteSignIn(request.data.id, request.data.account);
      const { kind } = request.data;
      const busy = (kind === 'remove' || kind === 'install') && request.data.id;
      if (busy && moves?.list().some((m) => m.step !== 'failed' && (m.from === busy || m.to === busy)))
        return { ok: false, reason: 'Wait until the chat that is moving has arrived.' };
      if (kind === 'remove' && request.data.id === pages?.server && !away()) {
        if (!confirmLeave(undefined, 'remote')) return { ok: false, reason: 'Removal cancelled.' };
        navigation++;
        pages?.remove();
        remoteLeave.replacedProject();
      }
      return await computers.act(request.data);
    } catch {
      return { ok: false, reason: 'That didn’t work. Try again.' };
    }
  });
  const placementKeys = new Set<string>();
  ipcMain.handle('hive:computers-start', async (event, value): Promise<StartReply> => {
    const request = startRequest.safeParse(value);
    if (!trusted(event) || !request.success) return { ok: false, reason: 'Hive couldn’t read this request.' };
    touched = true;
    const { key } = request.data;
    if (placementKeys.has(key))
      return { ok: false, key, uncertain: true, reason: 'Check both computers before sending this again.' };
    placementKeys.add(key);
    if (placementKeys.size > 4096) placementKeys.delete(placementKeys.values().next().value!);
    try {
      return await startChat(request.data, event.senderFrame!.url);
    } catch {
      // It may have arrived. Never send it a second time by itself.
      return {
        ok: false,
        key,
        uncertain: true,
        reason: 'The connection broke. Check the other computer before you send this again.',
      };
    }
  });
  ipcMain.handle('hive:computers-move', async (event, value): Promise<ComputerReply> => {
    const request = z.discriminatedUnion('kind', [moveRequest, forgetMoveRequest]).safeParse(value);
    if (!trusted(event) || !moves || quitting) return { ok: false, reason: 'Hive is closing.' };
    if (!request.success) return { ok: false, reason: 'Hive couldn’t read this request.' };
    if (updater?.busy) return { ok: false, reason: 'Wait for the update to finish.' };
    touched = true;
    try {
      const reply = await moves.request(request.data);
      if (reply.ok && request.data.kind === 'move') followed.set(request.data.thread, active().getURL());
      return reply;
    } catch {
      return { ok: false, reason: 'That didn’t work. Try again.' };
    }
  });
  ipcMain.on('hive:drafts-changed', (event, dirty: unknown) => {
    const id = workspace(event);
    if (!id) return;
    if (dirty === true) draftRevision++;
    (id === thisComputer ? localLeave : remoteLeave).draftsChanged(true, dirty);
  });
  const arcadeActive = () =>
    !!service &&
    !switching &&
    !quitting &&
    !!win &&
    !win.isDestroyed() &&
    (smoke || win.isVisible() || win.isMinimized());
  arcade = arcadeWindow(win, folder, arcadeActive, (options) => new BrowserWindow(options), active);
  ipcMain.handle('hive:arcade-open', (event) =>
    trusted(event) && arcadeActive() && service ? (arcade?.open(service.origin) ?? false) : false,
  );
  ipcMain.on('hive:arcade-frame', (event, value: unknown) => {
    if (trusted(event) && arcadeActive()) arcade?.publish(value);
  });
  ipcMain.on('hive:arcade-close', (event) => {
    if (trusted(event)) arcade?.close();
  });
  ipcMain.on('hive:chat-link', (event, href, target) => {
    if (!trusted(event) || switching) return;
    if (dock) dock.openLink(href, target);
    else if (target === 'external') openExternalLink(href);
  });
  if (process.platform === 'win32' && process.arch === 'x64') {
    dock = terminalDock(win, folder, app.getPath('userData'), isDark, active, () => (pages?.server ? 1 : 0));
    ipcMain.on('hive:terminal-shortcut', (event, keys) => {
      if (trusted(event) && isShortcut(keys) && (!keys.length || shortcutStart(keys[0])))
        dock?.shortcut(keys);
    });
    ipcMain.on('hive:terminal', (event) => {
      if (trusted(event) && service && !switching) {
        void dock
          ?.toggle(away() ? remoteShell : () => projectShell(current), !updater?.busy)
          .catch(() =>
            dialog.showErrorBox(
              'Terminal unavailable',
              'Hive could not load its terminal. Check your installation.',
            ),
          );
      }
    });
    ipcMain.on('hive:close-browser', (event) => {
      if (trusted(event)) dock?.closeBrowser();
    });
    ipcMain.on('hive:hide-terminal', (event) => {
      if (trusted(event)) dock?.hide();
    });
    preferences = background(home.root, (message) => {
      if (!Notification.isSupported()) return;
      alert?.close();
      alert = new Notification({ title: 'Hive', body: message, icon: join(folder, 'icon.png') });
      alert.on('click', restore);
      alert.show();
    });
    if (preferences.settings().keepRunning) {
      try {
        startTray();
      } catch {
        dialog.showErrorBox(
          'Background unavailable',
          'Hive could not start its tray icon. Closing the window will quit Hive.',
        );
      }
    }
    ipcMain.handle('hive:background', (event, next) => {
      if (!trusted(event) || !preferences || switching) throw Error('Background settings unavailable');
      if (next === undefined) return { ...preferences.settings(), keepRunning: !!tray };
      if (!win?.isVisible()) throw Error('Open Hive to change background settings.');
      if (next?.keepRunning === true) startTray();
      try {
        const result = preferences.save(next);
        if (!result.notifications) alert?.close();
        return result;
      } finally {
        if (!preferences.settings().keepRunning) stopTray();
      }
    });
    setInterval(observe, 1500).unref();
    win.on('focus', observe);
  }
  let finding: AbortController | undefined;
  ipcMain.handle('hive:search-folders', async (event, query) => {
    if (!trustedHere(event) || !projects) return [];
    return (await projects.search.search(query)).slice(0, 10);
  });
  ipcMain.on('hive:cancel-suggestion', (event) => {
    if (trusted(event)) finding?.abort();
  });
  ipcMain.handle('hive:suggest-project', async (event, query, account) => {
    if (!trustedHere(event) || !projects || !service || finding || switching) return;
    const local = service;
    const choices = projects.list(current, local.recentRepositories(account));
    const known: ProjectSuggestion[] = [
      ...choices.saved
        .filter((p) => !p.current)
        .map((p) => ({ label: p.repo || p.name, request: { kind: 'saved' as const, id: p.id } })),
      ...choices.recent.map((p) => ({
        label: p.repo,
        request: { kind: 'repository' as const, repo: p.repo },
      })),
    ];
    const controller = (finding = new AbortController());
    try {
      return await projects.search.suggest(query, known, (prompt) =>
        local.chooseProject(account, prompt, controller.signal),
      );
    } catch {
      return;
    } finally {
      finding = undefined;
    }
  });
  ipcMain.handle('hive:projects', (event, accountId) => {
    if (!trustedHere(event) || !service) return;
    projects?.search.refresh();
    return projects?.list(current, service.recentRepositories(accountId));
  });
  ipcMain.handle('hive:project-threads', (event) => {
    if (!trustedHere(event) || !projects) return { projects: [], threads: [] };
    return projects.threads(current, service?.copiedThreads(), service?.desktopRows());
  });
  ipcMain.handle('hive:move-thread', async (event, thread, destination) => {
    if (!trustedHere(event) || !projects || !service || switching || quitting || updater?.busy)
      return 'Wait for the current project change or update to finish.';
    if (typeof thread !== 'string' || typeof destination !== 'string') return 'Choose a project.';
    // Another project can't open or move threads until both databases are closed again.
    switching = true;
    try {
      const project = await projects.resolve({ kind: 'saved', id: destination }, async () => undefined);
      if (!project) return 'Choose a saved project.';
      return await service.moveThread(thread, project);
    } catch (error) {
      return error instanceof ProjectError ? error.message : 'Couldn’t open that project. Try again.';
    } finally {
      switching = false;
    }
  });
  ipcMain.handle('hive:open-project', (event, request, moveChat) => {
    if (!trustedHere(event)) return;
    finding?.abort();
    return openProject(request, false, moveChat);
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          {
            label: 'Open project…',
            click: () => active().send('hive:show-projects'),
          },
          { role: 'close' },
        ],
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }],
      },
    ]),
  );
  if (!smoke) {
    computers = await openComputers({
      root: home.root,
      webRoot: join(folder, 'web'),
      own: { api, build },
      allowed: (session) => session === windowSession,
      inspect,
      install: installer(folder),
      // An app update carries to every connected computer it manages, unless a chat is moving there.
      mayUpdate: (id) =>
        !quitting &&
        !updater?.busy &&
        !moves?.list().some((m) => m.step !== 'failed' && (m.from === id || m.to === id)),
      connected: (id, remoteHost, upstream, signal) => {
        syncs.set(id, librarySync({ local: ownLibrary, remote: tunnelSide(upstream), remoteHost, signal }));
        signal.addEventListener('abort', () => syncs.delete(id), { once: true });
        agents?.poke();
        reportSoon();
      },
      local: () => ({
        name: hostname(),
        host: service?.info?.host,
        ...(service?.counts() ?? { working: 0, waiting: 0 }),
      }),
      notify: computersChanged,
    });
    powerMonitor.on('resume', () => computers?.wake());
    projectLists = computerProjects({
      file: join(home.root, 'computer-projects.json'),
      computers: () => computers?.list().computers ?? [],
      localName: hostname(),
      local: () => projects && { projects: projects.shared(), current: projects.currentId(current) },
      get: (id, path) => askComputer(id, 'GET', path, undefined, 4000),
      post: (id, path, body) => askComputer(id, 'POST', path, body, 15000),
    });
    // Projects open and close on every computer. Keep the copies at most a few minutes old.
    setInterval(() => void projectLists?.report().catch(() => {}), 5 * 60000).unref();
    moves = openMoves({
      file: join(home.root, 'moves.json'),
      computers: () => computers?.list().computers ?? [],
      side: (id) => {
        if (id === thisComputer) return ownLibrary;
        const upstream = computers?.upstream(id);
        return upstream && tunnelSide(upstream);
      },
      step: (id, request, signal) => askComputer(id, 'POST', '/api/move', request, signal),
      project: projectOn,
      notify: computersChanged,
      done: (move) => void finishMove(move),
    });
    agents = relayAgents({
      computers: () => computers?.list().computers ?? [],
      side: (id) => {
        if (id === thisComputer) return ownLibrary;
        const upstream = computers?.upstream(id);
        return upstream && tunnelSide(upstream);
      },
      ask: (id, method, path, body, signal) => askComputer(id, method, path, body, signal),
      project: (id, project) => (id === thisComputer ? openHere(project) : projectOn(id, project)),
    });
  }
  const first = computers?.first(!!previous) ?? { id: thisComputer };
  const restored = process.env.HIVE_RESTORE_THREAD;
  if (first.id === thisComputer) await launch(project, previous?.scrollTop);
  else {
    await launch(project, undefined, undefined, true);
    // Usually it answers before the window would have appeared. Otherwise start on
    // this PC, and move over once it answers unless the owner already began something.
    const ready = async (ms: number) => {
      for (const end = Date.now() + ms; Date.now() < end && !quitting; await delay(100))
        if (computers?.phase(first.id) === 'connected') return true;
      return false;
    };
    if (await ready(4000)) await visit(first.id, first.project, restored, previous?.scrollTop);
    else {
      activate(thisComputer);
      void ready(60000)
        .then(async (connected) => {
          if (connected && !touched && !switching && !quitting)
            await visit(first.id, first.project, restored);
        })
        .catch(() => {});
    }
  }
  if (smoke) {
    for (let i = 0; i < 80; i++) {
      if (await verify(win)) {
        if (process.argv.includes('--hive-terminal-smoke')) {
          win.setOpacity(0);
          win.showInactive();
          await checkTerminal(win);
        }
        if (!process.env.HIVE_SMOKE_ROOT && !previous) {
          if (!win.isVisible()) win.showInactive();
          await checkArcade(win);
        }
        if (previous && process.connected) {
          win.showInactive();
          const released = new Promise<void>((resolve) => process.once('disconnect', resolve));
          await signalVisible(win);
          await released;
        }
        await quit();
        return;
      }
      await delay(250);
    }
    throw Error('Desktop verification failed');
  }
  if (previous) {
    // loadURL finishes before React has the first authenticated snapshot.
    // Keep the animated window in place until there is a workspace to show.
    for (let i = 0; i < 100; i++) {
      if (await active().executeJavaScript("!!document.querySelector('.app,.account-screen')")) break;
      await delay(50);
    }
    if (previous.maximized) win.maximize();
  }
  win.show();
  computersChanged();
  if (previous && process.connected) await signalVisible(win);
  if (process.env.HIVE_PATCH_ROLLBACK === 'yes') {
    delete process.env.HIVE_PATCH_ROLLBACK;
    dialog.showErrorBox(
      'Update rolled back',
      'Hive restored the previous build. Your project is open again.',
    );
  }
  updater?.start();
}
if (updating) void showUpdateWindow().catch(() => app.exit(1));
else if (!app.requestSingleInstanceLock()) app.exit(smoke ? 1 : 0);
else {
  app.on('second-instance', restore);
  void start().catch((error) =>
    fail(error instanceof Error ? error.message : 'Unknown desktop startup error'),
  );
}

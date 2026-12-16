import { arcadePointerLock } from './arcade-input.ts';
import { chatLink } from '../../../packages/contracts/src/chat-link.ts';
import { Projects, ProjectError } from './projects.ts';
import type { ProjectRequest, ProjectSuggestion } from '../../../packages/contracts/src/projects.ts';
import { renderDownload } from './render-download.ts';
import { extensionExport } from '../../../packages/extensions/src/api.ts';
import { background } from './background.ts';
import { desktopLeave } from './leave.ts';
import { textMenu } from './text-menu.ts';
import { arcadeWindow } from './arcade.ts';
import { checkArcade } from './arcade-check.ts';
import { checkTerminal } from './terminal-check.ts';
import { windowControls } from './window-controls.ts';
import { terminalDock } from './terminal.ts';
import { download, latest, openUrl } from './feed.ts';
import { prepareInstall } from './install.ts';
import { microphonePermission } from './microphone.ts';
import { Updater } from './updater.ts';
import { updateProviders } from './providerUpdates.ts';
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
  Menu,
  net,
  session,
  shell,
} from 'electron';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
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
let dock: ReturnType<typeof terminalDock> | undefined;
let arcade: ReturnType<typeof arcadeWindow> | undefined;
let preferences: ReturnType<typeof background> | undefined;
let tray: Tray | undefined;
let alert: Notification | undefined;
const leave = desktopLeave();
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
  preferences.observe(service.threads(), win.isVisible() && win.isFocused());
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
  await window.webContents.executeJavaScript(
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
    await service?.close();
    projects?.close();
    home?.close();
  } finally {
    app.exit(code);
  }
}
function confirmLeave(folder?: string) {
  const question = leave.question(!!service?.hasWork(), !!dock?.busy(), folder);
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
async function launch(project: Project, scrollTop?: number, thread?: string) {
  if (!win) throw Error('Window not ready');
  try {
    projects?.moveChats(project);
  } catch {
    dialog.showErrorBox(
      'Chat move postponed',
      'Hive kept the original chats in scratch. Reopen the project to try again.',
    );
  }
  const local = await serve({
    ...project,
    port: smoke ? 0 : 4318,
    desktopUse: () => ({
      onBattery: powerMonitor.isOnBatteryPower(),
      idleSeconds: powerMonitor.getSystemIdleTime(),
    }),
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
  service = local;
  preferences?.reset();
  preferences?.observe(local.threads(), true);
  current = project.cwd;
  // The server issues a session directly to this isolated desktop session. No reusable key in the renderer.
  await win.webContents.session.cookies.set({
    url: local.origin + '/api/',
    path: '/api',
    name: 'hive',
    value: local.createSession(),
    httpOnly: true,
    sameSite: 'strict',
  });
  const selected = thread ?? process.env.HIVE_RESTORE_THREAD;
  delete process.env.HIVE_RESTORE_THREAD;
  await openPage(win, local.origin + restoreThread(selected, scrollTop));
}
// Projects share one address. A URL that differs only by its thread would stay
// on the previous project's page, so load that page again from the new service.
async function openPage(window: BrowserWindow, url: string) {
  const page = window.webContents;
  const same = url.includes('#') && page.getURL().split('#')[0] === url.split('#')[0];
  await window.loadURL(url);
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
async function openProject(request: ProjectRequest) {
  if (!win || !home || !projects || switching || quitting) return;
  if (updater?.busy) return 'Wait for the update to finish before switching projects.';
  switching = true;
  try {
    const project = await projects.resolve(request, async (repo, create) => {
      const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
        title: repo || create ? 'Choose a parent folder for ' + (repo || create) : 'Choose a trusted project',
        buttonLabel: repo ? 'Clone ' + repo : create ? 'Create ' + create : 'Open folder',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (!canceled && !quitting) return filePaths[0];
    });
    if (!project || quitting) return;
    if (project.cwd !== current && !confirmLeave(request.kind === 'local' ? project.cwd : undefined)) return;
    await projects.remember(project);
    if (project.cwd === current) return { current: true } as const;
    if (quitting) return;
    arcade?.close();
    await dock?.close();
    alert?.close();
    await service?.close();
    service = undefined;
    leave.replacedProject();
    const thread = request.kind === 'saved' || request.kind === 'scratch' ? request.thread : undefined;
    await launch(project, undefined, thread);
    writeFileSync(join(home.root, 'last-project'), project.cwd, { mode: 0o600 });
  } catch (error) {
    if (error instanceof ProjectError) return error.message;
    const message =
      'Choose an accessible project folder outside Hive storage. Check that the local service port is free.';
    if (!service) {
      dialog.showErrorBox('Could not open project', message);
      await quit(1);
    }
    return message;
  } finally {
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
  home = openHome();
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
  const allowed = (url: string) => !!service && url.split('/').slice(0, 3).join('/') === service.origin;
  isolated.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      contents === win?.webContents &&
      allowed(origin) &&
      (permission === 'media' || (permission === 'pointerLock' && arcadePointerLock && details.isMainFrame)),
  );
  const microphone = microphonePermission(app.getPath('userData'));
  ipcMain.handle('hive:forget-microphone', (event) => {
    if (
      !win ||
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      !allowed(event.senderFrame.url)
    )
      throw Error('Unknown window');
    microphone.forget();
  });
  isolated.setPermissionRequestHandler((contents, permission, respond, details) => {
    if (!win || contents !== win.webContents || !allowed(contents.getURL())) return respond(false);
    // Only the local Hive surface may capture the mouse for first-person arcade play.
    if (permission === 'pointerLock')
      return respond(arcadePointerLock && details.isMainFrame && allowed(details.requestingUrl));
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
    // Only render outputs and exact package/report JSON from this unlocked loopback host.
    const url = item.getURL();
    if (
      !win ||
      source !== win.webContents ||
      !allowed(source.getURL()) ||
      !allowed(url) ||
      item.getURLChain().length !== 1 ||
      !(
        renderDownload(new URL(url).pathname, item.getMimeType()) ||
        (item.getMimeType() === 'application/json' && extensionExport.test(url.slice(service!.origin.length)))
      )
    )
      e.preventDefault();
  });
  const previous = restoreWindow(process.env.HIVE_RESTORE_WINDOW);
  delete process.env.HIVE_RESTORE_WINDOW;
  const bounds = previous?.normal ?? previous;
  let isDark = previous?.dark ?? true;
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
    webPreferences: {
      preload: join(folder, 'preload.cjs'),
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  const controls = process.platform === 'win32' ? await windowControls(win, folder, isDark) : undefined;
  ipcMain.on('hive:appearance', (event, dark) => {
    if (
      process.platform !== 'win32' ||
      typeof dark !== 'boolean' ||
      !win ||
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      !allowed(event.senderFrame.url)
    )
      return;
    isDark = dark;
    dock?.theme(dark);
    controls?.theme(dark);
    win.setBackgroundColor(backgroundColor(dark));
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  win.webContents.on('context-menu', (_event, params) => {
    if (
      !win ||
      switching ||
      quitting ||
      params.frame !== win.webContents.mainFrame ||
      !allowed(params.pageURL)
    )
      return;
    const items = textMenu(params);
    if (items.length)
      Menu.buildFromTemplate(items).popup({
        window: win,
        frame: params.frame,
        x: params.x,
        y: params.y,
        sourceType: params.menuSourceType,
      });
  });
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (tray && preferences?.settings().keepRunning && updater?.status().phase !== 'installing') {
      win?.webContents.send('hive:backgrounding');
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
        if (switching || quitting || !win || !leave.canInstall(!!dock?.busy())) throw Error('Busy');
        quitting = true;
        try {
          await service?.close('update');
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
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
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
          new URL(win.webContents.getURL()).hash.slice(1),
          () => leave.canInstall(!!dock?.busy()),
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
  const trusted = (event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) =>
    !!win &&
    !quitting &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    allowed(event.senderFrame.url);
  ipcMain.on('hive:drafts-changed', (event, dirty: unknown) => {
    leave.draftsChanged(trusted(event), dirty);
  });
  const arcadeActive = () =>
    !!service &&
    !switching &&
    !quitting &&
    !!win &&
    !win.isDestroyed() &&
    (smoke || win.isVisible() || win.isMinimized());
  arcade = arcadeWindow(win, folder, arcadeActive, (options) => new BrowserWindow(options));
  ipcMain.handle('hive:arcade-open', (event) =>
    trusted(event) && arcadeActive() && service ? (arcade?.open(service.origin) ?? false) : false,
  );
  ipcMain.on('hive:arcade-frame', (event, value: unknown) => {
    if (trusted(event) && arcadeActive()) arcade?.publish(value);
  });
  ipcMain.on('hive:arcade-close', (event) => {
    if (trusted(event)) arcade?.close();
  });
  ipcMain.on('hive:chat-link', (event, href) => {
    if (!trusted(event) || switching) return;
    const url = chatLink(href);
    if (!url) return;
    void shell
      .openExternal(url)
      .catch(() =>
        dialog.showErrorBox('Could not open link', 'Check your default browser settings and try again.'),
      );
  });
  if (process.platform === 'win32' && process.arch === 'x64') {
    dock = terminalDock(win, folder, app.getPath('userData'), isDark);
    ipcMain.on('hive:terminal', (event) => {
      if (trusted(event) && service && !switching) {
        void dock
          ?.toggle(current, !updater?.busy)
          .catch(() =>
            dialog.showErrorBox(
              'Terminal unavailable',
              'Hive could not load its terminal. Check your installation.',
            ),
          );
      }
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
    if (!trusted(event) || !projects) return [];
    return (await projects.search.search(query)).slice(0, 10);
  });
  ipcMain.on('hive:cancel-suggestion', (event) => {
    if (trusted(event)) finding?.abort();
  });
  ipcMain.handle('hive:suggest-project', async (event, query, account) => {
    if (!trusted(event) || !projects || !service || finding || switching) return;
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
    if (!trusted(event) || !service) return;
    return projects?.list(current, service.recentRepositories(accountId));
  });
  ipcMain.handle('hive:project-threads', (event) => {
    if (!trusted(event) || !projects) return { projects: [], threads: [] };
    return projects.threads(current);
  });
  ipcMain.handle('hive:move-thread', async (event, thread, destination) => {
    if (!trusted(event) || !projects || !service || switching || quitting || updater?.busy)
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
  ipcMain.handle('hive:open-project', (event, request) => {
    if (!trusted(event)) return;
    finding?.abort();
    return openProject(request);
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          {
            label: 'Open project…',
            accelerator: 'CmdOrCtrl+O',
            click: () => win?.webContents.send('hive:show-projects'),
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
  await launch(project, previous?.scrollTop);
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
      if (await win.webContents.executeJavaScript("!!document.querySelector('.app,.account-screen')")) break;
      await delay(50);
    }
    if (previous.maximized) win.maximize();
  }
  win.show();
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

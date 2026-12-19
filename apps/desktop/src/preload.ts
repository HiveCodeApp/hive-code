import { arcadeMouse } from './arcade-mouse-preload.ts';
import { chatLink } from '../../../packages/contracts/src/chat-link.ts';
import { linkMenu } from './link-menu.ts';
import { linkShortcut, type LinkTarget } from './terminal-link.ts';
import type { DesktopBridge, UpdateAction } from '../../../packages/contracts/src/updates.ts';
import type { Computers } from '../../../packages/contracts/src/computers.ts';
import { captionHeight, captionWidth } from './caption.ts';
import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';
import { pageLook } from './look.ts';

// Only forward a real click, keyboard activation or middle click. Keep the
// renderer without a general-purpose browser launcher and deny all popups.
let showLinks: ReturnType<typeof linkMenu> | undefined;
function openChatLink(event: MouseEvent) {
  if (!event.isTrusted || event.defaultPrevented || !(event.target instanceof Element)) return;
  if (event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
  const link = event.target.closest('a.chat-link[href]');
  if (!link) return;
  event.preventDefault();
  const url = chatLink(link.getAttribute('href'));
  if (!url) return;
  const open = (target: LinkTarget) => ipcRenderer.send('hive:chat-link', url, target);
  if (!windows || event.button === 1 || !link.closest('.workspace')) return open('external');
  const target = linkShortcut(event);
  if (target) return open(target);
  const bounds = link.getBoundingClientRect();
  showLinks ??= linkMenu();
  showLinks(
    url,
    event.detail ? event.clientX : bounds.left,
    event.detail ? event.clientY : bounds.bottom,
    open,
  );
}
document.addEventListener('click', openChatLink);
document.addEventListener('auxclick', openChatLink);

// Before the page draws, so it opens in the theme the owner chose on the last computer.
try {
  for (const [key, value] of Object.entries(ipcRenderer.sendSync('hive:look') ?? {}))
    if (typeof value === 'string') localStorage.setItem(key, value);
} catch {
  // A page without storage keeps the defaults.
}
// Storage gives no event for a change made by its own page, and several settings write to it.
// Compare the few carried values instead, so a choice survives a restart however it was saved.
let sentLook = '';
function reportLook() {
  try {
    const look = pageLook(localStorage);
    const text = JSON.stringify(look);
    if (text === sentLook) return;
    sentLook = text;
    ipcRenderer.send('hive:look-changed', look);
  } catch {
    // Nothing to carry from a page without storage.
  }
}
window.addEventListener('DOMContentLoaded', reportLook);
window.addEventListener('pagehide', reportLook);
window.addEventListener('blur', reportLook);
setInterval(reportLook, 1000);

// Child view bounds are in DIPs while the workspace can zoom independently.
if (process.platform === 'win32') {
  function reserveCaption() {
    const zoom = webFrame.getZoomFactor();
    const style = document.documentElement.style;
    style.setProperty('--controls', Math.ceil(captionWidth / zoom) + 'px');
    style.setProperty('--controls-height', Math.ceil(captionHeight / zoom) + 'px');
  }
  document.addEventListener('DOMContentLoaded', reserveCaption);
  window.addEventListener('resize', reserveCaption);
}

ipcRenderer.on('hive:backgrounding', () => window.dispatchEvent(new Event('hive-backgrounding')));
const windows = process.platform === 'win32' && process.arch === 'x64';
if (windows) {
  function navigate(event: KeyboardEvent | MouseEvent) {
    if (!event.isTrusted || event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
    if (event instanceof KeyboardEvent) {
      if (
        event.key !== 'Enter' ||
        event.repeat ||
        event.isComposing ||
        !(event.target instanceof HTMLInputElement)
      )
        return;
    } else if (!(event.target instanceof HTMLButtonElement)) return;
    if (!event.target.closest('#website-panel:not([inert])')) return;
    const url = chatLink(event.target.dataset.browserUrl);
    if (url) ipcRenderer.send('hive:chat-link', url, 'hive');
  }
  document.addEventListener('keydown', navigate);
  document.addEventListener('click', navigate);
  ipcRenderer.on('hive:terminal-layout', (_event, { height, side, busy, visible }) => {
    const root = document.documentElement;
    if (!root) return;
    root.style.setProperty('--terminal-height', height + 'px');
    root.style.setProperty('--terminal-side', side + 'px');
    root.toggleAttribute('data-browser-visible', side > 0);
    root.toggleAttribute('data-terminal-visible', visible);
    root.toggleAttribute('data-terminal-running', busy);
    window.dispatchEvent(new Event('hive-terminal'));
  });
  document.addEventListener(
    'beforetoggle',
    (e) => {
      if (e.target instanceof HTMLDialogElement && !e.target.open) ipcRenderer.send('hive:hide-terminal');
    },
    true,
  );
}
// No paths, credentials, filesystem operations or general IPC in the renderer.
contextBridge.exposeInMainWorld('hiveDesktop', {
  computer: ipcRenderer.sendSync('hive:computer'),
  computers: {
    list: () => ipcRenderer.invoke('hive:computers'),
    act: (request) => ipcRenderer.invoke('hive:computers-act', request),
    start: (request) => ipcRenderer.invoke('hive:computers-start', request),
    move: (request) => ipcRenderer.invoke('hive:computers-move', request),
    projects: () => ipcRenderer.invoke('hive:computer-projects'),
    onChange: (listener) => {
      const receive = (_event: IpcRendererEvent, value: Computers) => listener(value);
      ipcRenderer.on('hive:computers-changed', receive);
      return () => {
        ipcRenderer.removeListener('hive:computers-changed', receive);
      };
    },
  },
  arcade: {
    ...arcadeMouse(),
    open: () => ipcRenderer.invoke('hive:arcade-open'),
    publish: (frame) => ipcRenderer.send('hive:arcade-frame', frame),
    close: () => ipcRenderer.send('hive:arcade-close'),
    onAction: (listener) => {
      const receive = (_event: IpcRendererEvent, action: unknown) => {
        if (action === 'ready' || action === 'closed') listener(action);
        else if (
          action &&
          typeof action === 'object' &&
          'review' in action &&
          typeof action.review === 'number'
        )
          listener({ review: action.review });
      };
      ipcRenderer.on('hive:arcade-action', receive);
      return () => {
        ipcRenderer.removeListener('hive:arcade-action', receive);
      };
    },
  },
  ...(windows
    ? {
        terminal: () => ipcRenderer.send('hive:terminal'),
        closeBrowser: () => ipcRenderer.send('hive:close-browser'),
        terminalShortcut: (keys: string[]) => ipcRenderer.send('hive:terminal-shortcut', keys),
        background: (next?: import('../../../packages/contracts/src/updates.ts').DesktopSettings) =>
          ipcRenderer.invoke('hive:background', next),
      }
    : {}),
  customTitle: process.platform === 'win32',
  appearance: (dark: boolean) => ipcRenderer.send('hive:appearance', dark),
  draftsChanged: (dirty: boolean) => {
    if (typeof dirty === 'boolean') ipcRenderer.send('hive:drafts-changed', dirty);
  },
  projects: (accountId) => ipcRenderer.invoke('hive:projects', accountId),
  searchFolders: (query) => ipcRenderer.invoke('hive:search-folders', query),
  suggestProject: (query, account) => ipcRenderer.invoke('hive:suggest-project', query, account),
  cancelSuggestion: () => ipcRenderer.send('hive:cancel-suggestion'),
  onFolderReady: (listener) => {
    const ready = (_event: Electron.IpcRendererEvent, name: string) => listener(name);
    ipcRenderer.on('hive:folder-ready', ready);
    return () => {
      ipcRenderer.removeListener('hive:folder-ready', ready);
    };
  },
  openProject: (request, moveChat) => ipcRenderer.invoke('hive:open-project', request, moveChat),
  projectThreads: () => ipcRenderer.invoke('hive:project-threads'),
  moveThread: (thread, project) => ipcRenderer.invoke('hive:move-thread', thread, project),
  onOpenProject: (listener) => {
    const open = () => listener();
    ipcRenderer.on('hive:show-projects', open);
    return () => {
      ipcRenderer.removeListener('hive:show-projects', open);
    };
  },
  forgetMicrophone: () => ipcRenderer.invoke('hive:forget-microphone'),
  update: (action: UpdateAction, expectedBuild?: number, scrollTop?: number) =>
    ipcRenderer.invoke('hive:update', action, expectedBuild, scrollTop),
} satisfies DesktopBridge);

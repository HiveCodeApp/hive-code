import type { DesktopBridge, UpdateAction } from '../../../packages/contracts/src/updates.ts';
import type { Computers } from '../../../packages/contracts/src/computers.ts';
import { captionHeight, captionWidth } from './caption.ts';
import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron';

// Only forward a real click, keyboard activation or middle click. Keep the
// renderer without a general-purpose browser launcher and deny all popups.
function openChatLink(event: MouseEvent) {
  if (!event.isTrusted || event.defaultPrevented || !(event.target instanceof Element)) return;
  if (event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
  const link = event.target.closest('a.chat-link[href]');
  if (!link) return;
  event.preventDefault();
  ipcRenderer.send('hive:chat-link', link.getAttribute('href'));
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

const windows = process.platform === 'win32' && process.arch === 'x64';
if (windows) {
  ipcRenderer.on('hive:backgrounding', () => window.dispatchEvent(new Event('hive-backgrounding')));
  ipcRenderer.on('hive:terminal-layout', (_event, { height, busy, visible }) => {
    const root = document.documentElement;
    if (!root) return;
    root.style.setProperty('--terminal-height', height + 'px');
    root.toggleAttribute('data-terminal-visible', visible);
    root.toggleAttribute('data-terminal-running', busy);
    window.dispatchEvent(new Event('hive-terminal'));
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        !e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.code !== 'Backquote' ||
        document.querySelector('dialog[open]')
      )
        return;
      e.preventDefault();
      if (!e.repeat) ipcRenderer.send('hive:terminal');
    },
    true,
  );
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
    onChange: (listener) => {
      const receive = (_event: IpcRendererEvent, value: Computers) => listener(value);
      ipcRenderer.on('hive:computers-changed', receive);
      return () => {
        ipcRenderer.removeListener('hive:computers-changed', receive);
      };
    },
  },
  arcade: {
    ...(process.platform === 'win32'
      ? { prepareRawMouse: () => ipcRenderer.invoke('arcade:prepare-mouse') }
      : {}),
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
  openProject: (request) => ipcRenderer.invoke('hive:open-project', request),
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

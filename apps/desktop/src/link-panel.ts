import { type BrowserWindow, WebContentsView, dialog, shell } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chatLink } from '../../../packages/contracts/src/chat-link.ts';
import { captionHeight } from './caption.ts';

export function openExternalLink(value: unknown) {
  const url = chatLink(value);
  if (url)
    void shell
      .openExternal(url)
      .catch(() =>
        dialog.showErrorBox('Could not open link', 'Check your default browser settings and try again.'),
      );
}

// Only the local toolbar gets a preload. The page has no access to Hive, the
// terminal or their sessions, even when it points at the workspace's own origin.
export function linkPanel(win: BrowserWindow, folder: string, dark: boolean, close: () => void, layer = 0) {
  const page = pathToFileURL(join(folder, 'terminal', 'link-panel.html')).href;
  const isolated = { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false };
  const frame = new WebContentsView({
    webPreferences: {
      ...isolated,
      partition: 'hive-terminal',
      preload: join(folder, 'terminal', 'link-panel-preload.cjs'),
    },
  });
  frame.setBackgroundColor(dark ? '#151619' : '#fffefa');
  const toolbar = frame.webContents;
  const view = new WebContentsView({
    webPreferences: { ...isolated, partition: 'hive-link-panel', disableDialogs: true },
  });
  const wc = view.webContents;
  const session = wc.session;
  session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  session.setPermissionCheckHandler(() => false);
  const denyDownload = (event: Electron.Event) => event.preventDefault();
  session.on('will-download', denyDownload);
  for (const contents of [toolbar, wc]) {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-frame-navigate', (event) => {
      if (contents === toolbar || !chatLink(event.url)) event.preventDefault();
    });
    contents.on('will-redirect', (event) => {
      if (contents === toolbar || !chatLink(event.url)) event.preventDefault();
    });
    contents.on('render-process-gone', close);
  }

  let current = '',
    failed = false;
  function sync() {
    if (!toolbar.isDestroyed() && current)
      toolbar.send('panel:state', { dark, origin: new URL(current).origin, failed });
  }
  toolbar.ipc.on('panel:action', (event, action) => {
    if (event.senderFrame !== toolbar.mainFrame || event.senderFrame.url !== page) return;
    if (action === 'close') close();
    if (action === 'external') openExternalLink(current);
  });
  toolbar.on('did-finish-load', sync);
  function navigated(url: string) {
    const safe = chatLink(url);
    if (!safe) return;
    current = safe;
    failed = false;
    sync();
    view.setVisible(true);
  }
  wc.on('did-navigate', (_, url) => navigated(url));
  wc.on('did-navigate-in-page', (_, url, main) => {
    if (main) navigated(url);
  });
  wc.on('did-fail-load', (_, code, _reason, _url, main) => {
    if (!main || code === -3) return; // A newer navigation can cancel this one.
    failed = true;
    view.setVisible(false);
    sync();
  });
  win.contentView.addChildView(frame, layer);
  win.contentView.addChildView(view, layer + 1);
  const ready = toolbar.loadURL(page);
  return {
    ready,
    open(url: string) {
      // Never show the previous site under the next site's origin.
      view.setVisible(false);
      current = url;
      failed = false;
      sync();
      void wc.loadURL(url).catch(() => {
        if (wc.isDestroyed() || current !== url || wc.isLoading()) return;
        failed = true;
        sync();
      });
    },
    theme(next: boolean) {
      dark = next;
      sync();
    },
    layout(width: number, height: number, progress: number) {
      // Reserve room for the sidebar and conversation on desktop.
      const size = Math.round(Math.min(width * 0.46, Math.max(320, width - 655)));
      const inset = Math.round(size * progress);
      const h = Math.max(40, height - captionHeight);
      frame.setBounds({ x: width - inset, y: captionHeight, width: size, height: h });
      view.setBounds({ x: width - inset + 1, y: captionHeight + 39, width: size - 1, height: h - 39 });
      return inset;
    },
    destroy() {
      session.removeListener('will-download', denyDownload);
      if (!win.isDestroyed()) {
        win.contentView.removeChildView(view);
        win.contentView.removeChildView(frame);
      }
      if (!wc.isDestroyed()) wc.close();
      if (!toolbar.isDestroyed()) toolbar.close();
    },
  };
}

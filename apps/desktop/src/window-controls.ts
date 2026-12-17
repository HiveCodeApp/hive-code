import { type BrowserWindow, WebContentsView } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { captionAction, captionHeight, captionWidth, type CaptionState } from './caption.ts';

// A sibling renderer stays interactive above modal backdrops, even while the
// workspace is loading or unresponsive. It has no access to the project session.
export async function windowControls(
  win: BrowserWindow,
  folder: string,
  dark: boolean,
  active = () => win.webContents,
) {
  const page = pathToFileURL(join(folder, 'caption.html')).href;
  const view = new WebContentsView({
    webPreferences: {
      preload: join(folder, 'caption-preload.cjs'),
      partition: 'hive-caption',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  const wc = view.webContents;
  wc.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  wc.session.setPermissionCheckHandler(() => false);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  wc.on('will-redirect', (event) => event.preventDefault());
  wc.ipc.on('caption:action', (event, action) => {
    if (win.isDestroyed() || !view.getVisible()) return;
    // Return typing to the workspace first, so it has focus after a resize or restore.
    if (wc.isFocused()) active().focus();
    captionAction(win, wc, page, event, action);
  });
  view.setBackgroundColor('#00000000');
  win.contentView.addChildView(view);

  let htmlFullscreen = false;
  function layout() {
    const { width } = win.contentView.getBounds();
    view.setBounds({ x: width - captionWidth, y: 0, width: captionWidth, height: captionHeight });
  }
  function sync() {
    if (win.isDestroyed() || wc.isDestroyed()) return;
    view.setVisible(!htmlFullscreen && !win.isFullScreen());
    layout();
    wc.send('caption:state', {
      dark,
      maximized: win.isMaximized(),
      focused: win.isFocused(),
    } satisfies CaptionState);
  }
  win.contentView.on('bounds-changed', layout);
  win.on('maximize', sync);
  win.on('unmaximize', sync);
  win.on('focus', sync);
  win.on('blur', sync);
  win.on('enter-full-screen', sync);
  win.on('leave-full-screen', sync);
  win.webContents.on('enter-html-full-screen', () => {
    htmlFullscreen = true;
    sync();
  });
  win.webContents.on('leave-html-full-screen', () => {
    htmlFullscreen = false;
    sync();
  });
  win.once('closed', () => {
    if (!wc.isDestroyed()) wc.close();
  });
  wc.on('did-finish-load', sync);
  wc.on('render-process-gone', () => {
    // Reload outside the crash event. The window would otherwise lose its buttons.
    setTimeout(() => {
      if (!win.isDestroyed() && !wc.isDestroyed()) void wc.loadURL(page).catch(() => {});
    }, 250);
  });
  layout();
  await wc.loadURL(page);
  return {
    /** Back above views added since, such as a page cover. */
    raise() {
      if (!win.isDestroyed()) win.contentView.addChildView(view);
    },
    theme(next: boolean) {
      dark = next;
      sync();
    },
  };
}

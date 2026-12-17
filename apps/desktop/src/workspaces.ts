import { WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import { thisComputer } from '../../../packages/contracts/src/computers.ts';

// The window owns This PC. Keep one server underneath the terminal and
// caption, even while hidden. Each document stays at its own loopback origin.
export function workspaces(
  win: BrowserWindow,
  preferences: Electron.WebPreferences,
  configure: (page: WebContents) => void,
) {
  let server: { id: string; view: WebContentsView } | undefined;
  const local = win.webContents;
  let foreground = local;
  const active = () => foreground;
  const page = (id: string) =>
    id === thisComputer ? local : server?.id === id ? server.view.webContents : undefined;
  function layout() {
    const { width, height } = win.contentView.getBounds();
    server?.view.setBounds({ x: 0, y: 0, width, height });
  }
  function remove() {
    if (!server) return;
    const { view } = server;
    server = undefined;
    foreground = local;
    if (!win.isDestroyed()) win.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }
  function ensure(id: string) {
    const existing = page(id);
    if (existing) return existing;
    remove();
    const view = new WebContentsView({ webPreferences: preferences });
    server = { id, view };
    view.webContents.setAudioMuted(true);
    configure(view.webContents);
    view.setVisible(false);
    win.contentView.addChildView(view, 0);
    layout();
    return view.webContents;
  }
  function show(id: string) {
    const next = page(id);
    if (!next) throw Error('Workspace is no longer open');
    const previous = active();
    if (previous !== next) {
      previous.send('hive:backgrounding');
      previous.setAudioMuted(true);
      foreground = next;
      server?.view.setVisible(next !== local);
      next.setAudioMuted(false);
      next.focus();
    }
  }
  win.contentView.on('bounds-changed', layout);
  win.once('closed', remove);
  configure(local);
  return {
    active,
    page,
    ensure,
    show,
    remove,
    get server() {
      return server?.id;
    },
  };
}

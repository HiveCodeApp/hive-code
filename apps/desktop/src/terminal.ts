import { type BrowserWindow, WebContentsView, systemPreferences } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { input, projectShell, runConsole } from './terminal-runtime.ts';
import type { ConsoleCommand } from '../../../packages/contracts/src/console-command.ts';
import { defaultTerminal } from '../../../packages/contracts/src/shortcut-keys.ts';

type Panel = {
  view: WebContentsView;
  title: string;
  login: boolean;
  runtime?: ReturnType<typeof runConsole>;
  ended: boolean;
};

// The project renderer can toggle a panel, never drive it. Only a local
// terminal document in its own sandbox has a channel to its own process.
export function terminalDock(win: BrowserWindow, folder: string, root: string, dark: boolean) {
  const page = pathToFileURL(join(folder, 'terminal', 'terminal.html')).href;
  let shell: Panel | undefined, login: Panel | undefined, front: Panel | undefined;
  let visible = false,
    progress = 0,
    timer: NodeJS.Timeout | undefined;
  const closing = new Set<Promise<void>>();
  let shortcut = defaultTerminal;
  const send = (panel: Panel, event: object) => {
    if (!panel.view.webContents.isDestroyed()) panel.view.webContents.send('console:event', event);
  };
  function state(panel: Panel) {
    send(panel, { kind: 'state', dark, title: panel.title, login: panel.login, shortcut });
  }
  function layout() {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    const h = Math.min(420, Math.round(height * 0.38));
    const inset = Math.round(h * progress);
    front?.view.setBounds({ x: 0, y: height - inset, width, height: h });
    win.webContents.send('hive:terminal-layout', {
      visible,
      busy: busy(),
      height: inset / win.webContents.getZoomFactor(),
    });
  }
  function destroy(panel: Panel) {
    if (shell === panel) shell = undefined;
    if (login === panel) login = undefined;
    if (front === panel) front = undefined;
    if (!win.isDestroyed()) win.contentView.removeChildView(panel.view);
    if (!panel.view.webContents.isDestroyed()) panel.view.webContents.close();
    if (panel.runtime) {
      const stopped = panel.runtime.stop();
      closing.add(stopped);
      void stopped.finally(() => closing.delete(stopped));
    }
  }
  function animate(show: boolean) {
    if (timer) clearInterval(timer);
    visible = show;
    const start = performance.now(),
      from = progress,
      to = show ? 1 : 0;
    const duration = systemPreferences.getAnimationSettings().prefersReducedMotion
      ? 0
      : 190 * Math.abs(to - from);
    const step = () => {
      const fraction = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      progress = to + (from - to) * (1 - fraction) ** 3;
      layout();
      if (fraction < 1) return;
      clearInterval(timer);
      timer = undefined;
      if (!visible && front) {
        if (front.ended) destroy(front);
        else front.view.setVisible(false);
      }
    };
    timer = setInterval(step, 16);
    step();
  }
  function reveal(panel: Panel) {
    if (front && front !== panel) front.view.setVisible(false);
    front = panel;
    panel.view.setVisible(true);
    animate(true);
    panel.view.webContents.focus();
    send(panel, { kind: 'focus' });
  }
  function hide() {
    if (!visible) return;
    animate(false);
    win.webContents.focus();
  }
  function busy() {
    return !!((shell && !shell.ended) || (login && !login.ended));
  }
  async function open(spec: ConsoleCommand, isLogin: boolean) {
    const view = new WebContentsView({
      webPreferences: {
        preload: join(folder, 'terminal', 'preload.cjs'),
        partition: 'hive-terminal',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    const wc = view.webContents;
    const panel: Panel = { view, login: isLogin, title: spec.title, ended: false };
    if (isLogin) login = panel;
    else shell = panel;
    view.setVisible(false);
    win.contentView.addChildView(view);
    const [width, height] = win.getContentSize();
    view.setBounds({ x: 0, y: height, width, height: Math.min(420, Math.round(height * 0.38)) });
    wc.session.setPermissionRequestHandler((_wc, _perm, done) => done(false));
    wc.session.setPermissionCheckHandler(() => false);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-redirect', (e) => e.preventDefault());
    wc.once('render-process-gone', () => {
      if (front === panel) hide();
      destroy(panel);
    });
    wc.ipc.on('console:command', (event, kind, a, b) => {
      if (
        event.senderFrame !== wc.mainFrame ||
        event.senderFrame.url !== page ||
        panel !== (isLogin ? login : shell)
      )
        return;
      if (kind === 'ready' && !panel.runtime && !panel.ended) {
        const size = input('resize', a, b);
        if (size?.kind !== 'resize') return;
        state(panel);
        const ended = (success: boolean) => {
          if (panel !== (isLogin ? login : shell)) return;
          panel.ended = true;
          panel.runtime = undefined;
          send(panel, { kind: 'exit', success });
          if (front !== panel || !visible) destroy(panel);
          else if (isLogin && success) hide();
          layout();
        };
        try {
          const session = (panel.runtime = runConsole(folder, root, spec, size.cols, size.rows, (value) =>
            send(panel, { kind: 'data', value }),
          ));
          void session.exit.then(ended);
        } catch {
          ended(false);
        }
        return;
      }
      if (kind === 'ack' || (visible && front === panel)) {
        if (kind === 'hide') return hide();
        if (kind === 'end') {
          panel.ended = true;
          hide();
          return;
        }
        const message = input(kind, a, b);
        if (message && !panel.ended) panel.runtime?.send(message);
      }
    });
    try {
      await wc.loadURL(page);
      if ((isLogin ? login : shell) === panel && (!login || isLogin)) reveal(panel);
    } catch {
      if ((isLogin ? login : shell) === panel) destroy(panel);
      throw Error('Terminal could not open.');
    }
  }
  win.on('resize', layout);
  win.webContents.on('did-finish-load', layout);
  return {
    busy,
    hide,
    shortcut(keys: string[]) {
      shortcut = keys;
      if (shell) state(shell);
      if (login) state(login);
    },
    theme(value: boolean) {
      dark = value;
      if (shell) state(shell);
      if (login) state(login);
    },
    async toggle(cwd: string, canStart: boolean) {
      if (visible) return hide();
      const current = login ?? shell;
      if (current && !current.ended) return reveal(current);
      if (current) destroy(current);
      if (shell && !shell.ended) return reveal(shell);
      if (shell) destroy(shell);
      if (canStart) return open(projectShell(cwd), false);
    },
    async login(spec: ConsoleCommand) {
      if (login && !login.ended) {
        reveal(login);
        throw Error('Finish the open sign-in first.');
      }
      if (login) destroy(login);
      if (shell?.ended) destroy(shell);
      await open(spec, true);
    },
    async close() {
      clearInterval(timer);
      if (login) destroy(login);
      if (shell) destroy(shell);
      visible = false;
      progress = 0;
      layout();
      await Promise.all(closing);
    },
  };
}

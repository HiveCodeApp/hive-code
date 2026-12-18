import { type BrowserWindow, WebContentsView, systemPreferences } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { thisComputer } from '../../../packages/contracts/src/computers.ts';
import { terminalLink } from './terminal-link.ts';
import { linkPanel, openExternalLink } from './link-panel.ts';
import { input, runConsole } from './terminal-runtime.ts';
import type { ConsoleCommand } from '../../../packages/contracts/src/console-command.ts';
import { defaultTerminal } from '../../../packages/contracts/src/shortcut-keys.ts';

type Panel = {
  /** The computer a shell belongs to. Shells on other computers stay open in the background. */
  computer: string;
  view: WebContentsView;
  title: string;
  login: boolean;
  runtime?: ReturnType<typeof runConsole>;
  ended: boolean;
};

// Both edges use the same easing and reverse from the current frame.
function slide(layout: () => void, hidden: () => void) {
  let timer: NodeJS.Timeout | undefined;
  let progress = 0;
  function stop() {
    clearInterval(timer);
    timer = undefined;
  }
  return {
    get progress() {
      return progress;
    },
    reset() {
      stop();
      progress = 0;
    },
    animate(show: boolean) {
      stop();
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
        stop();
        if (!show) hidden();
      };
      timer = setInterval(step, 16);
      step();
    },
  };
}

// The project renderer can toggle a panel, never drive it. Only a local
// terminal document in its own sandbox has a channel to its own process.
export function terminalDock(
  win: BrowserWindow,
  folder: string,
  root: string,
  dark: boolean,
  active = () => win.webContents,
  layer = () => 0,
) {
  const page = pathToFileURL(join(folder, 'terminal', 'terminal.html')).href;
  const shells = new Map<string, Panel>();
  let computer: string = thisComputer;
  let login: Panel | undefined, front: Panel | undefined;
  let visible = false;
  let browser: ReturnType<typeof linkPanel> | undefined;
  const bottom = slide(layout, () => {
    if (!front) return;
    if (front.ended) destroy(front);
    else front.view.setVisible(false);
  });
  function disposeBrowser() {
    browser?.destroy();
    browser = undefined;
  }
  const right = slide(layout, disposeBrowser);
  function closeBrowser() {
    if (!browser) return;
    right.animate(false);
    if (visible && front) {
      front.view.webContents.focus();
      send(front, { kind: 'focus' });
    }
  }
  const closing = new Set<Promise<void>>();
  let shortcut = defaultTerminal;
  const send = (panel: Panel, event: object) => {
    if (!panel.view.webContents.isDestroyed()) panel.view.webContents.send('console:event', event);
  };
  function state(panel: Panel) {
    send(panel, { kind: 'state', dark, title: panel.title, login: panel.login, shortcut });
  }
  function layout() {
    if (win.isDestroyed() || active().isDestroyed()) return;
    const [width, height] = win.getContentSize();
    const h = Math.min(420, Math.round(height * 0.38));
    const inset = Math.round(h * bottom.progress);
    const side = browser?.layout(width, height, right.progress) ?? 0;
    front?.view.setBounds({ x: 0, y: height - inset, width: width - side, height: h });
    active().send('hive:terminal-layout', {
      visible,
      busy: busy(),
      height: inset / active().getZoomFactor(),
      side: side / active().getZoomFactor(),
    });
  }
  function destroy(panel: Panel) {
    if (shells.get(panel.computer) === panel) shells.delete(panel.computer);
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
  function reveal(panel: Panel) {
    if (front && front !== panel) {
      front.view.setVisible(false);
      if (browser) right.animate(false);
    }
    front = panel;
    panel.view.setVisible(true);
    visible = true;
    bottom.animate(true);
    panel.view.webContents.focus();
    send(panel, { kind: 'focus' });
  }
  function openLink(href: unknown, target: unknown) {
    const link = terminalLink(href, target);
    if (!link) return;
    if (link.target === 'external') return openExternalLink(link.url);
    const preview = (browser ??= linkPanel(win, folder, dark, closeBrowser, layer()));
    layout();
    preview.open(link.url);
    // Slide the local controls and page in together, even on a cold start.
    void preview.ready.then(
      () => {
        if (browser === preview) right.animate(true);
      },
      () => {
        if (browser === preview) closeBrowser();
      },
    );
  }
  function hide() {
    if (!visible) return closeBrowser();
    visible = false;
    closeBrowser();
    bottom.animate(false);
    active().focus();
  }
  function busy() {
    return !!(login && !login.ended) || [...shells.values()].some((shell) => !shell.ended);
  }
  async function open(spec: ConsoleCommand, isLogin: boolean) {
    const known = () => (isLogin ? login : shells.get(panel.computer)) === panel;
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
    const panel: Panel = { computer, view, login: isLogin, title: spec.title, ended: false };
    if (isLogin) login = panel;
    else shells.set(computer, panel);
    view.setVisible(false);
    // Keep the window controls above both terminal views.
    win.contentView.addChildView(view, layer());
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
      if (event.senderFrame !== wc.mainFrame || event.senderFrame.url !== page || !known()) return;
      if (kind === 'ready' && !panel.runtime && !panel.ended) {
        const size = input('resize', a, b);
        if (size?.kind !== 'resize') return;
        state(panel);
        const ended = (success: boolean) => {
          if (!known()) return;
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
        if (kind === 'link') return openLink(a, b);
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
      if (known() && panel.computer === computer && (!login || isLogin)) reveal(panel);
    } catch {
      if (known()) destroy(panel);
      throw Error('Terminal could not open.');
    }
  }
  win.once('closed', () => {
    bottom.reset();
    right.reset();
    disposeBrowser();
  });
  win.on('resize', layout);
  win.webContents.on('did-finish-load', layout);
  return {
    busy,
    openLink,
    closeBrowser,
    layout,
    hide,
    shortcut(keys: string[]) {
      shortcut = keys;
      for (const shell of shells.values()) state(shell);
      if (login) state(login);
    },
    theme(value: boolean) {
      dark = value;
      browser?.theme(value);
      for (const shell of shells.values()) state(shell);
      if (login) state(login);
    },
    /** The window shows another computer. Its shell opens next time. */
    use(next: string) {
      if (next === computer) return;
      if (!front?.login) hide();
      computer = next;
    },
    async toggle(start: () => ConsoleCommand | Promise<ConsoleCommand>, canStart: boolean) {
      if (visible) return hide();
      const shell = shells.get(computer);
      const current = login ?? shell;
      if (current && !current.ended) return reveal(current);
      if (current) destroy(current);
      if (shell && !shell.ended) return reveal(shell);
      if (shell) destroy(shell);
      if (canStart) return open(await start(), false);
    },
    async login(spec: ConsoleCommand) {
      if (login && !login.ended) {
        reveal(login);
        throw Error('Finish the open sign-in first.');
      }
      if (login) destroy(login);
      for (const shell of shells.values()) if (shell.ended) destroy(shell);
      await open(spec, true);
    },
    /** With a computer, only its shell. Shells elsewhere and an open sign-in there go on. */
    async close(only?: string) {
      if (only !== undefined) {
        const shell = shells.get(only);
        if (login?.computer === only) destroy(login);
        if (shell) destroy(shell);
        if (front) return void (await Promise.all(closing));
      }
      bottom.reset();
      right.reset();
      disposeBrowser();
      if (only === undefined) {
        if (login) destroy(login);
        for (const shell of [...shells.values()]) destroy(shell);
      }
      visible = false;
      layout();
      await Promise.all(closing);
    },
  };
}

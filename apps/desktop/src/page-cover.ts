import { type BrowserWindow, WebContentsView } from 'electron';
import { coverPage, waitForChat } from './cover-content.ts';

// A minimized window can suspend animation frames. Never leave the cover
// intercepting input because its renderer stopped responding.
async function bounded(work: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work.catch(() => {}),
      new Promise((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Opening a chat on another computer, or in another project, loads a new page in
// the window. Without a cover the owner watches the old page vanish, the loading
// bee and an empty workspace before the chat appears. The cover holds a still of
// the old page until the new one shows the chat, then fades out over it.

export function pageCover(options: {
  win: BrowserWindow;
  active: () => Electron.WebContents;
  /** The page can be judged: one of Hive's own. */
  allowed(url: string): boolean;
  /** Puts views that must stay usable, such as the window buttons, back above the cover. */
  raise?(): void;
  /** Longest wait for the new page before the cover goes anyway. */
  limitMs?: number;
}) {
  const { win, allowed, raise, limitMs = 6000 } = options;
  let view: WebContentsView | undefined;
  let depth = 0;
  let revision = 0;
  let preparing: Promise<void> | undefined;

  const layout = () => {
    if (!view || win.isDestroyed()) return;
    const { width, height } = win.contentView.getBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };

  async function show(signal: AbortSignal) {
    if (view || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    if (!allowed(options.active().getURL())) return;
    const capture = options
      .active()
      .capturePage()
      .catch(() => undefined);
    const next = new WebContentsView({
      webPreferences: {
        partition: 'hive-cover',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    const wc = next.webContents;
    // A capture or decode can stall when the window is occluded. Never
    // attach a late still over a project that has already opened.
    signal.addEventListener(
      'abort',
      () => {
        if (view !== next && !wc.isDestroyed()) wc.close();
      },
      { once: true },
    );
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (event) => event.preventDefault());
    next.setBackgroundColor('#00000000');
    try {
      const [jpeg] = await Promise.all([
        capture.then((still) => still && !still.isEmpty() && still.toJPEG(92).toString('base64')),
        wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(coverPage)),
      ]);
      if (signal.aborted) return;
      if (!jpeg || win.isDestroyed() || !depth) return wc.close();
      await wc.executeJavaScript(`window.showStill('${jpeg}')`);
    } catch {
      if (!wc.isDestroyed()) wc.close();
      return;
    }
    if (signal.aborted) return;
    if (win.isDestroyed() || !depth) return wc.close();
    view = next;
    win.contentView.addChildView(next);
    raise?.();
    layout();
    win.contentView.on('bounds-changed', layout);
  }

  async function hide() {
    depth = Math.max(0, depth - 1);
    if (depth || !view) return;
    const leaving = view;
    const change = revision;
    const page = options.active();
    if (!win.isDestroyed() && allowed(page.getURL()))
      await bounded(page.executeJavaScript(waitForChat(limitMs)), limitMs);
    // Another change began while this one waited. It removes the cover.
    if (change !== revision || view !== leaving) return;
    view = undefined;
    win.contentView.off('bounds-changed', layout);
    if (!leaving.webContents.isDestroyed())
      await bounded(leaving.webContents.executeJavaScript('window.fade()'), 250);
    if (!win.isDestroyed()) win.contentView.removeChildView(leaving);
    leaving.webContents.close();
  }

  /** Runs `change` behind a still of the current page, and shows the result once it is ready. */
  async function during<T>(change: () => Promise<T>): Promise<T> {
    revision++;
    depth++;
    try {
      if (!preparing) {
        const capture = new AbortController();
        preparing = bounded(show(capture.signal), 900).finally(() => {
          capture.abort();
          preparing = undefined;
        });
      }
      await preparing;
      return await change();
    } finally {
      await hide();
    }
  }

  return { during };
}

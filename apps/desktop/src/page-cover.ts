import { type BrowserWindow, WebContentsView } from 'electron';

// Opening a chat on another computer, or in another project, loads a new page in
// the window. Without a cover the owner watches the old page vanish, the loading
// bee and an empty workspace before the chat appears. The cover holds a still of
// the old page until the new one shows the chat, then fades out over it.

/** The new page shows its chat, an unavailable project or the account screen. */
const readyCheck = `(() => {
  const root = document.getElementById('root');
  if (!root || !root.firstElementChild || document.querySelector('.hive-loading')) return false;
  return !document.querySelector('.conversation[aria-busy="true"]');
})()`;

const coverPage = (jpeg: string) => `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
  img { display: block; width: 100vw; height: 100vh; user-select: none; -webkit-user-drag: none; }
  body { transition: opacity 240ms ease-in; }
  body.gone { opacity: 0; }
  @media (prefers-reduced-motion: reduce) { body { transition: none; } }
</style>
<script>
  window.fade = () => new Promise((done) => {
    document.body.classList.add('gone');
    setTimeout(done, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260);
  });
</script></head>
<body><img alt="" src="data:image/jpeg;base64,${jpeg}"></body></html>`;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function pageCover(options: {
  win: BrowserWindow;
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

  const layout = () => {
    if (!view || win.isDestroyed()) return;
    const { width, height } = win.contentView.getBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };

  async function show() {
    depth++;
    if (view || depth > 1 || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    if (!allowed(win.webContents.getURL())) return;
    const still = await win.webContents.capturePage().catch(() => undefined);
    if (!still || still.isEmpty() || win.isDestroyed() || !depth) return;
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
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (event) => event.preventDefault());
    next.setBackgroundColor('#00000000');
    try {
      await wc.loadURL(
        'data:text/html;charset=utf-8,' + encodeURIComponent(coverPage(still.toJPEG(92).toString('base64'))),
      );
    } catch {
      wc.close();
      return;
    }
    if (win.isDestroyed() || !depth) return wc.close();
    view = next;
    win.contentView.addChildView(next);
    raise?.();
    layout();
    win.contentView.on('bounds-changed', layout);
  }

  /** The window's page has drawn something worth showing. */
  async function settled() {
    const page = win.webContents;
    const end = Date.now() + limitMs;
    while (Date.now() < end && !win.isDestroyed()) {
      if (!page.isLoading() && allowed(page.getURL())) {
        const ready = await page.executeJavaScript(readyCheck).catch(() => false);
        if (ready) break;
      }
      await pause(50);
    }
    if (win.isDestroyed()) return;
    // Let the chat paint and scroll into place before it shows.
    await page
      .executeJavaScript(
        'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
      )
      .catch(() => {});
  }

  async function hide() {
    depth = Math.max(0, depth - 1);
    if (depth || !view) return;
    const leaving = view;
    await settled();
    // Another change began while this one waited. It removes the cover.
    if (depth || view !== leaving) return;
    view = undefined;
    win.contentView.off('bounds-changed', layout);
    await leaving.webContents.executeJavaScript('window.fade()').catch(() => {});
    if (!win.isDestroyed()) win.contentView.removeChildView(leaving);
    leaving.webContents.close();
  }

  /** Runs `change` behind a still of the current page, and shows the result once it is ready. */
  async function during<T>(change: () => Promise<T>): Promise<T> {
    await show();
    try {
      return await change();
    } finally {
      await hide();
    }
  }

  return { during };
}

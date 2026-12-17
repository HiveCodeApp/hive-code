import { arcadePointerLock } from './arcade-input.ts';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import type { ArcadeAction } from '../../../packages/contracts/src/updates.ts';
import { parseArcadeFrame } from '../../../packages/extensions/src/popout.ts';

type Panel = {
  focus(): Promise<boolean>;
  publish(value: unknown): void;
  close(): void;
};

function raise(window: BrowserWindow) {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

export function arcadeWindow(
  owner: BrowserWindow,
  folder: string,
  active: () => boolean,
  create: (options: BrowserWindowConstructorOptions) => BrowserWindow,
  workspace = () => owner.webContents,
) {
  let current: Panel | undefined;
  function notify(action: ArcadeAction) {
    if (!owner.isDestroyed() && !workspace().isDestroyed() && !workspace().isCrashed())
      workspace().send('hive:arcade-action', action);
  }
  const close = () => current?.close();
  owner.on('closed', close);
  owner.on('hide', close);
  owner.webContents.on('render-process-gone', close);
  owner.webContents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) close();
  });

  async function open(origin: string) {
    try {
      if (current) return current.focus();
      const page = origin + '/arcade';
      const popup = create({
        title: 'Agent Arcade',
        width: 820,
        height: 660,
        minWidth: 520,
        minHeight: 460,
        show: false,
        backgroundColor: '#151619',
        icon: join(folder, 'icon.png'),
        autoHideMenuBar: true,
        webPreferences: {
          preload: join(folder, 'arcade-preload.cjs'),
          partition: 'hive-arcade-' + randomUUID(),
          sandbox: true,
          contextIsolation: true,
          webSecurity: true,
          nodeIntegration: false,
          webviewTag: false,
        },
      });
      const wc = popup.webContents;
      const session = wc.session;
      const canLock = arcadePointerLock(popup, wc, (url) => url === page);
      let loaded = false;
      let listening = false;
      let shown = false;
      let revision: number | undefined;
      let settle!: (success: boolean) => void;
      const pending = new Promise<boolean>((resolve) => {
        settle = resolve;
      });
      const panel: Panel = {
        focus() {
          if (shown) raise(popup);
          return pending;
        },
        publish(value) {
          const frame = parseArcadeFrame(value);
          if (!frame) return finish();
          if (!shown || wc.isDestroyed() || wc.getURL() !== page) return;
          revision = frame.notice?.revision;
          wc.send('arcade:frame', frame);
        },
        close: finish,
      };
      current = panel;
      const timeout = setTimeout(finish, 12_000);
      function finish() {
        if (current !== panel) return;
        current = undefined;
        clearTimeout(timeout);
        settle(false);
        if (!popup.isDestroyed()) popup.destroy();
        session.webRequest.onBeforeRequest(null);
        session.setPermissionCheckHandler(null);
        session.setPermissionRequestHandler(null);
        notify('closed');
      }
      function ready() {
        if (current !== panel || !listening || !loaded || shown) return;
        if (!active() || wc.isDestroyed() || wc.getURL() !== page) return finish();
        clearTimeout(timeout);
        shown = true;
        raise(popup);
        notify('ready');
        settle(true);
      }

      // The partition is unique to this window and has no owner session cookie.
      // Its only network inputs are the arcade document and packaged static assets.
      popup.removeMenu();
      session.webRequest.onBeforeRequest(({ method, resourceType, url }, respond) => {
        const allowed =
          resourceType === 'mainFrame'
            ? !loaded && url === page
            : resourceType !== 'subFrame' &&
              url.startsWith(origin + '/') &&
              /^\/assets\/[\w-][\w.-]*$/.test(url.slice(origin.length));
        respond({ cancel: method !== 'GET' || !allowed });
      });
      session.on('will-download', (event) => event.preventDefault());
      session.setPermissionCheckHandler(
        (source, permission, from, details) =>
          source === wc &&
          canLock() &&
          permission === 'pointerLock' &&
          details.isMainFrame &&
          (from === origin || from === origin + '/' || from === page) &&
          wc.getURL() === page,
      );
      session.setPermissionRequestHandler((source, permission, respond, details) =>
        respond(
          source === wc &&
            permission === 'pointerLock' &&
            details.isMainFrame &&
            details.requestingUrl === page &&
            wc.getURL() === page &&
            canLock(true),
        ),
      );
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-frame-navigate', (event) => event.preventDefault());
      wc.on('will-navigate', (event) => event.preventDefault());
      wc.on('will-redirect', (event) => event.preventDefault());
      wc.on('did-start-navigation', ({ isMainFrame, isSameDocument, url }) => {
        if (loaded || !isMainFrame || isSameDocument || url !== page) finish();
      });
      wc.once('did-navigate-in-page', finish);
      wc.once('preload-error', finish);
      wc.once('render-process-gone', finish);
      popup.once('closed', finish);
      wc.ipc.on('arcade:action', (event, action: unknown, requested: unknown) => {
        if (current !== panel || event.senderFrame !== wc.mainFrame || event.senderFrame.url !== page) return;
        if (action === 'close') return finish();
        if (action === 'ready') {
          listening = true;
          ready();
        } else if (
          action === 'review' &&
          shown &&
          revision !== undefined &&
          requested === revision &&
          active()
        ) {
          raise(owner);
          notify({ review: revision });
        }
      });
      void popup
        .loadURL(page)
        .then(() => {
          loaded = true;
          ready();
        })
        .catch(finish);
      return pending;
    } catch {
      close();
      return false;
    }
  }
  return { open, close, publish: (value: unknown) => current?.publish(value) };
}

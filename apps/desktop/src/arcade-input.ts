import type { BrowserWindow, WebContents } from 'electron';
import { confineCursor } from './arcade-cursor.ts';

// On Windows, a trusted, focused renderer must prepare each mouse request.
// Only the isolated preload can confirm that Chromium actually locked it.
export function arcadePointerLock(
  win: BrowserWindow,
  contents: WebContents,
  allowed: (url: string) => boolean,
  platform = process.platform,
  confine = confineCursor,
) {
  if (platform !== 'win32') return () => true;
  let until = 0;
  let granted = false;
  let release: (() => void) | undefined;
  const clear = () => {
    until = 0;
    granted = false;
    release?.();
    release = undefined;
    win.off('blur', clear);
    win.off('hide', clear);
    win.off('move', update);
    win.off('resize', update);
  };
  function update() {
    try {
      if (win.isFocused() && contents.isFocused()) {
        const next = confine(win);
        if (next) {
          release = next;
          return true;
        }
      }
    } catch {
      // A missing native binding or a failed clip must leave the game paused.
    }
    clear();
    if (!contents.isDestroyed()) contents.send('arcade:lost-mouse');
    return false;
  }
  contents.on('blur', clear);
  contents.on('did-start-navigation', clear);
  contents.on('render-process-gone', clear);
  contents.on('destroyed', clear);
  contents.ipc.handle('arcade:prepare-mouse', (event) => {
    if (event.senderFrame !== contents.mainFrame || !allowed(contents.getURL()) || !contents.isFocused())
      return false;
    until = performance.now() + 1000;
    return true;
  });
  contents.ipc.handle('arcade:confine-mouse', (event) => {
    if (event.senderFrame !== contents.mainFrame || !allowed(contents.getURL()) || !granted) return false;
    granted = false;
    if (!update()) return false;
    win.on('blur', clear);
    win.on('hide', clear);
    win.on('move', update);
    win.on('resize', update);
    return true;
  });
  contents.ipc.on('arcade:release-mouse', (event) => {
    if (event.senderFrame === contents.mainFrame) clear();
  });
  return (consume = false) => {
    const ready = performance.now() < until && contents.isFocused();
    if (consume) {
      until = 0;
      granted = ready;
    }
    return ready;
  };
}

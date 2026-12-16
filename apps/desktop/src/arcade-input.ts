import type { WebContents } from 'electron';

// On Windows, a trusted, focused renderer must prepare each raw mouse request.
// A saved preference alone never grants permission to a whole window.
export function arcadePointerLock(
  contents: WebContents,
  allowed: (url: string) => boolean,
  platform = process.platform,
) {
  if (platform !== 'win32') return () => true;
  let until = 0;
  const clear = () => {
    until = 0;
  };
  contents.on('blur', clear);
  contents.on('did-start-navigation', clear);
  contents.on('render-process-gone', clear);
  contents.ipc.handle('arcade:prepare-mouse', (event) => {
    if (event.senderFrame !== contents.mainFrame || !allowed(contents.getURL()) || !contents.isFocused())
      return false;
    until = performance.now() + 1000;
    return true;
  });
  return (consume = false) => {
    const ready = performance.now() < until && contents.isFocused();
    if (consume) clear();
    return ready;
  };
}

import { ipcRenderer } from 'electron';

export function arcadeMouse() {
  if (process.platform !== 'win32') return {};
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement) ipcRenderer.send('arcade:release-mouse');
  });
  ipcRenderer.on('arcade:lost-mouse', () => {
    if (document.pointerLockElement) document.exitPointerLock();
  });
  return {
    prepareRawMouse: () => ipcRenderer.invoke('arcade:prepare-mouse'),
    confineMouse: async () => !!document.pointerLockElement && ipcRenderer.invoke('arcade:confine-mouse'),
  };
}

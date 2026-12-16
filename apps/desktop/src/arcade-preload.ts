import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { ArcadeReceiver } from '../../../packages/contracts/src/updates.ts';
import type { ArcadeFrame } from '../../../packages/extensions/src/popout.ts';

// This window never receives the desktop bridge or an IPC event object.
contextBridge.exposeInMainWorld('hiveArcade', {
  ...(process.platform === 'win32'
    ? { prepareRawMouse: () => ipcRenderer.invoke('arcade:prepare-mouse') }
    : {}),
  onFrame(listener) {
    const receive = (_event: IpcRendererEvent, frame: ArcadeFrame) => listener(frame);
    ipcRenderer.on('arcade:frame', receive);
    ipcRenderer.send('arcade:action', 'ready');
    return () => {
      ipcRenderer.removeListener('arcade:frame', receive);
    };
  },
  review: (revision) => ipcRenderer.send('arcade:action', 'review', revision),
  close: () => ipcRenderer.send('arcade:action', 'close'),
} satisfies ArcadeReceiver);

import { contextBridge, ipcRenderer } from 'electron';

// Only the bundled terminal page receives these capabilities.
const send = (kind: string, ...args: unknown[]) => ipcRenderer.send('console:command', kind, ...args);
contextBridge.exposeInMainWorld('hiveConsole', {
  ready: (cols: number, rows: number) => send('ready', cols, rows),
  resize: (cols: number, rows: number) => send('resize', cols, rows),
  input: (value: string) => send('input', value),
  ack: (chars: number) => send('ack', chars),
  link: (url: string, target: string) => send('link', url, target),
  action: (kind: string) => send(kind),
  listen: (receive: (message: unknown) => void) => {
    ipcRenderer.on('console:event', (_, event) => receive(event));
  },
});

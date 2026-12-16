import { ipcRenderer } from 'electron';
import type { CaptionState } from './caption.ts';

document.addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement;
  const maximize = document.getElementById('maximize')!;
  ipcRenderer.on('caption:state', (_event, state: CaptionState) => {
    root.toggleAttribute('data-dark', state.dark);
    root.toggleAttribute('data-inactive', !state.focused);
    root.toggleAttribute('data-maximized', state.maximized);
    maximize.setAttribute('aria-label', state.maximized ? 'Restore' : 'Maximize');
    root.setAttribute('data-ready', '');
  });
  for (const button of document.querySelectorAll('button')) {
    button.addEventListener('click', (event) => {
      if (event.isTrusted) ipcRenderer.send('caption:action', button.id);
    });
  }
});

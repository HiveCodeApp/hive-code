import { ipcRenderer } from 'electron';

document.addEventListener('DOMContentLoaded', () => {
  const origin = document.getElementById('origin')!;
  ipcRenderer.on('panel:state', (_, state) => {
    document.documentElement.dataset.theme = state.dark ? 'dark' : 'light';
    document.body.classList.toggle('failed', state.failed);
    if (origin.textContent === state.origin) return;
    const update = () => {
      origin.textContent = state.origin;
      origin.title = state.origin;
    };
    if (!origin.textContent || matchMedia('(prefers-reduced-motion: reduce)').matches) update();
    else document.startViewTransition(update);
  });
  for (const button of document.querySelectorAll('button')) {
    button.onclick = (event) => {
      if (event.isTrusted) ipcRenderer.send('panel:action', button.id);
    };
  }
});

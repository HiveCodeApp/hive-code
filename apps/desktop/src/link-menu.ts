import type { LinkTarget } from './terminal-link.ts';

export function linkMenu() {
  const menu = document.createElement('div');
  menu.id = 'link-menu';
  menu.popover = 'auto';
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-labelledby', 'link-destination');
  menu.innerHTML = `<strong id="link-destination" dir="ltr"></strong>
      <button id="inside">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M13 4v16" />
        </svg>
        Open in Hive <kbd>Ctrl + click</kbd>
      </button>
      <button id="outside">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5" />
        </svg>
        Default browser <kbd>Ctrl + Shift + click</kbd>
      </button>
    `;
  document.body.append(menu);
  const [inside, outside] = menu.querySelectorAll('button');
  const hide = () => menu.hidePopover();
  window.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
  window.addEventListener('hive-backgrounding', hide);
  return (url: string, x: number, y: number, open: (target: LinkTarget) => void) => {
    const choose = (event: MouseEvent, target: LinkTarget) => {
      if (!event.isTrusted || !menu.matches(':popover-open')) return;
      hide();
      open(target);
    };
    inside.onclick = (event) => choose(event, 'hive');
    outside.onclick = (event) => choose(event, 'external');
    menu.querySelector('strong')!.textContent = new URL(url).host;
    menu.showPopover();
    const root = getComputedStyle(document.documentElement);
    const width = innerWidth - (parseFloat(root.getPropertyValue('--terminal-side')) || 0);
    const height = innerHeight - (parseFloat(root.getPropertyValue('--terminal-height')) || 0);
    menu.style.left = Math.max(6, Math.min(x, width - menu.offsetWidth - 6)) + 'px';
    const top = y + 10;
    menu.style.top =
      Math.max(6, top + menu.offsetHeight + 6 <= height ? top : y - menu.offsetHeight - 10) + 'px';
    inside.focus({ preventScroll: true });
  };
}

import './tooltips.css';

// Test the final, viewport-clamped footprint. A long tip can reach the
// caption even when the button itself is well to its left.
export function positionTooltip(tip: HTMLElement, anchor: HTMLElement, above?: number) {
  const box = anchor.getBoundingClientRect();
  const x = box.left + (box.width - tip.offsetWidth) / 2;
  const arcade = anchor.closest('.desktop-frame .rush-dialog');
  const right = arcade?.getBoundingClientRect().right ?? innerWidth;
  const left = Math.max(8, Math.min(x, right - tip.offsetWidth - 8));
  const caption = document.getElementById('window-caption')?.getBoundingClientRect();
  const inset = caption && left + tip.offsetWidth > caption.left - 8 ? caption.bottom : 0;
  tip.classList.toggle('arcade-tip', !!arcade);
  tip.style.setProperty('--tip-inset', inset + 'px');
  const y = (above ?? box.top - 8) - tip.offsetHeight;
  const top = y < inset + 8 ? box.bottom + 8 : y;
  tip.style.left = left + 'px';
  tip.style.top = Math.max(inset + 8, Math.min(top, innerHeight - tip.offsetHeight - 8)) + 'px';
}

// Use the top layer so the same hint can escape scrolling lists and modal dialogs.
export function installTooltips() {
  const tip = document.createElement('div');
  tip.popover = 'manual';
  tip.className = 'hive-tip';
  tip.setAttribute('role', 'tooltip');
  document.body.append(tip);
  let anchor: HTMLElement | null = null;
  let timer: number | undefined;

  function hide() {
    clearTimeout(timer);
    anchor = null;
    tip.hidePopover();
  }
  function show(target: EventTarget | null) {
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;
    if (el === anchor) return;
    hide();
    if (!el?.dataset.tip) return;
    anchor = el;
    timer = window.setTimeout(() => {
      if (!el.isConnected || !el.dataset.tip || !el.matches(':hover, :focus-visible')) return hide();
      tip.textContent = el.dataset.tip;
      tip.style.setProperty('--tint', getComputedStyle(el).color);
      tip.showPopover();
      positionTooltip(tip, el);
    }, 350);
  }

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'touch') show(e.target);
  });
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget) hide();
  });
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof Element && e.target.matches(':focus-visible')) show(e.target);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
  window.addEventListener('blur', hide);
}

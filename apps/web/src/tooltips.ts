import './tooltips.css';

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
      const box = el.getBoundingClientRect();
      const x = box.left + (box.width - tip.offsetWidth) / 2;
      const y = box.top - tip.offsetHeight - 8;
      tip.style.left = Math.max(8, Math.min(x, innerWidth - tip.offsetWidth - 8)) + 'px';
      tip.style.top =
        Math.max(8, Math.min(y < 8 ? box.bottom + 8 : y, innerHeight - tip.offsetHeight - 8)) + 'px';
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

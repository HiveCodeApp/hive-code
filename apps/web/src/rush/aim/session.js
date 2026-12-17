import { createEngine } from './engine.js';
import { gameUI } from './interface.js';
import { Boards } from './rankings.js';
import icons from './icons.json';
import styles from './game.css?raw';
import rankings from './rankings.css?raw';

const urls = import.meta.glob('./images/*.webp', { eager: true, query: '?url', import: 'default' });
const assets = Object.fromEntries(
  Object.entries(urls).map(([file, url]) => [file.split('/').pop().slice(0, -5), url]),
);

// This is a trusted built-in. Shadow DOM scopes the scene and HUD to the
// Arcade surface. No iframe, network connection or alternate host is needed.
export function createSession(sound) {
  const surface = document.createElement('div');
  surface.style.cssText = 'height:100%;container-type:size;isolation:isolate';
  const scope = surface.attachShadow({ mode: 'open' });
  const css = document.createElement('style');
  css.textContent = styles + '\n' + rankings;
  const stage = document.createElement('div');
  stage.className = 'stage';
  stage.tabIndex = -1;
  scope.append(css, stage);
  const viewport = new EventTarget();
  const observer = new ResizeObserver(() => viewport.dispatchEvent(new Event('resize')));
  const engine = createEngine(stage, scope, viewport, (arena, i) => assets['a' + arena + i]);
  const ui = gameUI(stage, {
    assets,
    icons,
    engine,
    boards: Boards,
    motion: () => !matchMedia('(prefers-reduced-motion:reduce)').matches,
    volume: (level) => {
      if (level !== undefined) sound.setVolume(level);
      return sound.volume;
    },
  });
  const focusOut = (e) => {
    if (!surface.contains(e.relatedTarget) && !scope.contains(e.relatedTarget) && !scope.pointerLockElement)
      ui.pause();
  };
  return {
    surface,
    setState: ui.setState,
    connect() {
      surface.addEventListener('focusout', focusOut);
      observer.observe(surface);
      if (!scope.activeElement) stage.focus({ preventScroll: true });
    },
    disconnect() {
      surface.removeEventListener('focusout', focusOut);
      observer.disconnect();
      ui.pause();
      surface.remove();
    },
    dispose() {
      this.disconnect();
      ui.dispose();
    },
  };
}

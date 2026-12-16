import { icon } from './art.js';
import { sound } from './sound.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (x, min, max) => Math.max(min, Math.min(x, max));
function transient(parent, cls, html, x, y, lifetime) {
  const el = document.createElement('span');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = html;
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  parent.append(el);
  setTimeout(() => el.remove(), lifetime);
  return el;
}
// The wallet has already been credited. Particles are purely presentational.
export function streamResource(key, entries, active) {
  const wallet = () => document.querySelector('.meter.' + key);
  const root = document.querySelector('#pop');
  const target = wallet()?.querySelector('.i')?.getBoundingClientRect();
  if (!target) return;
  const endX = target.x + target.width * 0.5,
    endY = target.y + target.height * 0.5;
  const energy = key === 'energy';
  const tint = energy ? '#aaf8ff' : '#fff68b';
  const reducedMotion = reduced.matches;
  sound('collect', key);
  for (const { point, amount } of entries) {
    const x = clamp(point.x, 44, innerWidth - 44),
      y = clamp(point.y + 16, 78, innerHeight - 66);
    const label = transient(
      root,
      'float gain ' + key,
      '+' + Math.floor(amount).toLocaleString('en-US'),
      x,
      y - 8,
      1070,
    );
    label.style.color = tint;
    if (reducedMotion) continue;
    const n = Math.min(entries.length > 1 ? 5 : 10, 3 + Math.floor(Math.sqrt(amount) * 0.4));
    for (let i = 0; i < n; i++) {
      const el = transient(root, 'dropCoin ' + key, icon(key), x, y, 1150);
      const a = (i * 0.618 + 0.08) * Math.PI * 2,
        reach = 21 + (Math.min(innerWidth * 0.038, 47) * ((i % 3) + 1)) / 3;
      const dx = endX - x,
        dy = endY - y,
        side = Math.sin(a) * reach,
        rise = Math.cos(a) * reach - 23;
      const transform = (X, Y, S, rot) =>
        'translate3d(' + X + 'px,' + Y + 'px,0) translate(-50%,-50%) rotate(' + rot + 'deg) scale(' + S + ')';
      const frames = [
        { transform: transform(0, 0, 0.21, 0), opacity: 0, offset: 0 },
        { transform: transform(side * 0.68, rise * 0.8, 1.13, -20), opacity: 1, offset: 0.15 },
        { transform: transform(side, rise - 16, 1, 6), offset: 0.31 },
        {
          transform: transform(side * 0.8 + dx * 0.26, rise + dy * 0.33 - 40, 0.92, energy ? -18 : 62),
          offset: 0.56,
        },
        {
          transform: transform(side * 0.4 + dx * 0.69, dy * 0.8 - 18, 0.76, energy ? 4 : 140),
          opacity: 1,
          offset: 0.82,
        },
        { transform: transform(dx, dy, 0.49, energy ? 0 : 190), opacity: 0, offset: 1 },
      ];
      el.animate(frames, { duration: 530 + (i % 3) * 20, delay: i * 24, fill: 'both' });
      const gleam = transient(root, 'glint', '', x + side, y + rise, 730);
      gleam.style.background = tint;
      gleam.style.animationDelay = i * 21 + 'ms';
    }
  }
  setTimeout(
    () => {
      if (!active() || !wallet()) return;
      sound('deposit', key);
      if (!reducedMotion)
        wallet().animate(
          [
            { scale: '1', filter: 'brightness(1)' },
            { scale: '1.095', filter: 'brightness(1.65)' },
            { scale: '.98' },
            { scale: '1', filter: 'brightness(1)' },
          ],
          { duration: 330 },
        );
    },
    reducedMotion ? 160 : 570,
  );
}

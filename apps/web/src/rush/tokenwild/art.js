import { illustrations } from './skin.js';
import { villageIcons } from './villageIcons.js';
import { crewIcons } from './crewIcons.js';

// Short paths for the utility keys. A dark outline offsets strokes over a lit key.
const ink = '#122a37',
  steel = '#ecf8fc',
  gold = '#ffce43';
const path = (d, f = 'none', w = 3, s = ink) =>
  `<path d="${d}" fill="${f}" stroke="${s}" stroke-width="${w}"/>`;
const dot = (x, y, r, c, w = 0) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="${ink}" stroke-width="${w}"/>`;
const line = (d, w = 5, c = steel) => path(d, 'none', w, c);
const one = (d, c) => path(d, c, 0);
const bold = (d, w = 5, c = steel) => line(d, w + 4, ink) + line(d, w, c);
const gear =
  'M25 4H39L41 12 47 15 55 13 61 24 55 30V35L61 41 54 52 46 49 41 52 39 60H25L23 52 18 49 10 52 3 41 9 35V30L3 24 9 13 17 15 23 12Z';
const snow = Array.from(
  { length: 6 },
  (_, i) =>
    `<g transform="rotate(${i * 60} 32 32)">${line('M32 32V7M25 11 32 17 39 11', 3.5, '#efffff')}</g>`,
).join('');
const art = {
  boost:
    path('M12 29 20 18 25 25 32 4 41 25 46 17 54 31 49 56 32 62 15 56Z', '#ff7311', 3) +
    path('M4 51 32 32 60 51 53 61 32 48 11 61Z', '#ffa221') +
    one('M7 50 32 35 57 50 52 54 32 41 12 54Z', gold) +
    path('M4 30 32 8 60 30 55 43 32 27 9 43Z', '#ffc12c') +
    one('M6 30 32 10 58 30 54 35 32 19 10 35Z', '#fff9ae') +
    line('M15 25 31 13', 3, 'white'),
  freeze:
    path('M32 2 58 16V48L32 62 6 48V16Z', '#0f669e', 3) +
    path('M32 5 55 18V46L32 58 9 46V18Z', '#2acaff', 2, '#adffff') +
    one('M11 19 32 7V32L12 43ZM32 32 53 21V44L32 56Z', '#329be9') +
    snow +
    dot(32, 32, 6, '#94ffff') +
    dot(31, 31, 3, 'white'),
  shield:
    path('M32 3Q46 11 57 10V31Q55 49 32 61Q9 49 7 31V10Q19 11 32 3Z', gold, 3.5) +
    one('M9 12 31 6 32 57Q9 45 9 30Z', '#fff9bf') +
    path('M32 11Q42 17 50 17V31Q49 45 32 54Q15 45 14 31V17Q22 17 32 11', '#44befc', 2) +
    one('M32 12V53Q15 45 15 31V18Z', '#2584df') +
    one('M32 18 37 27 48 28 40 35 42 45 32 40 22 45 24 35 16 28 27 27Z', 'white') +
    one('M32 18 32 40 22 45 24 35 16 28 27 27Z', '#fff0a4'),
  move: bold('M32 5V59M5 32H59M23 15 32 5 41 15M23 49 32 59 41 49M15 23 5 32 15 41M49 23 59 32 49 41'),
  center:
    bold('M8 23V9H22M42 9H56V23M56 41V55H42M22 55H8V41', 6) +
    path('M32 13 49 23V42L32 52 15 42V23Z', '#0aa3a8', 3) +
    path('M32 13 49 23 32 33 15 23Z', '#baffde', 2) +
    one('M17 26 31 34V49L17 41Z', '#41efca'),
  settings:
    `<g transform="translate(0 3)">${path(gear, '#738eaa', 4)}</g>` +
    path(gear, '#cddee2', 3) +
    one('M25 6H38L41 14 47 17 53 15 57 21 13 41 11 34 6 24 12 16 18 18 24 14Z', '#fffdeb') +
    dot(32, 32, 16, '#60889d', 2) +
    dot(32, 32, 12, gold, 2) +
    dot(32, 32, 7, ink) +
    line('M20 19 25 16', 2.5, 'white'),
  close: line('M15 15 49 49 M49 15 15 49', 10, 'white'),
  check: line('M8 33 25 49 56 14', 9, 'white'),
  pause: bold('M19 12V52M45 12V52', 13, 'white'),
};
export function icon(k) {
  const graphic = illustrations[k] || villageIcons[k] || crewIcons[k];
  return `<svg class="i i-${k}" viewBox="0 0 ${graphic ? '96 96' : '64 64'}" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${graphic || art[k] || art.settings}</svg>`;
}

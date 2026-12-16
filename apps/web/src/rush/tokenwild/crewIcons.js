const ink = '#122a37',
  gold = '#ffd946',
  light = '#fff8ae',
  aqua = '#56f9ff',
  mint = '#50e8ad',
  pink = '#ff56c8';
const p = (d, c = 'none', w = 3.5, s = ink) =>
  `<path d="${d}" fill="${c}" stroke="${s}" stroke-width="${w}"/>`;
const f = (d, c) => p(d, c, 0);
const line = (d, c, w = 3) => p(d, 'none', w, c);
const o = (x, y, r, c, w = 0) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="${ink}" stroke-width="${w}"/>`;
const r = (x, y, w, h, a, c, b = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${a}" fill="${c}" stroke="${ink}" stroke-width="${b}"/>`;
const g = (t, svg) => `<g transform="${t}">${svg}</g>`;
const pair = (svg) => svg + g('translate(96 0) scale(-1 1)', svg);
const spark = (x, y, k = 1) =>
  g(`translate(${x} ${y}) scale(${k})`, f('M0 -11Q1 -1 9 0Q1 1 0 11Q-1 1 -9 0Q-1 -1 0 -11', 'white'));
const eyes = (c) => pair(r(30, 45, 9, 15, 4.5, c) + o(34, 49, 2.5, 'white'));
function suit(base, shade, trim, face, corner = 19) {
  return (
    p('M8 84Q12 63 34 68H62Q84 63 88 84L63 93H33Z', shade, 4) +
    pair(p('M8 83 14 70 26 68 37 83 27 90Z', base) + line('M14 78 17 73 24 72', 'white')) +
    p('M31 79H65L57 93H39Z', ink) +
    f('M37 82H59L48 91Z', trim) +
    r(10, 21, 76, 56, corner, shade, 4) +
    r(12, 23, 71, 46, corner - 2, base) +
    line('M20 31Q23 26 31 26H46', 'white', 3.5) +
    pair(r(4, 42, 11, 20, 4, shade, 3) + r(6, 45, 6, 10, 2, trim)) +
    r(16, 34, 64, 36, corner * 0.8, shade) +
    r(17, 35, 62, 32, corner * 0.72, '#091b2b', 2.5) +
    f('M21 53Q21 38 33 38H64Q72 38 75 44Q35 41 21 53', '#254661') +
    '<g class="eyes">' +
    face +
    '</g>'
  );
}
const volt =
  pair(p('M17 48 3 19 15 24 12 4 36 27Z', '#ffe332', 4) + f('M18 14 28 25 21 27Z', 'white')) +
  suit(
    '#ffe332',
    '#ef870d',
    aqua,
    pair(f('M26 43 43 50 39 58H31Z', aqua) + line('M31 48 38 51', 'white', 2.5)),
  ) +
  p('M46 13H62L53 25H61L39 45 44 31H36Z', aqua, 3) +
  f('M48 16H56L41 28Z', 'white') +
  pair(p('M4 49 17 56 25 73 14 67Z', gold) + f('M9 55 17 62 15 62Z', light));
const glitch =
  pair(
    line('M26 26V15H13V9', ink, 7) +
      line('M26 26V15H13V9', aqua, 3) +
      r(6, 3, 14, 14, 2, pink, 3) +
      r(9, 6, 7, 5, 1, '#ffd0fa') +
      r(32, 10, 6, 6, 1, aqua, 2),
  ) +
  suit(
    pink,
    '#7939a1',
    aqua,
    line('M27 46 38 57M38 46 27 57', pink, 5) +
      f('M55 44H67V49H72V56H67V60H55V56H51V49H55Z', aqua) +
      r(55, 48, 6, 5, 0, 'white'),
    9,
  ) +
  f('M38 22H59V26H50V31H38Z', aqua) +
  r(2, 58, 23, 7, 1, aqua, 2) +
  r(71, 36, 23, 7, 1, pink, 2) +
  r(66, 29, 10, 5, 1, 'white') +
  r(10, 68, 10, 5, 1, pink, 2);
const mortar =
  g(
    'translate(0 3) rotate(12 54 23)',
    r(34, 9, 40, 26, 5, '#516882', 4) +
      r(38, 12, 10, 20, 2, '#a8bfd7') +
      r(29, 3, 50, 15, 5, '#9db5c7', 4) +
      r(34, 6, 39, 8, 4, ink) +
      line('M39 11H56', '#ff8848', 2.5),
  ) +
  suit(
    '#ed5044',
    '#9e3440',
    '#ffa442',
    r(26, 45, 44, 13, 5, '#b22b1a') +
      r(29, 47, 38, 8, 4, '#ff922b') +
      o(48, 51, 10, ink) +
      o(48, 51, 7, gold) +
      o(46, 49, 3, 'white'),
    12,
  ) +
  pair(p('M5 58 24 63 32 78 14 76 6 69Z', '#7693ac') + o(16, 68, 3, ink) + o(15, 67, 1, 'white')) +
  f('M39 23H57V34H39Z', '#fff7d4') +
  f('M45 23H51V34H45Z', '#ed5044') +
  r(31, 66, 34, 13, 4, '#829aad', 3) +
  line('M39 70V75M48 70V75M57 70V75', ink, 4);
const builder =
  suit('#fff4d3', '#517189', gold, eyes(aqua) + line('M44 56Q48 62 52 56', aqua, 2.5)) +
  p('M9 36Q11 8 39 9H57Q85 8 87 36Z', gold, 4) +
  f('M62 12Q81 15 84 34H63L70 30Z', '#f99112') +
  line('M17 28Q21 16 32 15', light, 5) +
  r(38, 5, 20, 29, 5, '#ffb21a', 3) +
  r(41, 8, 7, 20, 3, light) +
  r(4, 30, 88, 10, 5, gold, 3.5) +
  line('M10 33H53', light, 3) +
  p('M28 72 48 78 68 72 64 84 48 91 32 84Z', '#ff7436') +
  f('M33 76 50 81 35 81Z', '#ffb755');
const sun = 'M48 2 58 21 80 15 75 37 94 48 75 59 80 81 58 75 48 94 38 75 16 81 21 59 2 48 21 37 16 15 38 21Z';
const nova =
  p(sun, gold, 4) +
  f('M48 7 57 25 76 19 70 36 25 36 20 19 39 25Z', light) +
  pair(p('M22 65 4 71 16 75 11 85 41 79Z', '#e53f35')) +
  p('M16 73Q1 26 48 22Q95 26 80 73L48 94Z', '#ff8130', 4) +
  f('M19 71Q5 29 48 25Q84 28 79 54L46 39Z', gold) +
  p('M16 42Q19 32 48 45Q77 32 80 42L71 64 48 76 25 64Z', '#302236', 3) +
  pair(
    f('M26 45 43 51 39 59H32Z', gold) +
      line('M31 49 38 52', 'white', 2) +
      p('M6 29 32 35 48 46 22 40Z', gold, 3) +
      p('M9 54 31 66 48 75 28 77 17 69Z', gold, 3) +
      f('M15 61 35 72 24 70Z', light),
  ) +
  o(48, 31, 14, '#ff6d29', 3) +
  o(48, 30, 10, gold) +
  spark(48, 30, 1.08) +
  p('M48 68 58 78 48 90 38 78Z', '#e13d3b', 3) +
  f('M48 73V85L43 78Z', light) +
  spark(20, 25, 0.7);
const flower = o(77, 69, 16, '#ff88bd', 3) + petals() + o(77, 69, 7, gold, 2) + o(75, 67, 3, light);
function petals() {
  return Array.from({ length: 5 }, (_, i) =>
    g(`rotate(${72 * i} 77 69)`, o(77, 60, 7, '#ff88bd') + o(76, 58, 3, '#ffdaf4')),
  ).join('');
}
const sage =
  p('M9 81Q19 66 30 63H66Q74 70 82 83L48 94Z', '#19987a', 4) +
  pair(p('M48 38Q16 45 5 7Q38 9 48 38Z', '#98ee50') + f('M11 14 44 36Q21 37 11 14', '#20b878')) +
  p('M9 53Q7 21 48 21T87 53L92 50Q87 77 48 78Q9 77 4 50Z', mint, 4) +
  f('M14 46Q23 25 48 25T82 46L48 64Z', '#e0ffcb') +
  r(18, 35, 60, 32, 16, ink, 3) +
  eyes(mint) +
  pair(line('M24 57H28', '#ff88bd', 3)) +
  line('M44 56Q48 61 52 56', mint, 2.5) +
  p('M48 41Q24 27 48 2Q72 27 48 41Z', '#98ee50') +
  f('M48 9V38Q64 27 48 9', '#20b878') +
  spark(44, 22, 0.8) +
  pair(p('M16 67Q42 68 48 86Q22 89 16 67Z', '#98ee50', 3) + f('M23 72 44 84 32 82Z', '#20b878')) +
  o(48, 82, 7, gold, 3) +
  line('M71 91 77 69', ink, 9) +
  line('M71 91 77 69', gold, 4) +
  flower;
const supernova =
  p(sun, '#ff6825', 4) +
  g('translate(10 10) scale(.79)', f(sun, gold)) +
  o(48, 48, 26, '#e8373a', 3) +
  o(48, 46, 22, '#ff9825') +
  o(48, 46, 17, light) +
  g('rotate(-17 48 48)', p('M22 36Q-20 53 48 54T74 36Q114 41 82 55Q52 68 14 55Q-18 41 22 36Z', gold, 3)) +
  spark(48, 44, 2.2) +
  spark(22, 25, 0.75);
const cross = 'M37 24H59V38H73V60H59V74H37V60H23V38H37Z';
const mend =
  pair(p('M38 79Q8 79 3 37L18 46 11 21Q39 28 44 65Z', '#58d993', 4) + f('M16 28 36 62 24 50Z', '#ccff96')) +
  p(cross, '#23bc88', 4) +
  g('translate(5 3) scale(.89)', f(cross, '#aaff79')) +
  f('M42 29H54V43H68V54H54V68H42V54H28V43H42Z', 'white') +
  pair(spark(21, 42, 0.7)) +
  spark(49, 14, 0.9);
const reboot =
  p('M73 16Q36 -12 10 27Q-7 61 24 83L35 67Q13 51 31 31Q45 17 59 30L47 41 88 43 86 4Z', mint, 4) +
  line('M15 37Q27 5 61 16', '#ceffaf', 5) +
  p('M27 64 57 43 87 64 79 76 57 61 35 76Z', '#a1f855') +
  p('M27 81 57 60 87 81 79 93 57 78 35 93Z', mint) +
  line('M34 81 57 65 80 81', 'white', 3) +
  spark(57, 48, 0.96);
const surge =
  p('M40 4H73L63 30 88 23 74 52 94 67 66 70 58 90 38 79 9 88 20 66 2 51 27 46Z', '#7649d6', 4) +
  f('M11 53 41 50 76 33 63 56 81 63 59 64 56 80 39 70 20 80 28 61Z', '#ff73ea') +
  p('M42 5H72L52 34H69L28 78 38 48H21Z', aqua, 3) +
  f('M45 9H64L43 37H61L36 64 43 44H29Z', 'white') +
  spark(73, 63, 0.8) +
  spark(26, 56, 0.7);
const clock =
  o(48, 50, 42, '#577990', 4) +
  o(48, 46, 40, gold, 4) +
  o(48, 46, 32, '#fff9e4', 3) +
  line('M48 21V25M48 67V71M23 46H27M69 46H73', '#658a99', 4) +
  line('M48 30V46L61 54', ink, 6) +
  o(48, 46, 6, '#ff713a', 3) +
  line('M16 32Q21 20 34 14', light, 4);
export const crewIcons = { volt, glitch, mortar, builder, nova, sage, supernova, mend, reboot, surge, clock };

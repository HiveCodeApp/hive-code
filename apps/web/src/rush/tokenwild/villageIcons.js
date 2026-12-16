// Standalone 96-unit miniatures for the HUD and blueprint fallback.
// Keep external contours heavy so the building still reads at 32 px.
const ink = '#112a39',
  metal = '#4f6c80',
  dark = '#28465e',
  cream = '#fff9e7',
  white = '#fff';
const gold = '#ffbf34',
  honey = '#ffee78',
  copper = '#cb671f',
  teal = '#1eccaf',
  mint = '#a3ffd9',
  ice = '#a1faff';
const p = (d, c, w = 3, s = ink) => `<path d="${d}" fill="${c}" stroke-width="${w}" stroke="${s}"/>`;
const f = (d, c) => p(d, c, 0);
const l = (d, c, w = 3) => p(d, 'none', w, c);
const o = (x, y, r, c, w = 0, s = ink) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="${s}" stroke-width="${w}"/>`;
const b = (x, y, w, h, r, c, t = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}" stroke-width="${t}" stroke="${ink}"/>`;
const g = (at, s) => `<g transform="${at}">${s}</g>`;
const at = (x, y, s, art) => g(`translate(${x} ${y}) scale(${s})`, art);
const both = (s) => s + g('translate(96 0) scale(-1 1)', s);
const spin = (n, x, y, s) =>
  Array.from({ length: n }, (_, i) => g(`rotate(${(i * 360) / n} ${x} ${y})`, s)).join('');
const shine = (x, y, s = 1, c = white) => at(x, y, s, f('M0 -10Q1 -1 8 0Q1 1 0 10Q-1 1 -8 0Q-1 -1 0 -10', c));
const pod = (y, r, h, top, front, side) =>
  g(
    'translate(48 ' + y + ')',
    p(`M-${r} 0H${r}V${h}Q0 ${h + 0.65 * r} -${r} ${h}Z`, front, 3.6) +
      f(`M3 1H${r - 2}V${h - 1}Q${0.55 * r} ${h + r * 0.27} 3 ${h + r * 0.27}Z`, side) +
      `<ellipse rx="${r}" ry="${0.285 * r}" fill="${top}" stroke="${ink}" stroke-width="3"/>` +
      l(`M-${r * 0.65} ${r * 0.24 + 1}v${h - 4}`, '#fff9', 3),
  );
const pad = (accent = ice) => pod(68, 40, 11, metal, dark, ink) + l('M28 81Q48 88 68 81', accent, 3.5);
const spire = (c, d, lit) =>
  pad(lit) +
  pod(58, 33, 11, c, d, ink) +
  p('M25 61 34 33H62L71 61Q48 72 25 61Z', d) +
  f('M30 59 36 36H43L40 64Z', c) +
  l('M35 61Q48 66 61 61', lit, 3);
const trap = (accent, chassis) =>
  pad(accent) +
  pod(56, 36, 13, ink, chassis, dark) +
  both(b(5, 54, 14, 16, 4, metal, 3) + o(12, 60, 3, accent));

const coil =
  spire('#a764ff', '#533492', '#fdbeff') +
  both(
    g(
      'rotate(11 22 42)',
      b(16, 24, 12, 39, 4, '#4a3679', 3) +
        [35, 45, 55]
          .map((y) => b(10, y, 24, 8, 4, '#af7bff', 3) + l('M14 ' + (y + 3) + 'h9', '#ffbdff', 2))
          .join('') +
        o(22, 25, 10, '#db93ff', 3) +
        o(20, 23, 5, '#fff0fc'),
    ),
  ) +
  o(48, 21, 16, '#8658f0', 3.5) +
  o(45, 17, 10, '#ce88ff') +
  o(42, 14, 5, white) +
  p('M49 24 35 44H46L42 57 63 34H52L58 24Z', honey, 2.8) +
  shine(69, 11, 0.8, '#fff3af');
const frost =
  spire('#66b6ff', '#235b9b', ice) +
  o(48, 33, 26, '#2079cd', 3.5) +
  o(47, 32, 19, '#40bdf1') +
  spin(6, 48, 33, l('M48 34V5M41 10 48 16 55 10', ink, 8) + l('M48 34V5M41 10 48 16 55 10', ice, 4)) +
  p('M48 18 60 33 48 48 36 33Z', white, 3, '#1667a8') +
  f('M39 33H48V44Z M48 22V33H57Z', '#62d7ff') +
  shine(14, 19, 0.87, ice);
const prism =
  spire('#f65060', '#8e264a', gold) +
  both(p('M15 60 23 24 32 29 30 65Z', gold, 3.5) + l('M21 55 25 32', honey, 3)) +
  p('M48 3 69 31 48 61 27 31Z', '#ff3b4b', 4) +
  f('M48 6V32L30 30Z', '#ff9279') +
  f('M48 32 66 31 48 57Z', '#a62051') +
  f('M48 13 54 28 48 46 42 29Z', honey) +
  l('M17 33Q46 49 79 33', ink, 9) +
  l('M17 33Q46 49 79 33', gold, 5) +
  l('M27 37 41 40', honey, 2) +
  shine(62, 18, 1.07, honey);
const relay =
  spire(teal, '#127462', mint) +
  spin(5, 48, 36, b(38, 4, 20, 30, 10, cream, 3.5) + b(41, 8, 6, 13, 3, white) + b(43, 18, 10, 6, 3, teal)) +
  o(48, 36, 21, '#0d8767', 3.5) +
  o(46, 33, 17, '#24d396') +
  l('M48 25V47M37 36H59', white, 8) +
  shine(16, 15, 0.95, '#94ffcf');
const spark =
  trap(honey, '#c8492b') +
  p('M48 3 59 25 83 13 72 37 92 46 66 52 69 67 48 56 27 68 31 52 4 46 24 37 14 13 37 25Z', '#ff6825', 4) +
  f('M48 10 54 32 74 21 61 39 79 45 58 46 61 59 48 50 35 59 38 46 18 45 35 39 22 21 42 32Z', gold) +
  f('M48 24 54 38 63 42 53 44 48 52 43 44 32 42 43 38Z', white);
const snare =
  trap('#ceff5a', '#74c648') +
  both(
    p('M46 59Q19 66 12 41L23 44Q4 24 21 13Q37 7 37 24Q36 34 25 32Q29 43 44 44Z', '#4ab650', 3.5) +
      f('M17 38Q6 17 26 14Q37 16 33 25Q33 15 21 20Q14 23 17 38Z', '#caff78') +
      f('M16 46 37 52 44 59Q22 58 16 46Z', '#9dea5a'),
  ) +
  p('M48 7Q63 23 57 39L48 66 39 39Q33 23 48 7Z', '#9fed50', 3) +
  f('M48 12V56L55 34Z', '#21b36d') +
  l('M39 53 63 43M34 43 56 54', ink, 5) +
  l('M39 53 63 43M34 43 56 54', '#a8f750', 2.6);
const cachetrap =
  trap(ice, '#4587ee') +
  b(38, 3, 20, 11, 4, gold, 3) +
  o(48, 38, 31, '#4c92f5', 4) +
  o(48, 38, 25, '#1b436a', 3) +
  spin(8, 48, 38, l('M48 17V20', ice, 3)) +
  p('M35 25H61Q61 33 53 38Q61 43 61 51H35Q35 43 43 38Q35 33 35 25Z', ice, 2.5) +
  f('M39 28H57L48 36Z M38 49 48 41 58 49Z', white) +
  l('M35 24H61M35 52H61', gold, 4) +
  shine(69, 16, 0.86);
const echo =
  trap('#ffb6fc', '#9344d0') +
  both(
    l('M19 12Q-5 36 19 56M29 21Q14 36 29 47', ink, 10) +
      l('M19 12Q-5 36 19 56M29 21Q14 36 29 47', '#ce73ff', 5.5),
  ) +
  o(48, 31, 18, '#8138c2', 3) +
  o(46, 26, 12, '#c477ff') +
  o(42, 23, 5, '#ffe6ff') +
  p('M27 37 48 49 69 37V50L48 66 27 50Z', '#ed7dfa', 3.5) +
  l('M30 42 48 53 66 42', '#ffddfc', 3);

// Harvest and storage. The same token and lightning marks repeat on
// the orchard fruit and on the matching storage bays.
const token =
  o(0, 0, 13, copper, 3) +
  o(0, -1, 11, honey) +
  o(0, -1, 8, '#f29a13') +
  f('M-5 -6H6L5 -3H2L1 4H-3L-2 -3H-6Z', cream) +
  l('M-9 -5 -5 -9', white, 2);
const charge =
  p('M49 27H62L52 42H64L40 68 45 50H33Z', ice, 3.5) + f('M51 30H58L46 45H57L45 59 49 47H38Z', white);
const orchard =
  pad(mint) +
  pod(66, 28, 8, '#8dda61', '#b9642e', '#7e4120') +
  p('M40 68 42 50 28 37 33 32 49 44 65 30 72 37 55 52 60 69Z', '#a26027', 4) +
  l('M45 63V50L34 40', '#e7ab50', 3) +
  p(
    'M13 49Q-1 30 18 23Q26 3 39 12Q56 -3 68 17Q89 14 85 31Q98 46 77 55Q65 60 54 48Q35 62 30 50Q21 57 13 49Z',
    '#22865f',
    4,
  ) +
  f('M14 27Q28 24 28 14L38 15Q56 2 66 20Q86 16 82 34Q69 44 53 34Q47 46 32 41Q12 47 14 27Z', '#69ce53') +
  f('M27 23Q27 13 39 17Q56 4 61 18L47 21Z', '#beee6d') +
  at(24, 40, 0.94, token) +
  at(49, 24, 0.97, token) +
  at(73, 41, 1, token) +
  shine(71, 15, 1.06, honey);
const wind =
  pad(teal) +
  pod(65, 19, 10, cream, teal, '#148890') +
  p('M38 66 43 33H53L58 66Q48 71 38 66Z', cream, 4) +
  f('M49 38 52 41 56 65 49 67Z', '#9fc4c5') +
  g(
    'rotate(12 48 40)',
    spin(
      3,
      48,
      40,
      p('M42 37Q35 16 46 3H53L56 24 51 38Z', cream, 3.5) +
        f('M41 16 47 5H51L52 17Z', teal) +
        f('M43 35 40 24 49 25 47 35Z', '#a8d0cb'),
    ),
  ) +
  o(48, 40, 12, teal, 3.5) +
  o(48, 40, 6, dark, 2) +
  o(46, 38, 3, ice);
const reactor =
  pad('#ff982b') +
  pod(58, 34, 13, metal, dark, ink) +
  pod(24, 27, 34, gold, '#ffb019', '#ff6628') +
  l('M19 33Q47 42 77 33M19 46Q47 55 77 46', '#bd4923', 4) +
  both(p('M11 60 18 18H29L25 65Z', metal, 3.5) + l('M18 47 21 26', '#9ebec7', 3)) +
  pod(15, 33, 12, metal, dark, ink) +
  pod(11, 21, 6, honey, '#ee8c1e', copper) +
  p('M49 24Q69 41 57 58Q48 69 38 59Q26 50 37 38L41 44Z', '#ff5935', 3) +
  f('M49 35Q62 50 50 59Q35 59 42 46L46 50Z', honey) +
  shine(72, 38, 0.89);
const silo =
  pad(gold) +
  g(
    'translate(-7 0)',
    p('M21 47 32 70H64L75 47Z', metal, 4) +
      f('M48 50H70L62 68H48Z', dark) +
      pod(15, 29, 35, metal, gold, copper) +
      [24, 34, 44]
        .map((y) => l('M19 ' + y + 'q29 13 58 0', ink, 4) + l('M21 ' + (y - 2) + 'q27 13 54 0', honey, 3))
        .join('') +
      pod(12, 31, 8, metal, dark, ink) +
      pod(9, 15, 6, honey, gold, copper) +
      at(48, 38, 1.17, token),
  ) +
  g('translate(23 2)', [66, 59, 52].map((y) => pod(y, 14, 7, honey, gold, copper)).join('')) +
  shine(80, 50, 0.92);
const cell =
  pod(24, 17, 43, dark, '#2291ff', '#1654ac') +
  [34, 45, 56].map((y) => l('M32 ' + y + 'q16 7 32 0', ice, 4)).join('') +
  pod(21, 19, 9, metal, dark, ink) +
  pod(14, 8, 8, honey, gold, copper);
const capacitor =
  pad(ice) + g('translate(17 -6)', cell) + g('translate(-17 4)', cell) + charge + shine(15, 22, 0.89);
const archive =
  pad('#c783ff') +
  b(12, 21, 72, 53, 6, '#5a367e', 4) +
  b(17, 28, 62, 41, 4, '#292344', 2) +
  b(8, 17, 80, 14, 5, '#b287fa', 4) +
  l('M14 21H70', '#efbdff', 3) +
  b(44, 31, 8, 40, 2, '#956adc', 2) +
  [40, 50, 60].map((y) => b(21, y, 19, 5, 2, gold) + b(56, y, 19, 5, 2, ice)).join('') +
  at(30, 17, 1.04, token) +
  o(65, 17, 13, '#199bef', 3) +
  g('translate(47 0) scale(.36)', charge);

// Garden ornaments have less exposed steel and a warm stone foundation.
const jade = '#128576',
  stone = '#a5ad96',
  peach = '#ffe2b9';
const beacon =
  pod(79, 23, 8, metal, dark, ink) +
  b(41, 45, 14, 36, 4, copper, 3.5) +
  l('M45 51V73', gold, 4) +
  pod(52, 24, 9, gold, copper, '#9e4724') +
  p('M23 22 29 52Q48 59 67 52L73 22Z', gold, 4) +
  p('M35 25 39 54H57L61 25Z', honey, 3) +
  l('M46 31V48', white, 6) +
  p('M17 25 48 6 79 25Q50 35 17 25Z', jade, 4) +
  f('M21 24 47 9 39 27Z', teal) +
  o(48, 8, 6, gold, 3) +
  both(l('M8 27 14 31M5 43H13M11 57 17 52', '#e18c18', 4)) +
  shine(62, 33, 0.85);
const blossom =
  p('M-19 5Q-26 -6 -14 -11Q-9 -20 1 -14Q15 -18 17 -8Q28 -5 21 4Q15 10 3 8Q-6 13 -19 5Z', '#ed6084', 3.5) +
  f('M-18 0Q-22 -7 -12 -9Q-11 -16 0 -12Q10 -17 15 -8Q22 -6 20 1Q11 -2 5 3Q-7 0 -18 0Z', '#ff9dbb') +
  f('M-12 -6Q-8 -15 -1 -10Q5 -15 10 -9Z', '#ffe1db') +
  o(12, -3, 2, cream);
const grove =
  p('M17 69H79L70 87Q49 94 26 87Z', jade, 4) +
  f('M46 74 70 73 65 86 46 89Z', '#0c605a') +
  pod(64, 36, 8, '#85c565', gold, copper) +
  p('M34 65 51 49 35 39 39 20 50 17 47 34 62 40 75 36 64 52 51 66Z', '#905134', 3.5) +
  l('M41 62 56 48 42 36', '#d99c52', 3) +
  at(62, 21, 1.14, blossom) +
  at(27, 42, 1.01, blossom) +
  at(71, 52, 0.82, blossom) +
  o(16, 18, 3, '#ff8094') +
  o(28, 24, 2.5, '#ff91a7');
const statue =
  pod(76, 34, 7, metal, dark, ink) +
  pod(68, 29, 10, gold, jade, '#075f5e') +
  both(b(31, 56, 14, 14, 4, copper, 3) + b(19, 45, 13, 18, 6, gold, 3)) +
  b(31, 41, 34, 25, 6, gold, 4) +
  f('M33 48H62V55L39 60H33Z', honey) +
  p('M40 53H56L48 61Z', copper, 2) +
  l('M48 7V20', ink, 5) +
  o(48, 8, 6, gold, 3) +
  b(17, 16, 62, 34, 12, copper, 4) +
  b(19, 18, 58, 27, 10, gold) +
  l('M25 24Q28 20 35 20H57', honey, 3) +
  b(24, 26, 48, 18, 8, ink) +
  both(b(34, 30, 6, 9, 3, honey)) +
  l('M45 36Q48 40 51 36', honey, 2) +
  shine(74, 19, 1.1) +
  shine(17, 56, 0.85, honey);
const flag =
  g('translate(-27 0)', pod(78, 18, 8, peach, stone, metal)) +
  b(16, 6, 10, 75, 4, copper, 3.5) +
  l('M20 15V72', gold, 2.5) +
  p('M26 14Q44 6 58 14Q71 21 92 17L61 40Q49 48 26 53Z', jade, 4) +
  f('M28 16Q45 8 57 17L53 34 28 46Z', teal) +
  f('M57 36 61 18 86 20Z', mint) +
  l('M38 23 44 29 38 36M49 23 44 29 49 35', cream, 4) +
  o(21, 8, 6, gold, 3) +
  o(19, 6, 2.4, honey) +
  b(13, 49, 17, 9, 3, gold, 3) +
  p('M25 57 63 49 53 61 25 66Z', gold, 3);
const path =
  p('M4 42 47 18 92 41V55L48 82 4 56Z', stone, 4) +
  f('M48 67 90 43V54L48 80Z', metal) +
  p('M4 42 47 17 92 41 48 67Z', peach, 3.5) +
  f('M9 41 47 20 84 40 45 60Z', cream) +
  l('M27 30 68 54M27 55 72 31M31 54V70M68 55V69', ink, 3.5) +
  p('M38 55 49 49 60 55 49 62Z', gold, 2) +
  p('M43 55 49 52 55 55 49 58Z', jade, 1) +
  p('M72 28Q68 14 75 10L79 21Q86 11 92 17L81 31Z', '#88d54d', 2.5);
const koi =
  p('M-10 0Q-5 -8 8 -2L15 -7 14 5 7 2Q-7 8 -10 0Z', '#ff7928', 2) +
  f('M-4 -4Q0 0 -2 3L2 3Q4 1 1 -4Z', white) +
  o(-6, 0, 1, ink);
const pond =
  pod(60, 43, 14, '#18b6bb', stone, '#728a82') +
  '<ellipse cx="48" cy="58" rx="42" ry="22" fill="#35cfca" stroke="#112a39" stroke-width="4"/>' +
  both(b(7, 48, 15, 14, 6, stone, 3) + b(10, 63, 17, 13, 6, peach, 3) + b(25, 72, 17, 11, 5, stone, 3)) +
  b(40, 74, 16, 11, 5, peach, 3) +
  p('M39 57 44 30H52L57 57Z', peach, 3) +
  pod(31, 20, 9, ice, gold, copper) +
  both(l('M48 24Q20 11 23 42', ink, 7) + l('M48 24Q20 11 23 42', ice, 4)) +
  p('M48 4Q63 26 48 30Q33 26 48 4Z', ice, 3) +
  l('M46 14 44 20', white, 3) +
  o(65, 54, 8, jade, 2) +
  o(63, 51, 4, '#ff94bf') +
  g('translate(37 62) rotate(12)', koi);

export const villageIcons = {
  coil,
  frost,
  prism,
  relay,
  spark,
  snare,
  cachetrap,
  echo,
  orchard,
  wind,
  reactor,
  silo,
  capacitor,
  archive,
  beacon,
  grove,
  statue,
  flag,
  path,
  pond,
};

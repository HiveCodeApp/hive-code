// Enamel field badges, 128-unit drawing grid. No shared SVG ids, so the same
// artwork can appear simultaneously in the HUD, map, and journal.
const ink = '#102737',
  cream = '#fff8db',
  brass = '#ffbd31',
  lemon = '#fff492';
const coral = '#ff5842',
  tide = '#32ddcc',
  night = '#194860';
const p = (d, c, w = 4, s = ink) => `<path d="${d}" fill="${c}" stroke-width="${w}" stroke="${s}"/>`;
const fill = (d, c) => p(d, c, 0);
const line = (d, c, w = 3) => p(d, 'none', w, c);
const disk = (x, y, r, c, w = 0, s = ink) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="${s}" stroke-width="${w}"/>`;
const box = (x, y, w, h, r, c, b = 0, s = ink) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}" stroke="${s}" stroke-width="${b}"/>`;
const group = (transform, shapes) => `<g transform="${transform}">${shapes}</g>`;
const twin = (shapes) => shapes + group('translate(128 0) scale(-1 1)', shapes);
const glint = (x, y, s = 1, c = '#fff') =>
  group(`translate(${x} ${y}) scale(${s})`, fill('M0 -12Q2 -1 10 0Q2 1 0 12Q-2 1 -10 0Q-2 -1 0 -12', c));
const star = (x, y, s) =>
  group(
    `translate(${x} ${y}) scale(${s})`,
    p('M0 -21 7 -8 21 -5 11 5 13 20 0 13 -13 20 -11 5 -21 -5 -7 -8Z', '#ed8214', 3.5) +
      fill('M0 -19 6 -7 19 -5 10 4 12 16 0 10 -12 16 -10 4 -19 -5 -6 -7Z', brass) +
      fill('M0 -19V0L-19 -5 -6 -7Z M0 0 12 16 0 10Z', lemon) +
      fill('M0 0 19 -5 10 4 12 16Z', '#ff9916') +
      fill('M0 0 6 -7 19 -5Z M0 0 -10 4 -12 16Z', '#ffe35d') +
      line('M-12 -5 -5 -6 -2 -12', '#fff', 2),
  );

// The daily page turns down at the lower corner, revealing a bright new dawn.
const daily =
  group(
    'rotate(-6 64 64)',
    box(11, 18, 106, 99, 14, '#995128', 6) +
      box(13, 16, 102, 94, 12, brass, 4) +
      p('M14 39H114V88L91 107H23Q14 107 14 97Z', cream, 4) +
      box(11, 15, 106, 29, 9, coral, 5) +
      box(14, 18, 100, 13, 6, '#ff8562') +
      line('M18 24H107', '#ffbf81', 3) +
      twin(disk(36, 31, 8, ink) + box(29, 5, 14, 29, 7, '#a7cbd0', 4) + line('M34 11V24', 'white', 4)) +
      // Horizon, sun and four rays.
      line('M59 52V57M35 61 39 65M83 61 79 65M26 81H31M91 81H96', '#f18a13', 6) +
      p('M38 86A21 21 0 0 1 80 86Z', '#ff9e1f', 4, '#b95917') +
      fill('M40 82A19 19 0 0 1 76 77L66 82Z', '#ffdf39') +
      line('M46 76Q51 68 60 69', '#fff8a5', 4) +
      line('M29 85H88', night, 5) +
      line('M42 95H75', '#2bbaa9', 5) +
      p('M90 107V93Q90 85 99 85H115Z', '#9fc5c8', 3),
  ) +
  star(101, 96, 1.03) +
  glint(109, 84, 0.93);

const trials =
  p('M61 48V6Q82 0 100 8L92 17 100 26Q80 20 61 28Z', coral, 4) +
  fill('M65 10Q76 6 94 10L89 16 65 15Z', '#ff9c51') +
  line('M62 7V45', ink, 6) +
  disk(62, 7, 5, brass, 3) +
  // Outer battlements and inset keep.
  twin(
    p('M10 80V49L5 44V24H17V33H27V24H39V34H48V47L44 52V87Z', '#81aabd', 5) +
      fill('M8 27H14V36H30V27H36V37H44V43H9Z', cream) +
      fill('M13 49H33V76L13 71Z', '#d2e4de') +
      box(18, 55, 8, 16, 4, night),
  ) +
  p('M37 88V43L31 38V19H46V28H57V19H71V28H82V19H97V38L91 43V88Z', '#c6dad5', 5) +
  fill('M34 22H43V31H60V22H68V31H85V22H94V37H34Z', cream) +
  fill('M75 45H88V80H75Z', '#7398ae') +
  line('M40 43H88', night, 4) +
  twin(box(48, 50, 8, 18, 4, ink)) +
  p('M64 58 113 68Q111 105 64 124Q17 105 15 68Z', '#ee8d1d', 5) +
  fill('M18 70 64 61 109 70 100 85 64 118 28 92Z', lemon) +
  p('M64 66 103 74Q97 99 64 113Q31 99 25 74Z', '#2476cc', 4) +
  fill('M64 69V110Q37 97 29 76Z', '#55caff') +
  star(64, 88, 0.91) +
  glint(91, 77, 0.75);

const rally =
  p('M6 108 19 92 35 90 46 94 54 103 76 109 66 117H19Z', '#517994', 5) +
  fill('M13 107 21 96 34 93 44 96 52 106 33 100Z', '#c8e3d7') +
  group(
    'rotate(11 36 64)',
    box(28, 10, 11, 98, 4, '#8ba1aa', 5) +
      line('M32 20V102', cream, 3) +
      p('M38 21Q55 5 78 13L79 21Q96 27 114 14L102 42 116 67Q93 76 78 69V62Q57 55 38 69Z', '#d73239', 5) +
      fill('M40 22Q56 8 75 15V52Q58 46 40 60Z', '#ff5f3f') +
      fill('M81 26Q96 29 109 20L99 43 112 64Q99 61 81 65Z', coral) +
      line('M42 25Q56 15 72 18', '#ffba72', 4) +
      line('M84 30Q92 32 101 28', '#ff9470', 3) +
      p('M78 15 87 24 78 67 73 60Z', '#b51c3a', 3) +
      star(57, 38, 0.72) +
      disk(33, 11, 10, brass, 4) +
      disk(30, 8, 4, lemon) +
      box(23, 66, 21, 12, 4, brass, 4) +
      box(23, 18, 21, 11, 4, brass, 4),
  ) +
  line('M59 85H77M73 94H87', cream, 4) +
  glint(110, 80, 0.81, lemon);

const journal = group(
  'rotate(-10 63 64)',
  box(17, 14, 92, 102, 11, '#7a4933', 5) +
    box(19, 85, 85, 27, 10, cream, 4) +
    line('M30 105H97', '#d8ad6a', 3) +
    p('M60 94H79V123L69 116 60 123Z', coral, 4) +
    box(16, 7, 92, 90, 10, '#114a5b', 5) +
    box(19, 10, 86, 80, 8, '#11847c') +
    fill('M31 12H96L39 70V88H20V19Q20 12 31 12Z', '#22ab94') +
    box(16, 8, 22, 89, 8, '#a94b27', 4) +
    box(19, 11, 10, 82, 5, '#e48135') +
    line('M24 16V84', '#f7ac51', 3) +
    [23, 51, 79].map((y) => box(10, y, 24, 10, 4, brass, 3) + line(`M15 ${y + 3}H27`, lemon, 2)).join('') +
    line('M46 20H97V84H46Z', '#78e1ae', 2) +
    p('M84 8H100Q108 8 108 17V31Z', brass, 3) +
    p('M50 83 58 56 81 55 89 83 71 74Z', '#fa5547', 4) +
    disk(69, 46, 23, '#cc6c19', 4) +
    disk(69, 44, 21, lemon) +
    disk(69, 45, 17, '#864528') +
    star(69, 44, 0.76) +
    glint(83, 29, 1.07),
);

// Pilots keep a single face and blink target. Their helmets, insignia and
// silhouettes change at each promotion.
const frost = '#a8fff8',
  snow = '#fcffed';
function bot(hull, mid, shadow, eye, trim, crest = '') {
  const shell =
    box(22, 33, 84, 62, 22, shadow, 5) +
    box(24, 35, 80, 54, 20, mid) +
    box(24, 35, 77, 48, 20, hull) +
    line('M30 49Q33 39 46 39H66', snow, 4) +
    twin(
      box(15, 54, 14, 27, 6, shadow, 4) +
        box(17, 56, 10, 18, 4, trim) +
        line('M20 60V65', snow, 3) +
        disk(36, 86, 2, ink),
    );
  const visor =
    box(29, 47, 70, 39, 17, snow) +
    box(29, 47, 70, 37, 17, shadow) +
    box(31, 50, 66, 33, 14, '#081924', 3) +
    fill('M34 66Q34 53 48 53H80Q91 53 94 59Q57 57 34 74Z', '#214358') +
    line('M39 58 44 55H49', '#6696a4', 2.5);
  const face =
    twin(box(45, 57, 10, 18, 5, eye) + box(47, 58, 6, 8, 3, 'white') + box(38, 73, 8, 3.4, 1.6, '#ff967c')) +
    line('M60 71Q64 76 68 71', eye, 3);
  return shell + crest + visor + '<g class="eyes">' + face + '</g>';
}
const socket = box(50, 31, 28, 15, 6, '#13535a', 3) + box(55, 34, 18, 6, 3, tide);
const scarf =
  p('M37 87Q63 80 92 87L89 101 59 112 39 103Z', coral, 4) +
  fill('M42 100 86 93 59 108Z', '#c72831') +
  line('M42 93 65 96', '#ffba56', 4) +
  disk(80, 101, 6, brass, 3) +
  disk(78, 99, 2.3, cream);
const rookie =
  disk(64, 68, 53, '#6494a3', 5) +
  disk(64, 64, 51, '#d6ebe5', 4) +
  disk(64, 64, 43, '#219da0', 4) +
  fill('M24 56Q34 23 71 24L39 56 77 24 90 31 32 83Z', '#59d9bd') +
  twin(disk(16, 64, 3, ink)) +
  group(
    'rotate(-8 64 64)',
    p('M37 103Q16 107 12 88L20 90 14 79 39 86Z', coral) +
      scarf +
      line('M64 37V18', ink, 6) +
      disk(64, 15, 11, brass, 4) +
      disk(61, 12, 5, lemon) +
      bot('#fff5d6', '#cfe1cf', '#69959c', '#6effef', brass, socket),
  );
const sprig =
  p('M63 32Q56 7 91 3Q92 27 63 32Z', '#9fed48', 4) +
  fill('M64 30 87 8Q85 26 64 30Z', '#29bc69') +
  p('M63 32Q43 35 35 9Q58 7 63 32Z', '#60e771', 4) +
  fill('M59 30 39 13Q46 30 59 30', '#18a669');
const leaves = twin(
  p('M54 112Q25 117 12 99L27 98Q7 96 4 74L18 81Q8 64 13 49Q32 59 31 81L48 80Z', '#0b8c70', 4) +
    fill('M8 80Q28 88 36 100Q13 96 8 80Z M18 101Q40 102 46 110Q28 111 18 101Z', '#88e74c') +
    line('M19 89 37 102', '#d4ff6d', 2),
);
const sprout =
  disk(64, 66, 52, '#127665', 5) +
  disk(64, 63, 49, '#7aec7f', 3) +
  disk(64, 63, 43, '#18605b', 3) +
  leaves +
  scarf +
  sprig +
  bot('#f9ffe5', '#9de8b3', '#208e78', '#91ff9f', '#b6fb55', socket) +
  star(64, 104, 0.84) +
  glint(103, 32, 0.69, lemon);
const plate = (top, shadow, light) =>
  p('M64 9 109 28V72Q105 102 64 124Q23 102 19 72V28Z', shadow, 5) +
  fill('M64 12 106 30V59L64 110 22 59V30Z', top) +
  fill('M23 31 64 13 105 31 64 23 23 43Z', light) +
  p('M64 26 98 41V75Q87 97 64 110Q41 97 30 75V41Z', ink, 3);
const goggles = twin(
  p('M38 33Q37 17 53 17L64 20V39L49 45L38 40Z', '#fc953d', 3) +
    disk(51, 31, 11, '#a64620', 3) +
    disk(51, 31, 8, '#1f647c') +
    fill('M44 33Q43 22 55 24L47 33Z', tide) +
    disk(48, 28, 2.7, snow),
);
const copper =
  plate('#e78a41', '#9d4829', '#ffc677') +
  twin(
    p('M36 89Q7 88 6 40L29 49Z', '#f29541', 4) +
      fill('M10 46 29 53 25 62 13 56Z', '#ffe2a2') +
      line('M13 64 27 70M17 75 28 79', '#9d441e', 4),
  ) +
  bot('#ffc783', '#f68639', '#9f4624', frost, '#ffdb79', goggles) +
  twin(p('M64 121 12 95 9 83 64 103Z', '#f78229', 4) + fill('M13 88 60 105 60 110 15 95Z', '#ffcb67')) +
  star(64, 102, 0.9) +
  glint(36, 24, 0.79);
function gem(x, y, s, l, h, d) {
  return group(
    `translate(${x} ${y}) scale(${s})`,
    p('M0 -18 13 -2 0 18 -13 -2Z', h, 3.5) +
      fill('M0 -15 0 2 -10 -2Z', l) +
      fill('M0 2 10 -2 0 14Z', d) +
      fill('M0 -15 5 -2 0 2Z', '#fff9'),
  );
}
const crystal = (x, y, s) => gem(x, y, s, '#ecffff', '#64efff', '#7355ec');
const prism =
  plate('#c2faff', '#536ad9', '#fff') +
  twin(
    p('M37 51 11 13 5 51 19 87 45 101Z', '#9c7af8', 4) +
      fill('M13 20 8 49 23 68Z', '#bbfdff') +
      fill('M14 23 19 49 29 57 22 37Z', '#54d8ff') +
      p('M27 79 6 64 10 92 43 109Z', '#7161ea', 4) +
      fill('M9 70 14 90 31 97Z', '#69ebf9'),
  ) +
  bot('#e4faff', '#82d7ff', '#5654b1', '#a1f8ff', '#89f6ff', crystal(64, 26, 1.25)) +
  twin(crystal(37, 94, 0.96)) +
  crystal(64, 104, 1.13) +
  twin(glint(27, 29, 0.7));
const aurora =
  disk(64, 63, 52, '#6be7ea', 5) +
  disk(64, 63, 44, '#313488', 3) +
  twin(
    p('M44 108Q3 89 5 54L18 67Q4 30 31 12Q23 35 44 47Z', '#7f48dc', 4) +
      fill('M25 24Q5 51 35 70Q15 45 25 24Z', '#4ef6d0') +
      fill('M9 62Q14 83 36 90L36 82Z', '#ff92eb') +
      p('M64 43 31 12 38 40Z', '#ff74d8', 3),
  ) +
  bot(
    '#ebd8ff',
    '#bc74eb',
    '#7344b1',
    '#7efbff',
    '#68ffeb',
    gem(64, 23, 1.14, '#fff0fd', '#ff85db', '#9b39eb'),
  ) +
  // The ribbon curves in front of the ring, underneath the pilot's visor.
  p('M17 70Q-2 98 48 89T115 63Q129 86 84 101T14 103Q1 95 17 70Z', '#17bcae', 4) +
  fill('M9 91Q23 108 82 90Q108 82 114 71Q117 87 80 98Q21 115 9 91Z', '#86ffda') +
  star(42, 101, 0.63) +
  star(67, 104, 0.93) +
  star(90, 92, 0.63) +
  glint(31, 30, 0.9) +
  glint(104, 42, 0.72);
const nova =
  plate(brass, '#b5491b', lemon) +
  twin(
    p('M45 109Q21 105 11 87L17 85Q6 75 4 61L15 64Q2 49 4 22L39 46Z', '#ffad18', 4) +
      fill('M7 29 31 48 27 62Q11 53 7 29ZM9 66 29 74 32 85Q17 80 9 66Z', lemon) +
      fill('M10 42 26 54 24 58Z M16 89 40 97 41 103Z', '#f87316') +
      p('M64 38 28 10 37 43Z', brass, 4) +
      fill('M33 17 44 32 38 35Z', lemon) +
      disk(28, 11, 5, '#fa5939', 3),
  ) +
  bot('#fff4bb', '#ffc637', '#be5817', '#6bffff', '#ff7826', star(64, 26, 1.12)) +
  twin(p('M64 122 20 101 25 88Q46 95 64 95Z', '#ce3834', 3) + star(34, 94, 0.75)) +
  star(64, 102, 1.1) +
  glint(15, 47, 0.75) +
  glint(80, 15, 0.83) +
  glint(104, 73, 0.83);
// Beyond Nova, the badges take their shapes from three celestial phenomena.
const comet =
  p('M9 74Q2 48 44 11L40 28 91 5 82 19 121 7 103 41 125 30Q112 96 67 113Z', '#fb5435', 5) +
  fill('M19 57 35 26 33 41 79 13 65 31 116 12 78 56 117 42 82 84Z', '#ffb827') +
  fill('M56 34 94 19 68 44 103 30 70 66Z', lemon) +
  disk(59, 72, 50, '#d33632', 5) +
  disk(59, 72, 44, '#672b4d', 4, brass) +
  group(
    'rotate(10 60 69)',
    bot(
      '#fff4d1',
      '#ff9756',
      '#b13b35',
      frost,
      '#ffbe43',
      p('M45 22 63 30 81 22 77 36 64 44 50 36Z', coral, 3) + gem(64, 29, 0.89, '#fffabc', brass, '#e94936'),
    ),
  ) +
  p('M7 80Q27 110 72 92L99 85 88 100 111 97Q85 123 46 119Q20 116 7 80Z', coral, 4) +
  fill('M13 91Q37 114 89 91L73 104 100 101Q46 127 13 91Z', brass) +
  star(42, 102, 0.96) +
  star(68, 101, 0.65) +
  glint(98, 27, 0.87) +
  glint(109, 81, 0.8, lemon);
const quasar =
  disk(64, 64, 53, '#35195a', 5) +
  disk(64, 64, 47, '#6f45d3', 4, '#d08aff') +
  twin(p('M40 49 23 8 46 17 61 36Z', '#a24aef', 4) + fill('M28 14 41 22 41 39Z', '#fb92ff')) +
  gem(64, 23, 1.17, '#fff7fb', '#fc60dd', '#5737c9') +
  group(
    'rotate(-24 64 64)',
    line('M4 64C4 26 124 26 124 64', ink, 10) + line('M4 64C4 26 124 26 124 64', '#66fff7', 5),
  ) +
  bot(
    '#b8a6ff',
    '#8246f1',
    '#422284',
    frost,
    '#8efff7',
    box(49, 33, 30, 11, 5, '#4e329e', 2) + line('M55 38H73', '#f69dff', 3),
  ) +
  twin(p('M64 124 19 97 41 88 64 99Z', '#7142d1', 4) + fill('M61 103 26 97 61 118Z', '#df81ff')) +
  group(
    'rotate(-24 64 64)',
    line('M4 64C4 109 124 109 124 64', ink, 11) +
      line('M4 64C4 109 124 109 124 64', '#41f0fe', 6) +
      line('M14 82Q46 108 105 87', '#e9ffff', 3),
  ) +
  crystal(64, 104, 1.12) +
  star(34, 104, 0.65) +
  star(95, 94, 0.65) +
  glint(101, 32, 1.1) +
  glint(18, 71, 0.7);
const zenith =
  disk(64, 58, 51, '#ffae21', 4) +
  disk(64, 58, 45, '#146d78', 3, lemon) +
  twin(
    p('M30 95 13 84 18 78Q4 70 4 49L14 55Q1 39 5 13L33 41Z', brass, 4) +
      fill('M7 18 26 36 22 56Q8 44 7 18Z M7 55 24 67 25 78Q9 71 7 55Z', snow) +
      fill('M9 31 24 42 23 48Z M10 61 26 71 23 74Z', '#96ebee') +
      p('M34 50 23 11 50 24 64 6 64 34Z', lemon, 3) +
      fill('M28 17 50 30 35 39Z', '#ee8b1b') +
      disk(23, 11, 5, tide, 3),
  ) +
  bot(
    '#fffde0',
    '#ffdc69',
    '#af6720',
    '#8afff9',
    lemon,
    gem(64, 24, 1.18, lemon, '#ffbc29', '#ff7726') + crystal(64, 24, 0.78),
  ) +
  twin(
    p('M64 123Q17 112 8 80L25 85 22 76 64 99Z', brass, 3.5) +
      fill('M14 85 31 91 29 84 59 102 58 117Q27 105 14 85Z', snow) +
      fill('M19 91 54 109 52 112Z', '#79deda') +
      star(30, 94, 0.71),
  ) +
  gem(64, 101, 1.38, '#f7ffff', '#14d4ce', '#00849c') +
  star(64, 101, 0.82) +
  twin(glint(38, 23, 0.63) + glint(14, 48, 0.82) + glint(48, 113, 0.67, lemon));
const medals = {
  daily,
  trials,
  rally,
  journal,
  rookie,
  sprout,
  copper,
  prism,
  aurora,
  nova,
  comet,
  quasar,
  zenith,
};
export function badge(k) {
  const name = Object.prototype.hasOwnProperty.call(medals, k) ? k : 'rookie';
  return `<svg class="i i-${name}" viewBox="0 0 128 128" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${medals[name]}</svg>`;
}

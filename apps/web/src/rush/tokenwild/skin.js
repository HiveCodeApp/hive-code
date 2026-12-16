// Layered enamel badges and field illustrations. Colors from top left to shade.
const ink = '#122a37',
  porcelain = '#fffcec',
  ice = '#a2ffff',
  brass = '#ffc244';
const p = (d, c = 'none', w = 3, s = ink) => `<path d="${d}" fill="${c}" stroke="${s}" stroke-width="${w}"/>`;
const f = (d, c) => p(d, c, 0);
const stroke = (d, c, w = 2) => p(d, 'none', w, c);
const o = (x, y, r, c, w = 0, s = ink) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" stroke="${s}" stroke-width="${w}"/>`;
const r = (x, y, w, h, a, c, b = 0, s = ink) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${a}" fill="${c}" stroke="${s}" stroke-width="${b}"/>`;
const group = (attrs, inner) => `<g transform="${attrs}">${inner}</g>`;
const sparkle = (x, y, s, c = '#fff') =>
  group(`translate(${x} ${y}) scale(${s})`, f('M0 -10Q1 0 8 0Q1 1 0 10Q-1 1 -8 0Q-1 0 0 -10', c));
const palette = {
  core: ['#ffffeb', '#fff6d8', '#c2dcce', '#739396', '#65fff0'],
  runner: ['#daff87', '#4deca1', '#18b581', '#078274', '#baff58'],
  tank: ['#c7fbff', '#579df9', '#2567c0', '#224583', '#74ffff'],
  ranger: ['#ffd8ff', '#be94ff', '#8f57d9', '#643d93', '#ff97fa'],
  breaker: ['#fffcb1', '#ffbc37', '#ff791e', '#bb4622', '#ffce48'],
};
function pilot(k) {
  const [glint, hull, mid, lo, led] = palette[k];
  const scout = k === 'core',
    heavy = k === 'tank',
    fox = k === 'ranger',
    dig = k === 'breaker';
  const sides = (svg) => svg + group('translate(96 0) scale(-1 1)', svg);
  const ears = fox
    ? sides(
        p('M12 43 8 6Q9 2 13 5L39 25Z', hull, 4) +
          f('M14 12 18 32 30 27Z', lo) +
          f('M15 14 18 25 22 21Z', '#ffb2e6'),
      )
    : heavy
      ? sides(p('M21 37Q-1 32 6 10L12 18 29 20Z', brass, 4) + f('M7 17 14 23H23L21 29 11 26Z', '#fff3a6'))
      : dig
        ? p('M35 23V12Q48 2 61 12V23', mid, 4)
        : scout
          ? stroke('M49 26Q51 16 47 10', ink, 4) +
            p('M49 16Q42 -1 66 0Q64 18 49 16Z', '#97ec51', 2.8) +
            f('M50 15 63 3Q62 17 50 15', '#21b876') +
            p('M48 15Q36 20 30 4Q47 1 48 15Z', '#60dd70', 2.8) +
            f('M46 14 33 6Q38 17 46 14', '#14a572')
          : sides(
              p('M20 48 2 15 28 21 37 35Z', glint, 4) +
                f('M10 22 22 38 24 25Z', mid) +
                p('M22 46 3 31 6 46 22 53', hull),
            );
  const body =
    p('M11 86Q11 72 28 68H68Q85 72 85 86L62 94H34Z', lo, 4) +
    sides(p('M9 83Q10 67 26 69L34 82 25 90Z', hull) + f('M12 80Q13 71 24 71L26 74Q17 74 12 80', glint)) +
    p('M26 80H70L60 94H36Z', mid) +
    f('M39 84H57L48 91Z', led);
  const scarf =
    p('M30 82Q11 87 3 65L14 68 12 60Q25 62 30 82Z', '#fc5e32') +
    p('M21 70Q48 61 75 70L72 81 44 90 24 82Z', '#ff6934') +
    f('M27 80 69 75 44 87Z', '#d03228') +
    stroke('M27 76 42 79', '#ffba47', 3) +
    o(64, 81, 5, brass, 2) +
    o(63, 80, 2, porcelain);
  const head =
    r(10, 19, 76, 57, 21, lo, 4) +
    r(12, 21, 71, 51, 19, mid) +
    r(12, 21, 68, 45, 18, hull) +
    stroke('M17 34Q20 24 33 24H56', glint, 4) +
    sides(
      r(4, 41, 11, 22, 5, lo, 3) + r(6, 44, 6, 12, 2, scout ? brass : mid) + stroke('M8 46V50', glint, 2),
    ) +
    (heavy
      ? f('M37 21H59L56 37H40Z', porcelain) + f('M44 21H52V37H44Z', mid)
      : fox
        ? f('M38 21H58L48 35Z', glint)
        : scout
          ? r(38, 17, 20, 13, 5, '#23736e', 2.5) + r(42, 20, 12, 5, 2, led)
          : '');
  const glass =
    r(16, 32, 64, 38, 16, glint) +
    r(16, 33, 64, 35, 15, lo) +
    r(18, 36, 60, 31, 14, '#071926', 2.5) +
    f('M21 53V48Q22 38 35 38H65Q73 39 75 45Q37 43 21 59Z', '#244657') +
    stroke('M26 44 30 41H36', '#648393', 2.3);
  const eyes = dig
    ? r(25, 46, 46, 11, 4, led) +
      r(29, 47, 20, 4, 2, porcelain) +
      stroke('M34 48V56M43 48V56M52 48V56M61 48V56', ink, 2.4)
    : heavy
      ? f('M27 44 43 49 40 56H30Z M69 44 53 49 56 56H66Z', led)
      : sides(r(30, 43, 9, 16, 4.5, led) + r(32, 44, 5, 7, 2.5, '#faffff')) +
        (scout ? stroke('M44 55Q48 61 52 55', led, 2.5) + sides(r(24, 57, 7, 3, 1.5, '#ff9276')) : '');
  const gear = heavy
    ? sides(
        p('M11 48 24 58 32 58 32 75 16 75 9 65Z', hull) + f('M14 59 26 65V72H18Z', mid) + o(20, 66, 3, glint),
      ) + p('M13 39 16 27 48 36 80 27 83 39 48 46Z', mid)
    : dig
      ? p('M9 40V34Q12 12 37 15V11Q48 8 59 11V15Q85 12 87 34V40Z', hull, 4) +
        f('M14 32Q19 15 36 18L34 23Q24 22 14 32', glint) +
        f('M68 18Q80 20 84 36H61L65 30Z', mid) +
        p('M40 13V31H56V13', mid, 2.5) +
        r(6, 32, 84, 9, 4, brass, 3) +
        stroke('M11 35H39', glint, 3) +
        o(48, 24, 11, '#405065', 3) +
        o(48, 24, 7, ice, 2) +
        o(46, 22, 3, 'white')
      : scout
        ? sides(o(24, 69, 2.1, ink) + o(24, 68, 1, 'white'))
        : '';
  return (
    body +
    (scout || fox ? scarf : '') +
    group(
      scout ? 'rotate(-8 48 52)' : fox ? 'rotate(5 48 52)' : '',
      ears + head + glass + '<g class="eyes">' + eyes + '</g>' + gear,
    )
  );
}
const coin =
  p(
    'M7 30Q7 25 12 22L44 5Q48 3 53 5L85 22Q90 25 90 30V67Q90 72 85 74L53 92Q48 94 43 92L12 75Q7 73 7 67Z',
    '#bd530f',
    5,
  ) +
  f('M10 53H87V67L48 89 10 68Z', '#eda01e') +
  f('M48 72 87 54V67L48 89Z', '#d3660f') +
  p('M10 26 48 5 86 26V65L48 86 10 65Z', '#ffce33', 3, '#f68809') +
  f('M10 26 48 5V46H10Z', '#fff790') +
  f('M48 5 86 26 48 46Z', '#ffea65') +
  f('M48 46 86 26V65L48 86Z', '#ffb10b') +
  p('M19 31 48 15 77 31V60L48 76 19 60Z', '#ef8411', 3, '#fff78c') +
  f('M20 32 48 17 76 32V41L48 26 20 41Z', '#ce5a13') +
  f('M30 32H69L66 43H57L53 63H40L44 43H27Z', '#ca5410') +
  f('M30 30H69L66 40H56L52 60H40L44 40H27Z', '#fff6ac') +
  f('M30 30H69L67 35H29Z', 'white') +
  stroke('M15 26 44 10', 'white', 4) +
  sparkle(73, 23, 1.2);
const bolt =
  p('M41 5H77L82 13 62 37H82L85 43 36 93H15L29 58H8Z', '#1354a2', 5) +
  p('M40 5H77L54 35H80L18 89 33 52H9Z', '#27cdef', 3, '#165076') +
  f('M41 7H73L52 20 15 49Z', '#97fffd') +
  f('M16 49 52 20 42 40 73 37 27 78 41 48Z', '#ddffff') +
  f('M35 45 53 20 45 40 67 39 34 68 45 45Z', 'white') +
  stroke('M39 13 17 45', '#fff', 3) +
  sparkle(66, 14, 1.05);
const star =
  p('M48 3 62 30 93 35 72 59 76 89 48 76 20 89 24 59 3 35 34 30Z', '#ed7816', 5) +
  f('M48 6 61 32 89 36 69 55 74 83 48 69 22 83 27 55 7 36 35 32Z', '#ffc614') +
  f('M48 6 48 48 7 36 35 32Z', '#fff38f') +
  f('M48 48 89 36 69 55 74 83Z', '#ff9a1f') +
  f('M48 48 74 83 48 69Z', '#ffdc3f') +
  f('M48 48 27 55 22 83Z', '#ffec74') +
  stroke('M17 38 37 35 45 19', 'white', 4);

const launch =
  group(
    'rotate(40 48 48)',
    p('M31 55Q28 73 48 103Q68 73 65 55Z', '#ff4c13', 4) +
      f('M35 59Q36 74 48 94Q61 73 61 59Z', '#ffc024') +
      f('M40 62 48 85 56 62Z', '#fffdd8') +
      p('M30 35Q9 46 16 80L37 59H59L80 80Q87 46 66 35Z', '#ff5744', 4) +
      f('M23 54 29 48 31 60 18 73ZM71 49 76 55 78 73 65 60Z', '#a62237') +
      r(32, 54, 32, 14, 4, '#375164', 4) +
      r(36, 62, 24, 4, 1, brass) +
      p('M48 -7Q17 17 31 58H65Q79 17 48 -7Z', '#ffe7c4', 4) +
      f('M48 -4Q67 24 46 56H63Q75 22 48 -4', '#8baaba') +
      f('M33 53Q25 22 47 0Q34 22 40 53Z', 'white') +
      p('M28 22Q32 4 48 -7Q64 4 68 22Z', '#ff493d', 3.5) +
      f('M48 -4Q60 7 65 20H54Z', '#c72c39') +
      stroke('M35 16 42 6', '#ffca7c', 4) +
      o(48, 37, 14, '#d9892e', 3) +
      o(48, 36, 12, '#ffe36c') +
      o(48, 36, 9, '#1175b0', 2.5) +
      o(46, 34, 6, '#55e8ff') +
      o(44, 32, 3, porcelain) +
      p('M44 56 48 47 52 56V74L48 80 44 74Z', '#ff5b38', 2.5),
  ) +
  sparkle(88, 52, 0.95, '#ffffad') +
  sparkle(39, 7, 0.7) +
  stroke('M7 58 17 48M34 92 45 81', '#fff9a0', 3);
const blueprint =
  group(
    'rotate(-25 48 48)',
    r(10, 29, 69, 53, 5, '#146dba', 4) +
      r(15, 32, 53, 45, 4, '#208bd2') +
      stroke('M21 33V74M35 33V74M49 33V74M63 33V74M14 44H69M14 56H69M14 68H69', '#56d9ee', 2) +
      r(66, 25, 15, 59, 7, '#50d8ff', 3) +
      o(74, 78, 6, porcelain, 2) +
      o(74, 78, 3, '#2283a4'),
  ) +
  group(
    'rotate(38 48 48)',
    r(38, 26, 19, 71, 6, '#bc5421', 4) +
      r(40, 36, 8, 57, 4, '#fd9b33') +
      r(38, 51, 19, 8, 2, brass, 2) +
      stroke('M41 71 54 65M41 80 54 74M41 89 54 83', '#a84820', 2) +
      p('M6 42Q6 11 37 10H65V15H72V10H84V42H72V37H65V42H35L31 35Q15 31 6 42Z', '#acc9cf', 4) +
      f('M9 37Q12 14 38 12H62V29H32Q19 28 9 37Z', porcelain) +
      f('M35 34H64V40H36L32 34 11 38Z', '#7599b3') +
      r(36, 7, 22, 38, 4, '#ff8d19', 3) +
      r(39, 9, 16, 26, 3, brass) +
      o(47, 24, 6, ink) +
      o(46, 23, 4, ice) +
      r(71, 7, 15, 38, 3, '#90bcc7', 3) +
      r(73, 9, 11, 19, 2, porcelain),
  ) +
  sparkle(18, 14, 0.86, '#ffffc6');
const atlas =
  p('M6 23 33 10 61 22 90 10V73L61 86 33 74 6 86Z', '#fff3b9', 5) +
  f('M11 27 33 16 61 28 85 17V69L61 80 33 69 11 79Z', '#7fddc5') +
  f('M11 27 33 16 61 28 85 17 68 46 46 39 32 53 11 56Z', '#b9e859') +
  f('M11 79 33 53 56 68 74 65 85 54V69L61 80 33 69Z', '#f9d273') +
  f('M33 16 61 28V80L33 69Z', '#805e322d') +
  stroke('M18 48 23 42M28 37 36 39M44 44 49 49M56 56 62 56', ink, 4) +
  p('M68 55Q43 31 47 19Q50 3 68 3Q87 3 88 20Q90 32 68 55', '#ff5343', 4) +
  o(68, 23, 9, '#fff8c4', 3);
const squad =
  group('translate(-6 -1) rotate(-12 30 32) scale(.68)', pilot('tank')) +
  group('translate(39 -2) rotate(11 30 32) scale(.68)', pilot('ranger')) +
  group('translate(12 24) scale(.76)', pilot('runner'));
const fields = [
  ['#43b9d5', '#ffcf43', '#8ab740', '#246957'],
  ['#78deee', '#fdffa6', '#249585', '#2c586e'],
  ['#f3a7ab', '#fef88a', '#b46ea9', '#635693'],
  ['#f18456', '#ffdd68', '#c47352', '#824b43'],
  ['#6fcfc9', '#ffffae', '#498e7d', '#255a66'],
  ['#619edb', '#edfffa', '#537abe', '#3c457e'],
  ['#f09b69', '#ffea88', '#ad654f', '#7c4048'],
  ['#39cac8', '#c8ffe5', '#3b79a4', '#23526b'],
  ['#da7853', '#ffd45c', '#885b65', '#4b3d54'],
  ['#62b7e4', '#fffaff', '#765bcc', '#3f4d93'],
  ['#8b7fc4', '#ffcb9c', '#985586', '#553866'],
  ['#4e4a87', '#ff735c', '#924366', '#30274c'],
];
function valley(i) {
  const [sky, sun, dusk, shade] = fields[i];
  const flip = i % 2 ? 'translate(96 0) scale(-1 1)' : '';
  const pine = (x, y, s) =>
    group(
      `translate(${x} ${y}) scale(${s})`,
      f('M-3 0V-9H-14L-7 -21H-11L0 -42 10 -21H6L14 -9H3V0Z', shade) + f('M0 -42V-10H-13L-6 -22H-10Z', dusk),
    );
  const water = [1, 5, 7].includes(i);
  const terrain =
    f('M3 3H93V93H3Z', sky) +
    o(64, 31, 18, sun) +
    f('M7 25H42Q39 18 30 20Q23 10 15 20Q9 20 7 25M46 37H86Q81 31 76 33Q68 25 60 33Q51 31 46 37', '#fff9') +
    f('M3 32 13 37 26 21 57 54 75 33 93 49V93H3Z', dusk) +
    f('M26 21 26 55 57 54ZM75 33 75 57 93 49Z', shade) +
    f('M26 21 17 32 25 29 29 34 32 31 40 36Z', '#fff9c1') +
    f('M3 50 34 58 54 55 93 46V93H3Z', shade) +
    f('M3 60 52 65 93 57V93H3Z', water ? '#57c4d5' : dusk) +
    (water
      ? stroke('M34 71H62M52 76H77M10 80H46', '#bffff9', 2)
      : f('M46 65Q85 70 56 77T63 93H39Q23 85 50 77T42 65Z', sun)) +
    (i === 7 ? f('M31 47H48V69H31Z', '#e6ffff') + f('M37 49H45V69H37Z', '#88dfea') : '') +
    (i > 7
      ? f('M46 59V29H53V19H60V30H67V59Z', shade) + r(50, 36, 13, 7, 2, sun) + stroke('M56 18V9', sun, 2)
      : '') +
    pine(16, 74, 0.9) +
    pine(32, 81, 0.64) +
    pine(80, 77, i === 4 ? 1.3 : 0.82) +
    pine(70, 88, 0.47) +
    f('M3 66 42 93H3ZM93 69 62 93H93Z', shade);
  return group(flip, terrain) + r(3, 3, 90, 90, 4, 'none', 5, ink);
}
export const illustrations = {
  ...Object.fromEntries(Object.keys(palette).map((k) => [k, pilot(k)])),
  tokens: coin,
  energy: bolt,
  star,
  build: blueprint,
  raid: launch,
  squad,
  overview: atlas,
  ...Object.fromEntries(fields.map((_, i) => ['valley' + i, valley(i)])),
};

// A shared plinth and perspective keep the miniatures readable at menu scale.
function slab(y, width, height, cap, front, side) {
  const w = width / 2,
    d = width * 0.17;
  return group(
    'translate(48 ' + y + ')',
    p(`M-${w} 0V${height}L0 ${height + d} ${w} ${height}V0L0 -${d}Z`, front, 3.5) +
      f(`M0 ${d}V${d + height - 2}L${w - 2} ${height - 1}V0Z`, side) +
      p(`M-${w} 0 0 -${d} ${w} 0 0 ${d}Z`, cap, 2.5),
  );
}
function drum(y, w, h, c, light, shadow) {
  const rim = `M-${w} 0Q0 -${0.61 * w} ${w} 0`;
  return group(
    'translate(48 ' + y + ')',
    p(rim + `V${h}Q0 ${h + w * 0.65} -${w} ${h}Z`, c, 3.5) +
      f(`M3 1H${w - 2}V${h}Q${w * 0.46} ${h + w * 0.28} 3 ${h + w * 0.28}Z`, shadow) +
      p(rim + `Q0 ${w * 0.6} -${w} 0Z`, light, 2.2) +
      stroke(`M-${w * 0.68} ${w * 0.24 + 1}v${h - 4}`, '#fff9', 4),
  );
}
const mtl = '#526a7f',
  edge = '#2a4357',
  ivory = '#f7f1d7',
  shadow = '#94afbd',
  coral = '#f74643';
const pad = slab(69, 86, 10, mtl, edge, ink) + stroke('M15 79 31 84M65 84 81 79', ice, 3);
const mount = pad + drum(57, 32, 15, ivory, '#adbcc2', shadow);
const pair = (x) => x + group('translate(96 0) scale(-1 1)', x);
const cast = pair(
  r(8, 25, 14, 43, 4, ivory, 3) + r(8, 21, 14, 12, 3, brass, 3) + stroke('M12 26H17', ink, 2),
);
const stack = (x, y, n) =>
  group(
    `translate(${x} ${y})`,
    Array.from({ length: n }, (_, i) =>
      group(`translate(-48 ${-i * 6})`, drum(0, 12, 6, brass, '#ffea7a', '#d67718')),
    ).join('') + stroke(`M-5 ${-(n - 1) * 6}H5`, '#dd7e22', 2),
  );
const orbital = (y, c, hi) =>
  o(48, y, 26, c, 3.5) +
  o(43, y - 5, 20, hi) +
  o(39, y - 10, 8, '#fff8') +
  o(32, y, 3, porcelain) +
  sparkle(55, y - 11, 0.9);
const works = {
  wall:
    slab(61, 86, 11, mtl, edge, ink) +
    slab(36, 79, 24, ivory, mtl, edge) +
    slab(33, 85, 9, ivory, shadow, mtl) +
    slab(30, 66, 6, '#44d7ba', '#3ab9ab', '#348d95') +
    stroke('M15 53 39 61M56 61 81 53', ice, 4) +
    stroke('M29 29 46 35M37 25 54 31M46 22 63 28', edge, 3),
  mine:
    pad +
    drum(48, 34, 20, brass, ivory, '#f08114') +
    drum(43, 25, 9, mtl, ink, edge) +
    cast +
    group('translate(24 3) scale(.5)', coin) +
    r(29, 56, 38, 17, 4, mtl, 3) +
    r(33, 59, 30, 10, 2, ink) +
    stroke('M37 64H58', brass, 4) +
    stack(71, 70, 3) +
    sparkle(25, 21, 1.15),
  vault:
    pad +
    slab(38, 72, 28, ivory, brass, '#d0771b') +
    slab(35, 80, 10, ivory, shadow, mtl) +
    pair(r(10, 41, 9, 25, 3, mtl, 2)) +
    o(40, 62, 18, mtl, 3) +
    o(40, 62, 12, brass, 3) +
    stroke('M40 57V67', ink, 4) +
    stack(27, 34, 3) +
    stack(66, 34, 4) +
    stack(45, 39, 6) +
    sparkle(59, 10, 1.1),
  solar:
    mount +
    drum(40, 16, 14, ivory, shadow, mtl) +
    p('M6 45 21 6 92 21 76 65 6 51Z', shadow, 3.5) +
    p('M6 45 21 6 92 21 76 60Z', ivory, 3) +
    f('M11 42 24 10 87 24 74 56Z', '#3e44bd') +
    stroke('M21 20 82 34M16 31 79 45M40 13 27 46M56 17 43 49M72 21 59 53', '#9acafa', 2) +
    f('M14 41 54 16 71 20 29 46Z M37 48 77 21 85 23 43 49Z', '#95cdff55') +
    sparkle(78, 22, 1.3),
  battery:
    mount +
    drum(23, 28, 36, '#27dcf5', ice, '#0da2d6') +
    pair(r(16, 24, 10, 38, 4, ivory, 3)) +
    stroke('M31 43V53M65 36V52', ice, 3) +
    drum(18, 33, 11, ivory, '#cdedf5', shadow) +
    drum(11, 20, 7, edge, ice, ink) +
    group('translate(35 32) scale(.28)', bolt),
  factory:
    pad +
    pair(
      r(18, 7, 17, 30, 4, mtl, 3) +
        r(16, 4, 21, 12, 4, coral, 3) +
        stroke('M21 10H32', ink, 4) +
        stroke('M20 21H33', porcelain, 4),
    ) +
    slab(34, 73, 32, '#ff9939', ivory, shadow) +
    slab(31, 81, 10, '#ffa83c', '#fa6a1a', '#c94220') +
    r(25, 49, 46, 27, 5, brass, 3) +
    r(31, 48, 34, 29, 3, ink, 3) +
    stroke('M35 54H61M35 60H61', mtl, 3) +
    r(30, 22, 36, 18, 7, ivory, 3) +
    stroke('M42 29V34M54 29V34', ink, 4),
  lab:
    mount +
    drum(48, 31, 12, '#8852d9', ivory, '#53348a') +
    orbital(34, '#8644dc', '#b579fb') +
    stroke('M21 27C-15 56 67 67 85 36Q91 24 73 21', ink, 6) +
    stroke('M21 27C-15 56 67 67 85 36Q91 24 73 21', ivory, 3) +
    o(76, 45, 6, ice, 2) +
    o(18, 27, 5, '#f899ff', 2),
  turret:
    mount +
    drum(46, 26, 13, coral, mtl, '#b52035') +
    r(15, 10, 61, 41, 10, '#b52732', 3.5) +
    r(17, 11, 52, 29, 8, coral) +
    r(34, 12, 11, 12, 2, porcelain) +
    stroke('M23 17H28M53 17H59M23 22H28M53 22H59', ink, 2) +
    pair(r(8, 24, 12, 28, 5, ivory, 3) + r(8, 19, 12, 12, 3, coral, 3)) +
    o(47, 39, 20, mtl, 3) +
    o(53, 46, 20, edge, 4) +
    o(53, 46, 13, coral, 2) +
    o(53, 46, 9, brass) +
    o(52, 45, 5, porcelain),
  pulse:
    mount +
    drum(45, 30, 15, '#ed5b9a', ink, '#b93470') +
    orbital(32, '#e8427e', '#ff93cd') +
    pair(p('M24 58 9 19 23 16 35 47Z', '#ed5b9a', 3.5) + p('M8 18 24 15 27 26 11 30Z', ivory)) +
    p('M37 37H59L54 62H42Z', '#ed5b9a') +
    r(36, 33, 24, 11, 3, ivory, 3),
};
Object.assign(illustrations, works);

// Expedition bots and captain portraits. Keep the face high enough to clear
// the action tile label at small scales.
const jade = '#18c897',
  lime = '#caff45',
  royal = '#2d65d6',
  rose = '#ff668a';
const ledEyes = (c) =>
  '<g class="eyes">' + pair(r(32, 45, 8, 14, 4, c) + r(34, 46, 4, 6, 2, '#fff')) + '</g>';
const screen =
  r(19, 37, 58, 30, 14, '#081d2a', 3) + f('M21 52Q21 39 34 39H63Q73 39 74 44Q44 43 22 55Z', '#224459');
const fan = group(
  'rotate(-30 15 63)',
  o(15, 63, 14, ivory, 3.5) +
    o(15, 63, 10, '#1e5061', 2) +
    stroke('M15 55V71M7 63H23', '#81ffdc', 4) +
    o(15, 63, 4, brass, 2),
);

const patch =
  pair(fan + stroke('M11 82 9 87M16 83 14 92', '#9effde', 3)) +
  r(34, 64, 28, 20, 7, jade, 4) +
  r(40, 73, 16, 7, 3, ice, 2) +
  r(13, 13, 70, 62, 26, '#66c6ad', 4) +
  r(15, 15, 66, 54, 24, '#fffbe3') +
  pair(f('M15 41Q17 24 29 22L31 33 16 45Z', '#5df6c4')) +
  r(17, 35, 62, 34, 16, '#188d7b', 2) +
  screen +
  ledEyes('#6afac7') +
  stroke('M44 55Q48 60 52 55', '#7efadb', 2.4) +
  p('M43 16H53V22H60V31H53V37H43V31H36V22H43Z', jade, 2, '#0e6c60') +
  stroke('M40 25H55', '#8dffa7', 2) +
  sparkle(77, 20, 1.06);
const arc =
  pair(
    p('M15 53 12 32 4 24 4 9H12V20L17 23V6H25V27L21 31 29 43Z', '#ec8146', 3.3) +
      stroke('M7 12V20M20 9V23', '#fff090', 3) +
      o(8, 8, 5, lime, 2.5) +
      o(21, 6, 4, lime, 2),
  ) +
  p('M9 83 17 61H79L87 83 66 79 61 93H35L30 79Z', '#5b3998', 3.5) +
  r(14, 23, 68, 52, 18, '#8152bf', 4) +
  r(17, 25, 62, 40, 16, '#b38afb') +
  stroke('M26 33Q33 26 47 28', '#ffd3ff', 3) +
  p('M13 38H83L79 61 68 68H56L48 61 40 68H28L17 61Z', lime, 4) +
  pair(
    r(20, 43, 23, 18, 7, '#21414b', 2) +
      f('M23 54 31 45H40L26 59Z', '#9aff74') +
      stroke('M33 57 40 50', lime, 2.7),
  ) +
  p('M48 43 43 50 48 54 53 50Z', '#e28539', 2) +
  p('M44 69H57L50 77H56L41 92 45 81H39Z', lime, 2) +
  p('M33 18 45 5 48 11 63 3 49 20 46 15Z', lime, 2.6);
const kite =
  p('M48 8 84 22V49Q83 73 48 92Q13 73 12 49V22Z', brass, 4.5) +
  f('M15 24 48 11 81 24 48 34 21 60Z', '#fff3a6') +
  p('M48 17 76 28V48Q76 67 48 82Q20 67 20 48V28Z', '#11cbd7', 3.5) +
  f('M48 20V79Q23 64 23 48V30Z', '#267bed') +
  f('M24 31 48 21 73 30 48 40Z', '#80ffff') +
  p('M48 27 57 43 48 70 39 43Z', '#deffff', 2.5, '#00619a') +
  f('M48 31V63L42 43Z', '#50eaff');
const bastion =
  pair(p('M20 34 2 26 7 45 25 56M22 56 5 49 14 65 28 67', ice, 3)) +
  kite +
  sparkle(73, 21, 1.25) +
  sparkle(24, 63, 0.92);
const guardian =
  pair(p('M26 84 6 86 3 69 17 49 34 61Z', royal, 4) + p('M5 71 24 59 27 69 7 80Z', brass, 3)) +
  p('M20 59H74L68 86 48 94 26 86Z', '#164ca8', 4) +
  stroke('M29 78 48 85 65 78', brass, 3) +
  r(12, 17, 70, 56, 16, '#16438d', 4) +
  r(14, 19, 65, 47, 14, royal) +
  r(17, 32, 61, 34, 13, '#0e2340', 3) +
  f('M20 49Q23 34 31 34H62Q73 35 75 42Z', '#1e4561') +
  pair(
    f('M25 43 43 48 40 55H30Z', ice) +
      p('M13 39 21 48 29 68 19 75 9 63Z', brass, 3) +
      f('M13 44 19 52 24 68 14 60Z', '#fff4a7'),
  ) +
  p('M31 62 42 59H54L65 62 61 72H34Z', royal, 3) +
  stroke('M38 65V68M44 64V68M50 64V68', ice, 2.3) +
  p('M15 33 9 8 32 21 48 2 64 21 87 8 81 33 48 41Z', brass, 4) +
  f('M14 14 31 25 48 7 65 25 82 14 76 28 48 34 20 28Z', '#fff3a3') +
  p('M48 9 59 23 48 37 37 23Z', '#26dccc', 3) +
  f('M48 13V30L41 23Z', '#b6ffff') +
  group('translate(41 41) scale(.58)', kite) +
  sparkle(12, 17, 0.8);
const iris =
  pair(
    p('M38 77Q11 97 2 61L11 68 7 49 27 60Z', '#e3394e', 3.5) + f('M8 66Q16 80 26 76L15 65 20 76Z', '#ff941f'),
  ) +
  p('M23 71H73L66 88 44 94 28 87Z', '#cf3151', 4) +
  stroke('M29 79 47 85 63 80', '#ff9573', 4) +
  o(53, 85, 5, brass, 2) +
  pair(
    p('M16 42Q5 23 10 3Q32 10 42 29Z', rose, 4) +
      f('M16 11Q17 28 22 32L34 25Z', porcelain) +
      f('M19 16 22 28 28 24Z', '#ab3556'),
  ) +
  p('M15 46Q15 19 48 19T81 46V51L90 48 82 65 60 76H36L14 65 6 48 15 51Z', porcelain, 4) +
  f('M16 50Q16 21 48 21T80 50L67 43 48 56 29 43Z', rose) +
  p('M18 38 48 44 78 38 72 58 58 67H38L24 58Z', '#102a39', 3) +
  pair(r(30, 46, 9, 13, 4, '#ff9ab7') + o(33, 49, 2, 'white') + stroke('M18 58 24 61', '#fb8080', 3)) +
  stroke('M44 58Q48 63 52 58', '#ffb3ba', 2.5) +
  group('translate(29 5) scale(.4)', star) +
  sparkle(61, 13, 0.9);
const starfall =
  p('M21 71Q16 41 47 24L40 37 89 5 76 38 92 26Q74 70 43 74Z', '#ff4982', 4) +
  f('M28 59 77 18 63 44 81 36 54 63Z', '#ff9957') +
  f('M40 53 68 28 56 49Z', '#fffabe') +
  p('M38 82 4 84 20 73 5 63 23 60 19 47 38 66 63 53 57 70 88 77 53 82 48 93Z', '#ef45a3', 3.5) +
  o(37, 60, 25, '#bf2d77', 3.5) +
  o(36, 57, 22, '#ff78ac') +
  group('translate(16 38) scale(.43)', star) +
  sparkle(15, 40, 1.1) +
  sparkle(74, 61, 1.14) +
  sparkle(52, 13, 0.88, '#fff897');
Object.assign(illustrations, { patch, arc, atlas: guardian, iris, bastion, starfall });

// Painted postcards for Frost Basin and Moonlit Garden, including the
// landmarks that distinguish each stage even at the small map scale.
const frost = '#d6ffff',
  snow = '#fbffff',
  fjord = '#274a71',
  plum = '#35294e';
function postcard(n, landmark) {
  const winter = n < 4,
    back = winter ? fjord : plum;
  const sky = ['#4abfe9', '#81d2db', '#527cc4', '#8e8ada', '#bf7bb7', '#6755a5', '#543d9f', '#29265c'][n];
  const light = winter ? frost : '#ffb1d8';
  const skybox =
    r(3, 3, 90, 90, 2, sky) +
    o(n % 2 ? 22 : 73, 24, 13, winter ? '#fff7b8' : '#ffd8e7') +
    (winter
      ? f('M4 29H50Q43 22 35 24Q19 12 13 26Z', '#fffe') +
        f('M4 50 24 32 36 44 69 23 93 45V68H4Z', '#628bb6') +
        f('M10 45 24 32 36 44 67 24 80 35 64 32 30 54 24 40Z', frost)
      : o(n % 2 ? 28 : 79, 20, 11, sky) +
        sparkle(46, 13, 0.56) +
        sparkle(n % 2 ? 73 : 20, 26, 0.58, '#ffd4eb') +
        f('M4 44Q32 26 52 44Q67 29 93 37V65H4Z', '#875097')) +
    f('M3 40 40 54 93 43V93H3Z', back) +
    f('M3 53 50 59 93 53V93H3Z', winter ? '#9feaf4' : '#aa79c9');
  const pine = group(
    'translate(3 40)',
    f('M1 26 5 16 3 16 10 1 17 16 15 16 20 26H13V36H8V26Z', back) + f('M3 16 10 1 10 12Z', light),
  );
  const fringe = winter
    ? pine + group('translate(96 1) scale(-1 1)', pine)
    : f('M4 77V51Q14 51 15 65Q20 58 28 57Q27 67 15 76Z M92 78V49Q82 55 83 66L75 61Q72 71 83 79Z', back) +
      o(12, 60, 4, '#ff9eb6') +
      o(84, 63, 4, '#fda0d9');
  return (
    skybox + landmark + fringe + f('M4 65 36 83 66 88 92 68V93H4Z', back) + r(3, 3, 90, 90, 4, 'none', 5, ink)
  );
}
const stackPipe = (x, y) =>
  r(x, y, 11, 59 - y, 1, fjord) + r(x - 2, y, 15, 6, 1, '#ff8743') + r(x, y + 9, 11, 6, 0, snow);
const towerlet = (x, y, lit) =>
  r(x, y, 12, 26, 1, plum) + r(x - 1, y, 14, 6, 1, lit) + r(x + 4, y + 9, 3, 9, 1, lit);
const scenes = [
  // Gradient Gate
  f('M22 60V31L48 13 74 31V60H60V39L48 30 36 39V60Z', fjord) +
    stroke('M20 31 48 12 76 31', snow, 5) +
    stroke('M31 54V36L48 24 65 36V55', '#49ffff', 4) +
    f('M40 50H56L74 80H22Z', snow) +
    stroke('M44 54H52M40 61H56M35 70H61', '#7baecd', 3),
  // Relay Foundry
  stackPipe(34, 21) +
    stackPipe(52, 14) +
    f('M16 64V44L35 36V44L56 36V44L77 36V64Z', fjord) +
    stroke('M15 44 35 36V44L56 36V44L77 36', snow, 3) +
    r(22, 49, 47, 9, 2, '#fc7c46') +
    stroke('M30 49V58M40 49V58M50 49V58M60 49V58', fjord, 3) +
    o(60, 8, 4, snow) +
    o(37, 14, 3, snow),
  // Firewall Delta
  f('M38 43H49L58 56 85 61 91 76 64 70 72 86H46L36 67 9 70 16 61 38 57Z', '#207fc1') +
    stroke('M44 46 51 61 76 66M51 61 59 79M51 61 27 64', frost, 3) +
    f('M14 43 25 35 34 38V53L14 59ZM60 40 79 34V53L60 48Z', fjord) +
    stroke('M15 48 30 44M64 42 77 39', '#ffb342', 4),
  // Prism Citadel
  f('M18 59V28L28 14 38 28V33H58V28L68 14 78 28V59Z', fjord) +
    f('M18 28 28 14 38 28ZM58 28 68 14 78 28Z', snow) +
    p('M48 7 64 33 48 63 32 33Z', '#68ebff', 3, fjord) +
    f('M48 9V33H34Z', snow) +
    f('M48 33H62L48 60Z', '#9264e6') +
    stroke('M23 65H73M32 72H64', snow, 4),
  // Copper Switchyard
  f('M30 41H41L22 77H6ZM54 41H65L84 77H68Z', plum) +
    stroke('M33 40 14 75M58 40 76 75M25 53 70 71', '#ffac68', 4) +
    stroke('M23 24V55M15 29H31M70 20V55M62 25H78', plum, 4) +
    stroke('M16 27Q49 44 77 23', '#ffc06a', 2) +
    o(23, 23, 4, brass) +
    o(70, 18, 4, brass),
  // Null Basin
  f('M12 50Q41 33 82 49L71 72H28Z', plum) +
    group(
      'translate(48 52) scale(1 .57)',
      o(0, 0, 33, '#7f5acd', 4, '#e9acff') + o(0, 0, 25, '#181b45', 3, '#53fafa'),
    ) +
    p('M54 24 68 40 54 56 40 40Z', '#7323c7', 3, plum) +
    f('M54 27 65 40 54 38 43 40Z', '#ebcafe') +
    sparkle(41, 28, 0.8),
  // Spectrum Vault
  r(21, 20, 54, 52, 7, plum, 3, '#ffb765') +
    r(27, 26, 42, 40, 5, '#5b4193', 3, '#fc77e4') +
    r(33, 32, 30, 28, 4, plum, 3, '#5efeff') +
    o(48, 43, 6, '#fff8a6') +
    r(45, 43, 6, 12, 1, '#fff8a6') +
    sparkle(71, 22, 0.85),
  // The Prime Array
  towerlet(20, 23, '#ec75d1') +
    towerlet(64, 23, '#ec75d1') +
    group(
      'translate(48 53) scale(1 .63)',
      o(0, 0, 34, plum, 3, '#ffbb64') + o(0, 0, 23, '#6050be', 3, '#ff9adb'),
    ) +
    towerlet(24, 49, '#9dfaff') +
    towerlet(60, 49, '#9dfaff') +
    stroke('M48 14V54', '#ffd789', 3) +
    o(48, 38, 12, '#ff9e58', 3, plum) +
    sparkle(48, 37, 1.25),
];
scenes.forEach((scene, n) => {
  illustrations['valley' + (12 + n)] = postcard(n, scene);
});

// Tideglass Coast, Cinderworks and Aurora Reach.
const coastLight = '#98fff2',
  emberLight = '#ffcf54',
  polarLight = '#7dffda';
const spire = (x, y) =>
  group(
    'translate(' + x + ' ' + y + ')',
    p('M0 0 11 19 8 48H-8L-11 19Z', fjord, 3) +
      f('M0 0 10 19-10 19Z', snow) +
      r(-3, 23, 6, 16, 1, polarLight),
  );
const horizons = [
  f('M15 70 20 53 48 44 75 52 83 69Z', '#195870') +
    f('M16 60 26 46 53 40 76 51 63 60 32 63Z', '#85dc60') +
    r(42, 28, 7, 25, 2, fjord) +
    o(46, 28, 16, '#0fae95') +
    o(38, 24, 11, '#70ed92') +
    o(58, 32, 9, '#36ce94'),
  f('M44 26 90 14V47Z', '#fff6ac') +
    p('M30 68 38 28H54L61 68Z', snow, 4) +
    f('M34 50 36 41H56L58 50Z', '#fc5e48') +
    r(34, 18, 23, 14, 2, emberLight, 4, ink) +
    f('M29 19 45 7 62 19Z', ink),
  towerlet(19, 32, coastLight) +
    towerlet(65, 32, coastLight) +
    p('M28 63V34L48 17 68 34V63H56V42L48 36 40 42V63Z', fjord, 3) +
    stroke('M26 33 48 15 70 33', snow, 5) +
    stroke('M19 67H75M30 75H50', coastLight, 4),
  p('M15 26 35 37 48 11 62 37 81 26 72 63H24Z', coastLight, 4) +
    f('M48 14V59L64 41Z', '#239fbc') +
    p('M48 29 58 44 48 57 38 44Z', snow, 3, fjord) +
    r(22, 60, 52, 7, 2, emberLight, 3, ink),
  group(
    'rotate(-23 48 50)',
    r(10, 42, 76, 20, 9, plum, 4, ink) +
      [22, 39, 56, 73].map((x) => o(x, 52, 6, emberLight)).join('') +
      r(22, 24, 18, 17, 2, emberLight, 3, ink) +
      r(53, 24, 18, 17, 2, '#ff7142', 3, ink),
  ),
  stackPipe(19, 29) +
    stackPipe(42, 12) +
    stackPipe(65, 24) +
    r(14, 54, 68, 12, 2, plum) +
    stroke('M23 59H72', emberLight, 4) +
    o(29, 18, 6, snow) +
    o(76, 15, 5, snow),
  f('M11 66V33H24V43H72V33H85V66H66Q48 35 30 66Z', plum) +
    stroke('M11 41H85', emberLight, 5) +
    stroke('M23 71H51L46 77H67', snow, 3),
  p('M17 65V21L34 32 48 12 62 32 79 21V65Z', plum, 4) +
    f('M30 64V48Q48 24 66 48V64Z', '#ff6e20') +
    f('M40 64 38 55 48 42 56 55 55 64Z', '#fff882'),
  f('M14 65 23 44H68L78 65Z', fjord) +
    o(46, 44, 23, snow, 3, ink) +
    f('M46 21Q31 36 42 58H54Q44 34 55 22Z', fjord) +
    group('rotate(-32 49 36)', r(37, 27, 41, 14, 2, plum) + r(70, 23, 10, 22, 1, polarLight, 3, ink)) +
    r(18, 53, 56, 9, 2, fjord),
  f('M13 63V31L48 12 83 31V63H70V38H26V63Z', plum) +
    stroke('M12 31 48 12 84 31', snow, 5) +
    p('M48 30 58 47 48 63 38 47Z', polarLight, 3, fjord),
  spire(31, 16) + spire(65, 10) + stroke('M18 66H79', snow, 5),
  o(48, 42, 27, plum, 5, snow) +
    o(48, 42, 17, fjord, 4, polarLight) +
    stroke('M48 9V75M14 42H82', polarLight, 4) +
    sparkle(48, 42, 1.6, '#fff591'),
];
horizons.forEach((landmark, i) => {
  const coast = i < 4,
    polar = i >= 8;
  const sky = coast ? '#4ecbea' : polar ? '#323788' : '#ff8b53';
  const ground = coast ? '#139cbb' : polar ? '#91d9f6' : '#f34b28';
  const light = coast ? coastLight : polar ? polarLight : emberLight;
  const air = polar
    ? f('M4 33 18 13 24 26 42 7 45 21 62 12 68 29 92 8V29L66 41 53 26 39 39 22 33 4 48Z', '#35c5b1') +
      sparkle(15, 17, 0.6) +
      sparkle(79, 14, 0.7)
    : o(i % 2 ? 19 : 75, 22, 12, coast ? '#fff8bd' : emberLight) +
      f('M5 44 25 29 44 45 69 28 92 41V62H5Z', coast ? '#168ba6' : '#a64946');
  illustrations['valley' + (20 + i)] =
    r(3, 3, 90, 90, 5, sky) +
    air +
    f('M4 43 37 57 92 42V92H4Z', fjord) +
    r(4, 56, 88, 36, 2, ground) +
    landmark +
    stroke('M8 68H21M63 75H83M34 81H47', light, 4) +
    f('M4 73 30 89 69 86 92 68V92H4Z', plum) +
    r(3, 3, 90, 90, 4, 'none', 5, ink);
});

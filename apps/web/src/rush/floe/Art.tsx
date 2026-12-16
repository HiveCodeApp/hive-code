import { memo } from 'react';

// One path per ink, shared across stamps. Keep the small sprites on a whole-pixel grid.
function pixels(palette: Record<string, string>, lines: string[]) {
  const inks = new Map<string, string>();
  lines.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const ink = palette[row[x]];
      let end = x + 1;
      while (row[end] === row[x]) end++;
      if (ink) inks.set(ink, (inks.get(ink) ?? '') + `M${x} ${y}h${end - x}v1H${x}Z`);
      x = end;
    }
  });
  return Array.from(inks, ([fill, d]) => <path key={fill} fill={fill} d={d} />);
}

const fur = {
  '#': '#24112c',
  b: '#6c2035',
  r: '#c22b22',
  o: '#ff5919',
  a: '#ff9026',
  h: '#ffd475',
  p: '#ff8290',
  w: '#fff9dc',
  c: '#ffc293',
  t: '#055273',
  g: '#00c4b3',
  i: '#66ffe0',
  W: '#fff',
};
const tail = pixels(fur, [
  '..#####.......',
  '.#wwwww###....',
  '#wwwwwwccw#...',
  '##cwwcwccha#..',
  '.#cwchhaaaa#..',
  '.#bhhaaaaooo#.',
  '..#raaoooooo#.',
  '..#rooooooor#.',
  '...#rooooorrr#',
  '....#brrrrrbb#',
  '.....##bbbb##.',
  '.......####...',
]);
const body = pixels(fur, [
  '....###########..',
  '..##aaaotgggggt#.',
  '.#haaoootiggggt#.',
  '#aoooorrrttttwc#.',
  '#oooorrrrwwwwcc#.',
  '#oorrrrroowcoco#.',
  '#brroobbrowborb#.',
  '.#bbb####bb##bb#.',
  '..###....##..##..',
]);
const head = pixels(fur, [
  '..##............##.',
  '..#b##........##b#.',
  '..#rbh#..##..#abr#.',
  '..#oach##ha##aoao#.',
  '..#oacaahaooaooco#.',
  '..#rcaahaaaooaaor#.',
  '...#aahooooooooa#..',
  '...#ahhoooooooah#..',
  '..#aooo##oooo##oo#.',
  '..#ooo#W##oo#W#oo#.',
  '##rooo####oo###orr#',
  '#cwwcoc##awwa##cww#',
  '.#wwwwwwww##wwwww#.',
  '#cwwwwwwwb##bwwwc#.',
  '.##cwwwwwwbpwwwc#..',
  '...##ccwwwwwwwc#...',
  '.....##########....',
]);

const fire = { r: '#fc3516', o: '#ff7914', y: '#ffcd17', w: '#fffe91' };
const flame = pixels(fire, [
  '.......r....',
  '......ro....',
  '.....roo....',
  '....royo..r.',
  '..r.royo..or',
  '.ro.rooyr.or',
  '.rooroyyroo.',
  'rooyoywyoyo.',
  'royyyywwyyo.',
  'oyyywwwywwor',
  'oywwwwwwwyyr',
  '.oywwwwwyyr.',
  '..oyyyyyor..',
]);
const scarf = pixels(fur, ['....##..', '..##ig##', '##iggt##', '#ggtt#..', '.##.#...']);
export function Fox() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden shapeRendering="crispEdges">
      <g transform="translate(-2 3)">
        <g className="ff-flame">{flame}</g>
      </g>
      <g transform="translate(12 -6) scale(.82)">
        <g className="ff-flame ff-crest">{flame}</g>
      </g>
      <g className="ff-embers">
        <path fill="#ff8626" d="M1 0h2v2H1zM12 2h1v2h-1zM22 -6h2v2h-2z" />
        <path fill="#fffc69" d="M-3 7h2v2h-2zM6 0h1v2H6zM14 -3h1v1h-1z" />
      </g>
      <g className="ff-tail" transform="translate(0 11)">
        {tail}
      </g>
      <g transform="translate(7 17)">{body}</g>
      <g transform="translate(6 15)">{scarf}</g>
      <g className="ff-face">
        <g transform="translate(9 2)">{head}</g>
        <path className="ff-blink" fill="#ff7019" d="M15 10h4v4h-4zm6 0h3v4h-3z" />
        <path className="ff-blink" fill="#24112c" d="M15 12h4v1h-4zm6 0h3v1h-3z" />
      </g>
    </svg>
  );
}

const star = pixels(
  {
    '#': '#8c3319',
    o: '#fa7512',
    a: '#ffba16',
    y: '#ffe632',
    w: '#fffbd0',
  },
  [
    '.......##.......',
    '......#ww#......',
    '......#wy#......',
    '.....#wwyy#.....',
    '.....#wyyy#.....',
    '.####wwyyya####.',
    '#wwwwyyyyyyaaaa#',
    '#wyyyyyyyyaaaao#',
    '.#yyyyyyyaaaao#.',
    '..#yyyyyaaaao#..',
    '...#yyyaaaao#...',
    '...#yyaaaaao#...',
    '..#wyaaaoaaao#..',
    '..#yaao##oaao#..',
    '..#oo#....#oo#..',
    '..###......###..',
  ],
);

const lighthouse = pixels(
  {
    '#': '#16163d',
    b: '#583056',
    r: '#cc1941',
    o: '#ff4944',
    p: '#ff9573',
    w: '#fffce7',
    c: '#99cded',
    t: '#345984',
    y: '#ffce43',
    a: '#fff886',
    x: '#fff',
  },
  [
    '........#........',
    '........#........',
    '.......#p#.......',
    '......#por#......',
    '.....#poorr#.....',
    '....#pooorrr#....',
    '...###########...',
    '....#yaxaxay#....',
    '....#aaxaxay#....',
    '....#yaxaayy#....',
    '..#############..',
    '...#tccccccbt#...',
    '....#wwwwwcc#....',
    '....#www#wwc#....',
    '....#www#wwc#....',
    '....#poooorr#....',
    '...#pooooorrr#...',
    '...#pooooorrr#...',
    '...#pooooorrr#...',
    '...#wwwwwwccc#...',
    '..#wwwwwwwwccc#..',
    '..#wwww###wccc#..',
    '..#poot###borrr#.',
    '..#poot#y#borrr#.',
    '.#pooot###borrr#.',
    '#################',
    '#tttttttttbbbbbb#',
    '#################',
  ],
);

// The launch pad, normal ice and each special piece share a 32 px footprint.
// The skirt below y=32 is visible only along an open edge.
export const Atlas = memo(function Atlas() {
  return (
    <svg className="ff-atlas" aria-hidden>
      <defs>
        <symbol id="ff-ice" viewBox="0 0 32 32" overflow="visible">
          <path fill="#061c53" d="M3 2h26v2h3v30h-2v3H2v-2H0V4h3z" />
          <path fill="#0076c7" d="M1 26h30v8h-2v2H3v-2H1z" />
          <path fill="#1eaffc" d="M3 29h5v6H3zm7 1h2v6h-2zm9-1h8v6h-8zm10 1h2v4h-2z" />
          <path fill="#57eeff" d="M4 30h2v5H4zm9 1h4v3h-4zm8 0h2v4h-2z" />
          <path fill="#0184c6" d="M3 0h26v1h2v2h1v26h-1v2h-2v1H3v-1H1v-2H0V3h1V1h2z" />
          <path fill="#f2ffff" d="M3 1h26v1h1v1h1v25h-2v2H3v-1H1V3h1V2h1z" />
          <path fill="currentColor" d="M4 3h24v1h2v23h-1v2H3V5h1z" />
          <path fill="#fff" opacity=".42" d="M5 5h9v1H8v1H5zm17 18h5v1h-5zm-3 2h3v1h-3z" />
          <path fill="#08289d" opacity=".17" d="M3 26h1v1h6v1h10v-1h6v-2h2V8h2v20h-1v2H3z" />
          <path fill="#55e9ff" d="M5 30h11v1H5zm16 0h7v1h-7z" />
        </symbol>
        <symbol id="ff-hard" viewBox="0 0 32 32" overflow="visible">
          <path fill="#081946" d="M0 0h2v-3h3v-2h22v2h3v3h2v30h-2v3H2v-3H0z" />
          <path fill="#07507d" d="M2 1h28v28h-2v2H4v-2H2z" />
          <path fill="#10a9bc" d="M3 4h26v21H3zM5 25h4v5H5zm7 0h2v3h-2zm9-1h4v6h-4z" />
          <path fill="#53f6ee" d="M2 0h28v23h-2v2H4v-2H2z" />
          <path fill="#087291" d="M4 2h24v19h-2v2H6v-2H4z" />
          <path fill="#0c4e76" d="M5 4h22v15h-2v2H7v-2H5z" />
          <path fill="#0f95ab" d="M5 5h13L5 18zM27 8v11h-2v2H14z" />
          <path fill="#acfffa" d="M2 0h2v-2h2v-1h20v1h2v2h2v4H2zM3 6h1v7H3zm24 13h2v3h-2zM6 25h2v3H6z" />
          <path fill="#f5ffff" d="M4 0h4v-2h8v1h8v1h4v2h-6v3h-2V2h-8v1H8v3H6V3H4z" />
          <path
            fill="none"
            stroke="#f3ffff"
            strokeWidth="1.6"
            strokeLinecap="square"
            d="M16 5v16M13 7l3 3 3-3M13 19l3-3 3 3M9 9l14 8M9 17l14-8M12 7v4H8m12-4v4h4M8 15h4v4m12-4h-4v4"
          />
        </symbol>
        <symbol id="ff-splash" viewBox="0 0 32 32" overflow="visible">
          <path fill="#066cc1" d="M1 13h5v3h5v4h10v-3h3v-5h5v11h-3v3H6v-2H3v-4H1z" />
          <path
            fill="#55ddff"
            d="M-2 10h5v2h3v2h3v5h4v3h6v-3h4v-7h3V8h4V6h3v6h-2v4h-3v5h2v3h-4v2h-6v2h-9v-2H6v-2H1v-3h3v-4H1v-3h-3z"
          />
          <path
            fill="#f4ffff"
            d="M-2 9h6v3h3v3H4v-2H0v-2h-2zM8 16h3v4H8zm15-5h3V8h3V6h5v2h-3v2h-3v3h-3v3h-2zM4 21h4v2H4zm5 3h5v2H9zm9-1h5v2h-5zm6-3h5v2h-5zM4 3h3v3H4zm6 5h2v3h-2zm10-6h3v4h-3zm13 13h3v3h-3z"
          />
        </symbol>
        <symbol id="ff-crack" viewBox="0 0 32 32">
          <path fill="#fff8dc" d="M12 10h9v3h4v7h-4v4H11v-3H7v-8h5z" />
          <path
            fill="#ffba3c"
            d="M12 4h2v4h3v9h-2v-6h-3zm7 12v-5h4V7h3v4h-2v2h-3v5h-8v3h-3v4H5v-2h3v-4h3v-4zM5 9h2v3h5v2H6v-2H5zm13 8h2v4h4v7h-2v-5h-4z"
          />
        </symbol>
        <symbol id="ff-chips" viewBox="0 0 32 32">
          <path fill="#86edff" d="M3 4h6v4H7v2H3zM21 0h4v4h-4zM25 14h5v4h-5zM6 23h6v5H6zm13-2h4v3h-4z" />
          <path
            fill="white"
            d="M3 4h5v2H3zM21 0h3v2h-3zM25 14h4v2h-4zM6 23h4v2H6zm8-13h2v2h-2zm6 10h2v2h-2z"
          />
        </symbol>
        <symbol id="ff-steam" viewBox="0 0 32 32">
          <path fill="#dbfcff" d="M4 11h3V9h5v2h2v5H4zM17 5h3V2h4v3h3v5H17zM15 21h2v-3h5v2h3v5H15z" />
          <path fill="#fff" d="M5 11h3v-1h3v2H8v2H5zM18 6h3V3h3v3h-2v2h-4zM16 21h2v-2h3v3h-5z" />
        </symbol>
        <symbol id="ff-heat" viewBox="0 0 32 32">
          <path fill="#ff6422" d="M7 22h18v1h3v3h-4v1H8v-1H4v-3h3z" />
          <path fill="#ffca21" d="M8 22h16v1h2v2h-4v1H10v-1H6v-2h2z" />
          <path fill="#fff8ae" d="M9 23h14v1h-3v1h-8v-1H9zM4 21h2v1H4zM24 27h2v1h-2z" />
        </symbol>
        <symbol id="ff-star" viewBox="0 0 16 16" overflow="visible">
          {star}
        </symbol>
        <symbol id="ff-tower" viewBox="0 0 17 28" overflow="visible">
          {lighthouse}
        </symbol>
        <symbol id="ff-double" viewBox="0 0 32 32">
          <path fill="#2462bc" d="M8 8h7v16H8zm9 0h7v16h-7z" />
          <path fill="#e3ffff" d="M9 9h5v13H9zm9 0h5v13h-5z" />
          <path fill="#97f5ff" d="M9 20h5v2H9zm9 0h5v2h-5z" />
        </symbol>
        <symbol id="ff-sun" viewBox="0 0 24 24">
          <path
            fill="#a5420f"
            d="M10 0h4v5h-4zm0 19h4v5h-4zM0 10h5v4H0zm19 0h5v4h-5zM3 3h4v4H3zm14 0h4v4h-4zM3 17h4v4H3zm14 0h4v4h-4zM9 5h6v2h2v2h2v6h-2v2h-2v2H9v-2H7v-2H5V9h2V7h2z"
          />
          <path fill="#ff9d20" d="M10 6h4v2h2v2h2v4h-2v2h-2v2h-4v-2H8v-2H6v-4h2V8h2z" />
          <path
            fill="#ffef46"
            d="M11 1h2v3h-2zm0 19h2v3h-2zM1 11h3v2H1zm19 0h3v2h-3zM4 4h2v2H4zm14 0h2v2h-2zM4 18h2v2H4zm14 0h2v2h-2zM10 8h4v2h2v4h-2v2h-4v-2H8v-4h2z"
          />
          <path fill="#fffef0" d="M10 9h3v2h-2v2H9v-2h1z" />
        </symbol>
        <symbol id="ff-portal" viewBox="0 0 24 24">
          <path fill="#4b198e" d="M7 0h10v2h3v2h2v3h2v10h-2v3h-2v2h-3v2H7v-2H4v-2H2v-3H0V7h2V4h2V2h3z" />
          <path fill="#e977ff" d="M8 2h8v2h3v2h2v3h1v7h-2v3h-3v2H7v-2H5v-2H3V7h2V5h3z" />
          <path fill="#1e1352" d="M8 5h8v2h2v2h2v6h-2v2h-2v2H8v-2H6v-2H4V9h2V7h2z" />
          <path
            fill="#b392ff"
            d="M5 10h2V8h3V6h6v3h2v5h-2v2h-6v-2H8v-3h2V9h4v3h-2v1h3V9h-1V8h-3v1H9v2H7v5H5z"
          />
          <path fill="white" d="M5 4h5v2H5zm12 12h3v2h-3zm-2 2h3v2h-3z" />
        </symbol>
        <symbol id="ff-glint" viewBox="0 0 9 9">
          <path fill="currentColor" d="M4 0h1v3h1v1h3v1H6v1H5v3H4V6H3V5H0V4h3V3h1z" />
        </symbol>
      </defs>
    </svg>
  );
});

export function Stamp({
  type,
}: {
  type:
    | 'ice'
    | 'hard'
    | 'splash'
    | 'double'
    | 'star'
    | 'sun'
    | 'portal'
    | 'tower'
    | 'glint'
    | 'crack'
    | 'chips'
    | 'steam'
    | 'heat';
}) {
  return (
    <svg className={'ff-' + type} aria-hidden shapeRendering="crispEdges">
      <use href={'#ff-' + type} width="100%" height="100%" />
    </svg>
  );
}

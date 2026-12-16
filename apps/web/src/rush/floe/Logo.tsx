import { memo } from 'react';

const letters = {
  F: 'M0 0h9v3H3v2h5v2H3v4H0Z',
  L: 'M0 0h3v8h5v3H0Z',
  O: 'M1 0h7v1h1v9H8v1H1v-1H0V1h1ZM3 3v5h3V3Z',
  E: 'M0 0h8v3H3v1h4v3H3v1h5v3H0Z',
  X: 'M0 0h3v2h1v1h1V2h1V0h3v3H8v1H7v1H6v1h1v1h1v1h1v3H6V9H5V8H4v1H3v2H0V8h1V7h1V6h1V5H2V4H1V3H0Z',
};

function word(text: 'FLOE' | 'FOX', offsets: number[]) {
  const name = 'floe-' + text;
  const ink = text === 'FLOE' ? '#005eb3' : '#b12c38';
  return (
    <g fillRule="evenodd" strokeLinejoin="miter">
      <defs>
        <g id={name}>
          {Array.from(text, (letter, i) => (
            <path
              key={i}
              transform={`translate(${offsets[i]})`}
              d={letters[letter as keyof typeof letters]}
            />
          ))}
        </g>
      </defs>
      <use href={'#' + name} y="1.7" stroke="#78c7f4" strokeWidth="3.05" />
      <use href={'#' + name} y="1.5" stroke="#100c39" strokeWidth="2.4" />
      <use href={'#' + name} stroke="#100c39" strokeWidth="2.4" />
      <use href={'#' + name} y="1.45" fill={ink} stroke="#100c39" strokeWidth=".85" />
      <use href={'#' + name} y=".6" fill={ink} />
      <use href={'#' + name} stroke="#100c39" strokeWidth=".95" />
      <use href={'#' + name} fill={'url(#' + name + '-face)'} />
    </g>
  );
}

export const Logo = memo(function Logo() {
  return (
    <svg className="ff-logo" viewBox="0 0 140 102" role="img" aria-label="Floe Fox">
      <defs>
        <linearGradient id="floe-FLOE-face" x2="0" y2="1">
          <stop stopColor="#ffffff" offset=".2" />
          <stop stopColor="#d8ffff" offset=".5" />
          <stop stopColor="#94ebff" offset=".5" />
          <stop stopColor="#4dcaff" offset=".83" />
          <stop stopColor="#32afff" offset=".83" />
          <stop stopColor="#8dedff" offset="1" />
        </linearGradient>
        <linearGradient id="floe-FOX-face" x2="0" y2="1">
          <stop stopColor="#fff098" offset="0" />
          <stop stopColor="#ffdc41" offset=".1" />
          <stop stopColor="#ffb019" offset=".48" />
          <stop stopColor="#ff8a1e" offset=".48" />
          <stop stopColor="#ff5f20" offset=".83" />
          <stop stopColor="#ff4726" offset=".83" />
          <stop stopColor="#ff9a40" offset="1" />
        </linearGradient>
        <path id="ff-sparkle" d="M0-5h1v3h1v1h3v1H2v1H1v3H0V1h-1V0h-3v-1h3v-1h1z" />
      </defs>
      <g transform="translate(8 9) skewY(-3)" shapeRendering="crispEdges">
        <g transform="translate(2 6) scale(3.2 3.05)">{word('FLOE', [0, 10.1, 19.2, 29.3])}</g>
        <g transform="translate(7 45) scale(3.75 3.2)">{word('FOX', [0, 10.3, 20.6])}</g>
        <path
          fill="#fff"
          stroke="#100c39"
          strokeWidth="1.2"
          d="M0 9V5h4V3h10V1h8v2h6v2h4v5h-6v2h-4V9H12v2H8v4H5V9zM94 9V6h4V4h7V2h7v2h7v2h3v5h-4v4h-3v-5h-5v2h-5V9z"
        />
      </g>
      <g fill="#fffde6">
        <use className="ff-shine" href="#ff-sparkle" x="7" y="53" />
        <use className="ff-shine" href="#ff-sparkle" x="122" y="9" />
        <use href="#ff-sparkle" transform="translate(18 95) scale(.6)" />
        <use href="#ff-sparkle" transform="translate(133 45) scale(.7)" />
      </g>
    </svg>
  );
});

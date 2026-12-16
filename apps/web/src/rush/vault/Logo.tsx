// Cut corners and a common baseline keep the lettering legible at arcade size.
const letters = {
  A: 'M0 80 17 0H52L69 80H46L43 64H25L22 80ZM28 46H40L34 16Z',
  K: 'M0 0H22V31L42 0H68L42 38 69 80H42L22 47V80H0Z',
  L: 'M0 0H22V60H57V80H0Z',
  N: 'M0 80V0H22L45 40V0H66V80H44L21 42V80Z',
  S: 'M12 0H54L65 11V25H43V18H22V30L55 34 65 44V69L54 80H11L0 69V54H22V62H43V50L11 46 0 36V12Z',
  T: 'M0 0H64V21H43V80H21V21H0Z',
  U: 'M0 0H22V60H43V0H65V68L53 80H12L0 68Z',
  V: 'M0 0H23L34 56 45 0H68L51 80H17Z',
};
function word(text: string, offsets: number[]) {
  return [...text].map((glyph, i) => (
    <path key={i} d={letters[glyph as keyof typeof letters]} transform={`translate(${offsets[i]} 0)`} />
  ));
}

export function Logo() {
  return (
    <svg className="vt-logo" viewBox="0 0 410 228" role="img" aria-label="Vault Tanks">
      <defs>
        <linearGradient id="vt-silver" x2="0" y2="1">
          <stop stopColor="#ffffff" />
          <stop offset=".5" stopColor="#f2ffff" />
          <stop offset=".52" stopColor="#c4ecff" />
          <stop offset="1" stopColor="#82d9ff" />
        </linearGradient>
        <linearGradient id="vt-gold" x2="0" y2="1">
          <stop stopColor="#fff99b" />
          <stop offset=".5" stopColor="#ffdc43" />
          <stop offset=".52" stopColor="#ffbd14" />
          <stop offset="1" stopColor="#ff8b11" />
        </linearGradient>
        <g id="vt-top" fillRule="evenodd">
          {word('VAULT', [0, 61, 136, 209, 256])}
        </g>
        <g id="vt-bottom" fillRule="evenodd">
          {word('TANKS', [0, 55, 131, 205, 279])}
        </g>
      </defs>
      <g transform="translate(39 23) rotate(-3 165 82) skewX(-6)" strokeLinejoin="round">
        {['top', 'bottom'].map((line, index) => (
          <g
            key={line}
            transform={index ? 'translate(-8 89) scale(1.055 1)' : 'translate(11 0) scale(1.035 1)'}
          >
            <use href={'#vt-' + line} fill="#031727" stroke="#031727" strokeWidth="17" y="10" />
            <use href={'#vt-' + line} fill="#031727" stroke="#031727" strokeWidth="15" />
            <use
              href={'#vt-' + line}
              fill={index ? '#af450e' : '#147ea4'}
              stroke={index ? '#a0430e' : '#147ea4'}
              strokeWidth="4"
              y="8"
            />
            <use
              href={'#vt-' + line}
              fill={index ? '#e77300' : '#4aaed2'}
              stroke="#fff9c5"
              strokeWidth="2.5"
              y="1"
            />
            <use href={'#vt-' + line} fill={index ? 'url(#vt-gold)' : 'url(#vt-silver)'} />
          </g>
        ))}
        <path
          d="M5 -13 8 -2 20 1 8 4 5 16 2 4 -10 1 2 -2Z M345 66 347 75 357 77 347 79 345 89 343 79 333 77 343 75Z"
          fill="#fffde3"
        />
      </g>
    </svg>
  );
}

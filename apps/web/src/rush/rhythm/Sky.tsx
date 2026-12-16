import { memo } from 'react';

// Separate layers let the sky change records without replacing the skyline.
export const Sky = memo(function Sky() {
  return (
    <svg className="rr-sky" viewBox="0 0 1000 550" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <defs>
        <linearGradient id="rr-sky" x2="0" y2="1">
          <stop stopColor="var(--night)" />
          <stop offset=".34" stopColor="var(--dusk)" />
          <stop offset=".7" stopColor="var(--horizon)" />
        </linearGradient>
        <linearGradient id="rr-sun" x2="0" y2="1">
          <stop stopColor="#fffcbb" />
          <stop offset="1" stopColor="var(--horizon)" />
        </linearGradient>
        <linearGradient id="rr-far" x2="0" y2="1">
          <stop stopColor="var(--towers)" />
          <stop offset="1" stopColor="var(--dusk)" />
        </linearGradient>
        <pattern id="rr-lights" width="37" height="48" patternUnits="userSpaceOnUse">
          <path
            fill="#bd85ec"
            d="M2 2h7v4H2zM14 2h7v4h-7zM26 13h7v4h-7zM2 24h7v4H2zM14 35h7v4h-7zM26 35h7v4h-7z"
            opacity=".43"
          />
          <path fill="var(--lights)" d="M14 13h7v4h-7zM26 24h7v4h-7zM2 35h7v4H2z" />
        </pattern>
        <path id="rr-star" d="M0-11Q1-1 8 0Q1 1 0 11Q-1 1-8 0Q-1-1 0-11" />
        <path id="rr-highrise" d="M0 260V0h61v260" />
        <path
          id="rr-cloud"
          d="M0 0q32-5 37-10 10-8 28-6 12-10 22-9 18-18 36-7 10-1 14 5 19 0 24 11 30-1 41 10l60 6Z"
        />
      </defs>
      <rect width="1000" height="550" fill="url(#rr-sky)" />
      <g fill="#fff9c6">
        {Array.from({ length: 74 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 173) % 997}
            cy={(i * 49) % 221}
            r={i % 3 === 0 ? 1.65 : 0.9}
            opacity={((i % 5) + 4) / 10}
          />
        ))}
        {[
          [32, 72],
          [97, 172],
          [415, 92],
          [480, 39],
          [655, 148],
          [777, 36],
          [935, 111],
          [868, 206],
        ].map(([x, y]) => (
          <use key={x} href="#rr-star" x={x} y={y} />
        ))}
      </g>
      <path d="m756 74 118-47-107 48-17 3zM332 185l102-44-73 37z" fill="#fff0cf" opacity=".52" />
      <g fill="#ffdeb7" opacity=".38">
        <use href="#rr-cloud" transform="translate(-34 197) scale(.92 .62)" />
        <use href="#rr-cloud" transform="translate(279 225) scale(1.5 .85)" />
        <use href="#rr-cloud" transform="translate(680 176) scale(1.4 .87)" />
        <path d="M0 208h122l-66 5H0zm371 28h224l-125 4zm469-50h160v6z" />
      </g>
      <g className="rr-sun" transform="translate(229 318)">
        <circle r="158" fill="#ffeea9" opacity=".08" />
        <circle r="138" fill="none" stroke="#ffe291" strokeWidth="2" opacity=".45" />
        <circle r="126" fill="url(#rr-sun)" />
        <path
          d="M-123-23h246m-249 15h252m-252 19h252m-247 22h242m-232 24h222"
          stroke="var(--horizon)"
          strokeWidth="5"
        />
      </g>
      <g fill="url(#rr-far)">
        {Array.from({ length: 46 }, (_, i) => {
          const height = 36 + ((i * 87) % 130);
          return <rect key={i} x={22 * i} y={409 - height} width={18 + ((i * 11) % 20)} height={height} />;
        })}
      </g>
      <path
        fill="#60477f"
        d="M0 420V292h40v-20h38v52h34v-41h30v46h118v-31h43v-51h23v68h30v-22h21v50h74v-76h21v-35h30v60h48v63h56v-66h63v30h48v-52h20v-19h36v30h34v28h66v-36h47v16h21v-83h44v95h25v142Z"
      />
      <path
        stroke="#523a77"
        strokeWidth="4"
        d="M314 249v-39m4 31v-14m-267 56v-46m701 15v-69m-10 68v-24m234 28v-64"
      />
      <path stroke="#ffe484" strokeWidth="5" strokeLinecap="round" d="M314 207v1m438-27v1m224 8v1" />
      {[
        [0, 248],
        [72, 330],
        [139, 358],
        [300, 348],
        [381, 282],
        [446, 319],
        [594, 343],
        [669, 318],
        [750, 287],
        [818, 334],
        [911, 285],
        [973, 234],
      ].map(([x, y]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <use href="#rr-highrise" fill="#35245c" />
          <path d="M5 0v-7h28v7M54 0v260h18V7L61 0" fill="#493373" />
          <use href="#rr-highrise" fill="url(#rr-lights)" />
          <path d="M0 0h61" stroke="var(--lights)" strokeWidth="3" />
        </g>
      ))}
      <g stroke="#261a4c" fill="none">
        <path
          strokeWidth="6"
          d="M0 415h1000M0 441h1000M19 417v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72m60-72v72"
        />
        <path strokeWidth="4" d="M-20 39Q76 88 184-8M773-16q145 139 264 56M838-10q97 129 201 43" />
        <path strokeWidth="3" d="M-20 32Q76 66 147-8M748-13q139 139 303 117" />
      </g>
      <path fill="#27194b" stroke="#704989" strokeWidth="4" d="M-4 471h1008v90H-4z" />
      <path fill="#15142e" d="M0 487h1000v63H0z" />
      <path
        stroke="#493269"
        strokeWidth="3"
        d="M0 512h1000M71 487v25m135 0v38m204-63v25m91 0v38m172-63v25m146 0v38m128-63v25"
      />
    </svg>
  );
});

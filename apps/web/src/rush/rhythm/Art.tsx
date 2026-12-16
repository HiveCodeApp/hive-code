import { memo } from 'react';
import type { Song } from './songs.ts';

export const Logo = memo(function Logo() {
  return (
    <svg className="rr-logo" viewBox="0 0 452 201" role="img" aria-label="Rooftop Rhythm">
      <defs>
        <linearGradient id="rr-type" x2="0" y2="1">
          <stop stopColor="#fff8a5" />
          <stop offset=".55" stopColor="#ffdb37" />
          <stop offset="1" stopColor="#ff932c" />
        </linearGradient>
        <g id="rr-title" transform="skewX(-10)" fontWeight="950" letterSpacing="-5" textAnchor="middle">
          <text x="242" y="91" textLength="317" lengthAdjust="spacingAndGlyphs" fontSize="77">
            ROOFTOP
          </text>
          <text
            x="240"
            y="167"
            textLength="363"
            lengthAdjust="spacingAndGlyphs"
            fontSize="101"
            fill="url(#rr-type)"
          >
            RHYTHM
          </text>
        </g>
      </defs>
      <g strokeLinejoin="round" stroke="#1c123c">
        <path
          fill="#ffcf41"
          strokeWidth="6"
          d="m63 43-31-19 6 22-32 2 52 27-3-15 19 4zm336 16 31-19-6 22 24 2-46 21 3-13-19 4Z"
        />
        <path
          fill="#54fbd3"
          strokeWidth="6"
          d="m390 18 5 13 15 4-13 7-3 14-7-13-13-3 12-8ZM55 96l4-14 5 13 13 4-13 5-4 14-6-13-13-4Z"
        />
        <use href="#rr-title" y="12" strokeWidth="19" />
        <use href="#rr-title" y="6" stroke="#fa544a" strokeWidth="11" />
        <use href="#rr-title" strokeWidth="11" />
      </g>
      <use href="#rr-title" fill="#fffae9" />
    </svg>
  );
});

export function Sleeve({ song }: { song: Song }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className="rr-cover">
      {song.id === 'peach' ? (
        <>
          <path fill="#ff8067" d="M0 0h64v64H0z" />
          <circle cx="32" cy="32" r="27" fill="#ffd76b" />
          <path fill="#fff6bf" d="m4 50 56-38-7 16-44 29ZM2 41 40 3l-4 11Z" />
          <g transform="rotate(15 32 32)" stroke="#632559" strokeWidth="3" strokeLinejoin="round">
            <rect x="19" y="13" width="26" height="40" rx="5" fill="#ff5351" />
            <path d="M19 17h26M19 49h26" stroke="#fff7bf" strokeWidth="2" />
            <path d="M31 29c-11-6-10 13 0 13 9-1 13-17 0-13Z" fill="#ffce71" strokeWidth="2" />
            <path d="M31 29q2-9 9-8-1 6-9 8Z" fill="#55d8b5" strokeWidth="2" />
          </g>
        </>
      ) : song.id === 'night' ? (
        <>
          <path fill="#50489c" d="M0 0h64v64H0z" />
          <circle cx="44" cy="17" r="13" fill="#84fae1" />
          <path fill="#292757" d="M0 49V15h10v9h10v-7h9v22h23V23h9V12h3v52H0Z" />
          <path d="M9 61h48L40 40H27Z" fill="#6e63c8" />
          <rect x="15" y="16" width="34" height="36" rx="6" fill="#41d6dc" stroke="#1a1648" strokeWidth="3" />
          <rect x="19" y="24" width="26" height="14" rx="2" fill="#343266" />
          <path d="M25 20h14m-19 24h5m14 0h5" stroke="#fff8aa" strokeWidth="4" />
          <path stroke="#b5ffff" strokeWidth="2" d="m25 26-4 9m9-9-4 9" />
        </>
      ) : (
        <>
          <path fill="#dc68bc" d="M0 0h64v64H0z" />
          <path fill="#8738a2" d="M64 0H0v64l44-31Z" />
          <path fill="#fe806a" d="M0 51 33 13l17 23L0 64Z" />
          <path fill="#ffb462" d="M0 63 29 28l8 5Z" />
          <path
            d="m41 6 4 13 13 5-11 7-1 14-11-9-13 4 5-14-7-11 14 1Z"
            fill="#ffec93"
            stroke="#592270"
            strokeWidth="3"
          />
          <path d="m11 4 2 6 6 2-6 2-2 6-2-6-6-2 6-2zm42 36 3 7 7 2-7 3-3 8-3-8-7-3 7-2Z" fill="#fffcd8" />
        </>
      )}
    </svg>
  );
}

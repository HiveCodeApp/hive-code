import { memo } from 'react';

const ink = '#181331';
const butter = '#ffe992';
const cream = '#fff1cb';
const gold = '#ffb827';
const coral = '#ff644f';
const mint = '#50f4d0';

function Record({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 259) scale(1 .36)`}>
      <circle r="77" fill="#a69ce9" strokeWidth="9" />
      <circle r="66" fill="#272047" strokeWidth="6" />
      <g fill="none" stroke="#56467e" strokeWidth="2.5">
        <circle r="34" />
        <circle r="45" />
        <circle r="56" />
      </g>
      <g className="rr-vinyl" stroke="none">
        <path fill="#9b82bd" opacity=".48" d="M0 0l-56-27q6-14 20-24zM0 0l56 27q-6 14-20 24z" />
        <path fill="#dfbffe" d="M0 0l-34-52 7-4zM0 0l34 52-7 4z" />
      </g>
      <circle r="24" fill={coral} strokeWidth="5" />
      <circle r="7" fill={butter} stroke="none" />
    </g>
  );
}

// A small, articulated booth. Only the head, vinyl and paws move to the pulse.
export const Dj = memo(function Dj() {
  return (
    <svg className="rr-dj" viewBox="0 0 440 330" aria-hidden>
      <g stroke={ink} strokeWidth="7" strokeLinejoin="round" strokeLinecap="round">
        <g className="rr-notes" fill={butter} strokeWidth="4.5">
          <path
            d="M57 97V52l47-14v45c-1 10-25 16-26 3-1-9 12-14 18-12V54l-31 9v30c0 13-24 18-26 6-1-8 9-14 18-13Z"
            transform="rotate(-16 72 71)"
          />
          <path d="m344 56 36-22-9 24 27-3-45 37 9-24-26 5Z" fill={mint} />
          <path d="M48 152q4 16 17 17-16 5-17 19-4-15-18-19 16-4 18-17Z" fill={cream} />
        </g>
        {/* Tail, hood and sleeves */}
        <path d="M319 224c54-2 44-38 78-40 24-1 24 25 4 26-15 0-16 45-64 47Z" fill="#39325b" />
        <path d="M398 185c23-2 22 25 2 25q-6-10-2-25" fill={cream} stroke="none" />
        <path d="M116 208q-13-38 38-49l102-1q62 2 52 49l14 42H97Z" fill="#d33555" />
        <path fill={coral} d="M166 185c-49-8-79 9-83 36l-7 24 218 3c-13-34 56-10 58-85l-36-16q-13 48-68 39" />
        <path d="M88 222q8-25 35-25m139-5 31 7q30-7 39-21" stroke="#ffad67" fill="none" />
        <path d="M137 244q2-22-14-34M281 244l-5-29m11-2q-1 11 7 14" fill="none" />
        <path d="M171 201q31 26 66 0" fill="none" strokeWidth="5" />
        <path d="m182 210-4 21m51-20 3 18" stroke={cream} strokeWidth="5" />
        <g className="rr-head">
          {/* Headphone band, ears and fur */}
          <path d="M102 124C83-11 292-28 303 114" fill="none" strokeWidth="27" />
          <path d="M102 124C83-11 292-28 303 114" fill="none" stroke={gold} strokeWidth="13" />
          <path
            d="M124 89q-7-65 5-70 9-3 53 35 23-5 48 0l46-34q13-7 10 70 20 19 16 55-3 53-101 55-86 0-94-51-6-33 17-60Z"
            fill="#332e55"
          />
          <path
            fill="#615184"
            stroke="none"
            d="M124 81q-6-53 7-58l40 33q-30 1-47 25m116-24 35-30q8-7 7 46-14-16-42-16M175 62q19-7 52-1l-13 15-7-11-9 14-6-15-11 10Z"
          />
          <path d="m136 38 23 22-25 12Zm137 0-23 21 25 12Z" fill="#ff927c" strokeWidth="4" />
          <path
            d="M118 150q30 19 50-6 15-19 35-17 22-1 34 14 19 22 56 7-6 48-90 48-68-1-85-46Z"
            fill={cream}
            stroke="none"
          />
          <path d="M116 165l-24 4m28 9-18 11m182-24 26 5m-30 8 19 12" fill="none" strokeWidth="5" />
          <path d="M144 124q11-20 28-5m62-2q14-17 28 3" fill="none" stroke={butter} strokeWidth="8" />
          <path d="M196 142h15l-7 6Z" fill={ink} strokeWidth="4" />
          <path d="M181 153q12 14 23-4 14 18 24 2" fill="none" strokeWidth="5" />
          <path d="M140 141h17m91-4h16" fill="none" stroke="#ff7b8b" strokeWidth="8" />
          <path d="M164 85q2 10 12 12-11 4-12 12-3-9-12-12 10-2 12-12" fill={cream} stroke="none" />
          {/* Cushions and outer shells */}
          <path
            d="M114 91q-23-1-26 24l5 37q4 17 26 8 10-2 8-19l-6-40q-1-9-7-10Zm176-5q27 1 26 21l-4 38q-3 18-23 11-12-3-9-21l3-37q1-11 7-12Z"
            fill="#8378b7"
          />
          <path
            d="M96 97q-22 0-22 25l3 21q3 18 26 13l-6-59Zm212-4q25-1 23 22l-2 21q-3 18-25 13Z"
            fill={gold}
          />
          <path stroke={cream} strokeWidth="5" d="M84 123v10m236-18-1 10" />
        </g>
        {/* Raised paw */}
        <g className="rr-paw">
          <path
            fill={cream}
            d="M316 159q-22-11-12-26 3-6 12-3-8-17 5-20 9-16 20-4 14-2 14 14 12 4 6 20l-17 32Z"
          />
          <path d="M321 110q8 3 7 12m13-16q5 5 2 14" fill="none" strokeWidth="4" />
          <path d="M337 133q14 3 9 15l-20-7q0-11 11-8" fill="#f48680" stroke="none" />
          <path d="m311 153 40 17-6 15-43-18Z" fill="#a63952" strokeWidth="6" />
        </g>
        {/* Mixer */}
        <path d="M24 285h392v31l-12 9H36l-12-9Z" fill="#362959" />
        <path d="M57 232h324l35 53-8 9H31l-7-9Z" fill="#7870ab" />
        <path d="M59 238h319l8 11-328-6Z" fill="#b5a0d7" stroke="none" />
        <Record x={116} />
        <Record x={324} />
        <path d="M183 294l13-61h47l12 61Z" fill="#29203e" strokeWidth="5" />
        <path d="M208 243l-5 39m26-39 5 39" stroke="#7a6ba5" strokeWidth="4" />
        <path d="M201 254h12m10 19h14" stroke={mint} />
        <path d="M47 309h43m15 0h12m15 0h12" stroke={coral} strokeWidth="6" />
        <path d="M291 309h7m11 0h7m11 0h50" stroke={mint} strokeWidth="6" />
        <path d="M335 275l28-18-2-9" stroke={butter} strokeWidth="4" fill="none" />
        <g className="rr-scratch">
          <path d="M78 231q-10 8-9 24c2 14 21 10 43 8 23-2 30-13 16-25-4-13-30-16-50-7Z" fill={cream} />
          <path d="M113 250q6 3 6 10m-22-8q6 4 5 10" fill="none" strokeWidth="4" />
        </g>
      </g>
    </svg>
  );
});

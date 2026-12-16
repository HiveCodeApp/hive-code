import { memo } from 'react';
import { beat, type Song } from './songs';

const bubbles = Array.from({ length: 18 }, (_, i) => ({
  x: (37 + i * 179) % 990,
  y: (i * 67) % 530,
  r: 6 + ((i * 17) % 25),
}));

// Three miniature music videos drawn from the playhead. Seeking, pausing and
// economical frame rates all show the same shot for the same part of a song.
export const Film = memo(function Film({ id }: { id: Song['id'] }) {
  return (
    <svg className="rr-filmstrip" viewBox="0 0 1000 550" preserveAspectRatio="xMidYMax slice" aria-hidden>
      {id === 'peach' && (
        <>
          <g className="rr-drift">
            {[0, 550].map((dy) => (
              <g key={dy} transform={`translate(0 ${dy})`}>
                {bubbles.map(({ x, y, r }) => (
                  <g key={x} transform={`translate(${x} ${y})`}>
                    <circle r={r} fill="#ffbd9655" stroke="#ffeec2" strokeWidth="2" />
                    <circle cx={-r * 0.35} cy={-r * 0.48} r={r * 0.18} fill="#fff9c9" />
                  </g>
                ))}
              </g>
            ))}
          </g>
          <g className="rr-float" stroke="#592349" strokeWidth="6" strokeLinejoin="round">
            <path d="M-80-27C-123-91-43-133 0-101 54-146 127-73 80-17L13 75H-16Z" fill="#ff7966" />
            <path d="M0-101Q-22-142 54-143 55-110 0-101" fill="#68eed0" />
            <path
              d="M0-101Q-45-62-10 31M35-60Q52-94 69-61"
              fill="none"
              stroke="#ffbd94"
              strokeWidth="10"
              strokeLinecap="round"
            />
            <path d="M-28 63h56l-8 35h-40Z" fill="#ffd35e" />
            <path d="M-32 45h64l-8 21h-48Z" fill="#56356b" />
            <path
              d="M-45-17q10-22 21 0m47 0q10-22 21 0m-54 10q10 10 20 0"
              fill="none"
              strokeLinecap="round"
            />
          </g>
        </>
      )}
      {id === 'night' && (
        <>
          <path d="M0 451h1000v47H0Z" fill="#311a54" />
          <path
            className="rr-road"
            d="M0 480h1000"
            stroke="#ffc763"
            strokeDasharray="54 47"
            strokeWidth="5"
          />
          <g className="rr-drive" stroke="#151430" strokeWidth="5" strokeLinejoin="round">
            <path d="M-106-18v-55q0-23 26-23H82q21 0 21 20v59q0 8-11 8H-93q-13 0-13-9Z" fill="#54d9cd" />
            <path d="M-102-32h204v15h-204Z" stroke="none" fill="#ffc453" />
            <path d="M-96-76h42v32h-42Zm53 0H89v32H-43Z" fill="#3b3266" />
            <path d="M-19-76v32m27-32v32m27-32v32m27-32v32" />
            <path d="M-108-21h15m185-1h12" stroke="#fffccb" strokeWidth="7" />
            <path d="M-90-88h36" stroke="#fff59e" strokeWidth="5" />
            {[-69, 65].map((x) => (
              <g key={x} transform={`translate(${x} -8)`}>
                <circle r="16" fill="#443765" />
                <circle r="7" fill="#a7b7ff" />
              </g>
            ))}
            <path d="m-107-22-126-23v42Z" stroke="none" fill="#ffffbc57" />
          </g>
        </>
      )}
      {id === 'star' && (
        <>
          <g className="rr-comets">
            {[0, 1000].map((dx) =>
              [0, -550].map((dy) => (
                <g key={dx + dy} transform={`translate(${dx} ${dy})`}>
                  {bubbles.slice(0, 10).map(({ x, y, r }) => (
                    <path
                      key={x}
                      transform={`translate(${x} ${y}) scale(${r / 17})`}
                      fill="#fff8bd"
                      d="M0 0l73-42-65 45-10 1Z"
                    />
                  ))}
                </g>
              )),
            )}
          </g>
          <g className="rr-float" stroke="#3b1757" strokeWidth="6" strokeLinejoin="round">
            <circle r="72" fill="#d2aaff" />
            <path
              d="M-61-28q68 20 124 14m-121 24q69 21 122 12"
              stroke="#a271ea"
              strokeWidth="17"
              fill="none"
            />
            <ellipse rx="126" ry="20" transform="rotate(-21)" fill="none" stroke="#ffd276" strokeWidth="13" />
            <g className="rr-orbit">
              <path fill="#fff198" d="m0-132 9 20 21 3-17 14 6 21L0-85l-19 11 6-21-17-14 21-3Z" />
            </g>
          </g>
        </>
      )}
    </svg>
  );
});

export function directFilm(stage: HTMLElement, song: Song, seconds: number) {
  const position = seconds / beat(song);
  const progress = Math.max(0, position) / (16 * song.sections.length);
  const phrase = song.sections[Math.floor(position / 16)];
  const cycle = (((position % 16) + 16) % 16) / 16;
  // Speed up the bubbles and comets in choruses, reverse in the breakdown.
  // All three paths meet at the same place on the cut between phrases.
  const drift = phrase === 'C' ? 1 - cycle : phrase === 'A' ? cycle : (2 * cycle) % 1;
  const pulse = 0.5 + 0.5 * Math.cos(position * 2 * Math.PI);
  const style = stage.style;
  style.setProperty('--rr-lift', 5 * pulse + 'px');
  style.setProperty('--rr-swing', Math.sin(position * Math.PI) * 4 + 'deg');
  style.setProperty('--rr-spin', seconds * 132 + 'deg');
  style.setProperty('--rr-sunset', (song.id === 'peach' ? 105 : -130) * progress + 'px');
  if (song.id === 'night') {
    // Pull in, cruise alongside the turntable, then drive out of frame.
    const x =
      cycle < 0.25
        ? 856 + 316 * (1 - 4 * cycle) ** 2
        : cycle < 0.63
          ? 856
          : 856 - 1030 * ((cycle - 0.63) / 0.37) ** 2;
    style.setProperty('--rr-drive', x + 'px');
    style.setProperty('--rr-road', position * 101 + 'px');
  } else {
    style.setProperty('--rr-float', 15 * Math.sin((position * Math.PI) / 4) + 'px');
    style.setProperty('--rr-drift', -drift * 550 + 'px');
    if (song.id === 'star') style.setProperty('--rr-orbit', position * 13 + 'deg');
  }
}

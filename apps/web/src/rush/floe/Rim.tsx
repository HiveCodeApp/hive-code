import { memo } from 'react';

// A carved stone edge, measured in the same 32-unit grid as the ice. Rotate
// the rails in pairs so the bordering stones always line up with the puzzle.
const stone = (
  <>
    <path fill="#325898" d="M0 0h32v12H0z" />
    <path fill="#638fcf" d="M1 1h30v7H1z" />
    <path fill="#8cbefa" d="M2 1h28v3H2zM3 6h8v1H3z" />
    <path fill="#162954" d="M0 0h1v12H0zm30 9h2v3h-2z" />
    <path fill="#4672b2" d="M21 3h7v2h-3v1h-4zM2 8h17v1H2z" />
    <path fill="#a3dfff" d="M1 0h12v3H7v1H4v1H1z" />
  </>
);

const corner = (
  <>
    <path fill="#0a1b48" d="M2 0h11v13H0V2h2z" />
    <path fill="#77b0ed" d="M3 1h8v1h1v9H2V2h1z" />
    <path fill="#264980" d="M3 4h8v7H3z" />
    <path fill="#1ddafa" d="M6 3h2v2h2v3H8v2H6V8H4V5h2z" />
    <path fill="#eaffff" d="M6 4h2v2H6z" />
  </>
);

export const Rim = memo(function Rim({ cols, rows }: { cols: number; rows: number }) {
  const width = 32 * cols + 24,
    height = 32 * rows + 24;
  function rail(count: number, top = false) {
    return Array.from({ length: count }, (_, i) => (
      <g key={i} transform={`translate(${12 + i * 32} 0)`}>
        {stone}
        {top && (
          <path
            fill="#defaff"
            d={
              i % 2
                ? 'M0 0h8v-2h12v1h7v1h5v2H18v2h-4V2H8v1H0z'
                : 'M0 0h3v-1h7v-1h7v2h15v3H21v2h-4V3H7v2H4V2H0z'
            }
          />
        )}
      </g>
    ));
  }
  return (
    <svg className="ff-rim" viewBox={`0 0 ${width} ${height}`} aria-hidden shapeRendering="crispEdges">
      <rect x="1" y="1" width={width - 2} height={height - 2} fill="#081c47" />
      {rail(cols, true)}
      <g transform={`translate(${width} ${height}) rotate(180)`}>{rail(cols)}</g>
      <g transform={`translate(${width} 0) rotate(90)`}>{rail(rows)}</g>
      <g transform={`translate(0 ${height}) rotate(-90)`}>{rail(rows)}</g>
      {corner}
      <g transform={`translate(${width} 0) scale(-1 1)`}>{corner}</g>
      <g transform={`translate(0 ${height}) scale(1 -1)`}>{corner}</g>
      <g transform={`translate(${width} ${height}) scale(-1)`}>{corner}</g>
    </svg>
  );
});

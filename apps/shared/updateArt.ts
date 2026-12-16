// Each route leaves one outside face of the hive and lands on another (340 x 160 viewBox).
const flights = [
  {
    path: 'M152,113 C106,115 72,156 39,127 C4,96 67,67 76,94 C85,121 23,97 43,55 C61,18 103,74 133,74',
    seconds: 4.6,
    offset: 1.9,
    taper: 0.04,
  },
  {
    path: 'M142,61.25 C112,10 152,18 175,30 S227,13 198,61.25',
    seconds: 2.8,
    offset: 1.2,
    taper: 0.1,
  },
  {
    path: 'M207,79 C240,79 262,22 298,43 C334,64 280,112 262,83 C246,57 319,69 306,114 C292,157 226,111 188,111',
    seconds: 4.6,
    offset: 0.8,
    taper: 0.04,
  },
];
const cells = [
  { x: 151, y: 77, fill: '#FFC43D', top: '#FFDE7F' },
  { x: 189, y: 77, fill: '#F5A91C', top: '#FFC74A' },
  { x: 170, y: 110, fill: '#FFCE54', top: '#FFDE7F' },
];
const wing = 'M 1,-4 C -12,-2 -13,-17 -6,-13 Q -2,-12 1,-4 M 1,-4 C -3,-15 9,-17 6,-9 Q 5,-6 1,-4';

const bees = flights
  .map(({ path, seconds, offset, taper }) => {
    // Scale over the ~17 units nearest each face. Spend the final 10% inside the hive.
    const timing = `begin="-${offset}s" dur="${seconds}s" repeatCount="indefinite"`;
    return `
  <g class="bee">
    <path d="${path}" stroke="#D9992C" stroke-width="1.5" stroke-dasharray="3 6" opacity=".36" fill="none"/>
    <g>
      <animateMotion path="${path}" ${timing} rotate="auto" calcMode="linear"
        keyPoints="0;1;1" keyTimes="0;.9;1"/>
      <animateTransform attributeName="transform" type="scale" ${timing}
        values="0;1;1;0;0" keyTimes="0;${taper};${0.9 - taper};.9;1"/>
      <path d="M -8,-2 L -12,0 -8,2Z" fill="#492F17"/>
      <ellipse rx="9" ry="6" fill="#FFBD32" stroke="#492F17"/>
      <path d="M -4,-5 Q -6,0 -4,5 M 1,-5 Q -1,0 1,5" stroke="#492F17" stroke-width="2.6" fill="none"/>
      <circle cx="6" cy="-1" r="1.25" fill="#332311"/>
      <path d="${wing}" fill="#EEFAFF" stroke="#94B3C2" stroke-width=".8">
        <animateTransform attributeName="transform" type="scale" values="1 1;1 .3;1 1" dur=".15s" repeatCount="indefinite"/>
      </path>
    </g>
  </g>`;
  })
  .join('');
const logo = cells
  .map(
    ({ x, y, fill, top }) => `
  <g transform="translate(${x} ${y})">
    <path d="M0,-21 L18,-10.5 18,10.5 0,21 -18,10.5 -18,-10.5Z" fill="${fill}"/>
    <path d="M0,0 L18,-10.5 18,10.5 0,21Z" fill="#ce7114"/>
    <path d="M0,0 L-18,-10.5 0,-21 18,-10.5Z" fill="${top}"/>
  </g>`,
  )
  .join('');

// Static SVG shared by the workspace and the standalone update window.
export const loadingArt = bees + logo;

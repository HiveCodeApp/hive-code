import { B, SIZE, canPlace, category } from './engine.js';

export const layouts = [
  { name: 'Crossfire Court', desc: 'A central square with two gates and overlapping fire across the Core.' },
  {
    name: 'Split Terraces',
    desc: 'Offset wall pockets guard the stores and leave a lane through the center.',
  },
];

function ring(left, top, right, bottom, gates = []) {
  const points = [];
  for (let x = left; x < right; x++) points.push([x, top]);
  for (let z = top; z < bottom; z++) points.push([right, z]);
  for (let x = right; x > left; x--) points.push([x, bottom]);
  for (let z = bottom; z > top; z--) points.push([left, z]);
  return points.filter(([x, z]) => !gates.some(([a, b]) => x === a && z === b));
}

const profiles = [
  {
    anchors: [
      ['core', 14, 14],
      ['turret', 10, 14],
      ['turret', 18, 16],
      ['vault', 11, 17],
      ['battery', 18, 11],
      ['mine', 6, 17],
      ['solar', 23, 12],
      ['factory', 14, 6],
      ['lab', 14, 23],
    ],
    walls: [
      ...ring(9, 9, 21, 21, [
        [15, 9],
        [16, 9],
        [15, 21],
        [16, 21],
      ]),
      [7, 12],
      [7, 13],
      [23, 18],
      [23, 19],
    ],
    defense: [
      [12, 11],
      [17, 18],
      [6, 13],
      [24, 16],
      [12, 23],
      [18, 6],
    ],
    farm: [
      [5, 20],
      [24, 9],
      [5, 22],
      [24, 6],
    ],
    trap: [
      [15, 10],
      [16, 20],
      [8, 13],
      [22, 16],
      [15, 8],
      [16, 22],
    ],
    decor: [
      [13, 12],
      [17, 17],
      [12, 16],
      [17, 12],
    ],
  },
  {
    anchors: [
      ['core', 14, 14],
      ['turret', 13, 18],
      ['turret', 21, 15],
      ['vault', 9, 15],
      ['battery', 22, 18],
      ['mine', 7, 21],
      ['solar', 22, 8],
      ['factory', 14, 8],
      ['lab', 14, 20],
    ],
    walls: [
      ...ring(6, 10, 12, 17, [
        [12, 13],
        [12, 14],
      ]),
      ...ring(19, 13, 25, 20, [
        [19, 16],
        [19, 17],
      ]),
    ],
    defense: [
      [13, 11],
      [16, 18],
      [9, 19],
      [20, 10],
      [18, 22],
      [13, 24],
    ],
    farm: [
      [5, 23],
      [25, 8],
      [5, 26],
      [25, 5],
    ],
    trap: [
      [13, 13],
      [18, 16],
      [13, 14],
      [18, 17],
      [17, 12],
      [14, 18],
    ],
    decor: [
      [13, 16],
      [17, 14],
      [12, 20],
      [19, 11],
    ],
  },
];

const lots = [],
  loose = [],
  border = [];
for (let z = 0; z < SIZE; z++) {
  for (let x = 0; x < SIZE; x++) {
    if (x < 2 || z < 2 || x >= SIZE - 2 || z >= SIZE - 2) border.push([x, z]);
    else if ((x - 3) % 3 === 0 && (z - 3) % 3 === 0) lots.push([x, z]);
    else loose.push([x, z]);
  }
}
const radius = ([x, z]) => Math.abs(x - (SIZE - 1) / 2) + Math.abs(z - (SIZE - 1) / 2);
const expansion = [
  ...lots.sort((a, b) => radius(a) - radius(b)),
  ...loose.sort((a, b) => radius(a) - radius(b)),
];
const extraWallLots = [
  ...ring(5, 5, 26, 26, [
    [15, 5],
    [16, 5],
    [15, 26],
    [16, 26],
    [5, 15],
    [5, 16],
    [26, 15],
    [26, 16],
  ]),
  ...ring(2, 2, 29, 29, [
    [15, 2],
    [16, 2],
    [15, 29],
    [16, 29],
    [2, 15],
    [2, 16],
    [29, 15],
    [29, 16],
  ]),
  ...expansion,
  ...border,
];

export function applyLayout(g, index) {
  const profile = Number.isInteger(index) && profiles[index];
  if (!profile) return 'Choose a village layout.';
  if (g.buildings.some((b) => !Object.hasOwn(B, b.type)))
    return 'This layout cannot place an unknown building.';

  const draft = { buildings: [] };
  const positions = new Map();
  const place = (building, candidates) => {
    const position = candidates.find(([x, z]) => canPlace(draft, building.type, x, z));
    if (!position) return false;
    const [x, z] = position;
    positions.set(building, position);
    draft.buildings.push({ type: building.type, x, z });
    return true;
  };

  for (const [type, x, z] of profile.anchors) {
    const building = g.buildings.find((b) => b.type === type && !positions.has(b));
    if (building) place(building, [[x, z]]);
  }
  const walls = g.buildings.filter((b) => b.type === 'wall');
  for (const wall of walls.slice(0, profile.walls.length)) place(wall, profile.walls);

  const remaining = g.buildings
    .filter((b) => b.type !== 'wall' && !positions.has(b))
    .sort((a, b) => B[b.type].size - B[a.type].size);
  for (const building of remaining) {
    const preferred = profile[category(building.type)] ?? [];
    if (!place(building, [...preferred, ...expansion, ...border]))
      return 'This layout needs more room for your buildings.';
  }
  for (const wall of walls.filter((b) => !positions.has(b))) {
    if (!place(wall, extraWallLots)) return 'This layout needs more room for your walls.';
  }

  for (const [building, [x, z]] of positions) {
    building.x = x;
    building.z = z;
  }
  return null;
}

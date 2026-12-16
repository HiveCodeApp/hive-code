import { B, H, U, canPlace, createGame, info, levels, limit, maxLevel, resource, stats } from './engine.js';
import { skillInfo, upgradeSkill } from './heroes.js';

const maxAdditions = [
  ['orchard', 5, 18],
  ['wind', 17, 6],
  ['reactor', 8, 7],
  ['archive', 19, 21],
  ['capacitor', 22, 12],
  ['silo', 10, 22],
  ['pond', 13, 12],
  ['prism', 12, 8],
  ['frost', 17, 18],
  ['coil', 15, 18],
  ['pulse', 18, 10],
  ['relay', 10, 15],
  ['spark', 8, 14],
  ['snare', 8, 15],
  ['cachetrap', 19, 8],
  ['echo', 20, 18],
  ['grove', 8, 17],
  ['grove', 10, 10],
  ['grove', 19, 14],
  ['grove', 20, 12],
  ['grove', 17, 22],
  ['flag', 9, 10],
  ['flag', 15, 21],
  ['flag', 22, 18],
  ['beacon', 13, 11],
  ['beacon', 14, 11],
  ['statue', 17, 14],
  ['beacon', 17, 13],
  ['beacon', 17, 15],
  ['path', 12, 15],
  ['path', 13, 15],
  ['path', 13, 16],
  ['path', 13, 17],
  ['path', 13, 18],
  ['path', 16, 12],
  ['path', 16, 13],
  ['path', 15, 12],
  ['path', 15, 13],
  ['grove', 12, 20],
  ['grove', 22, 17],
  ['grove', 8, 11],
  ['grove', 11, 8],
];

const terraces = [
  ['core', 15, 13],
  ['factory', 11, 13],
  ['lab', 19, 13],
  ['turret', 11, 9],
  ['turret', 19, 9],
  ['frost', 13, 18],
  ['coil', 18, 18],
  ['pulse', 15, 8],
  ['prism', 16, 19],
  ['relay', 15, 16],
  ['solar', 7, 9],
  ['wind', 7, 12],
  ['solar', 7, 15],
  ['mine', 23, 9],
  ['orchard', 23, 12],
  ['mine', 23, 15],
  ['vault', 9, 19],
  ['battery', 21, 19],
  ['archive', 10, 17],
  ['silo', 20, 17],
  ['reactor', 15, 23],
  ['pond', 9, 8],
  ['pond', 21, 8],
  ['grove', 8, 7],
  ['grove', 23, 7],
  ['grove', 10, 21],
  ['grove', 21, 21],
  ['statue', 15, 11],
  ['statue', 17, 11],
  ['flag', 13, 12],
  ['flag', 18, 12],
  ['beacon', 7, 18],
  ['beacon', 24, 18],
  ['spark', 12, 11],
  ['snare', 19, 11],
  ['cachetrap', 12, 18],
  ['echo', 19, 17],
  ...Array.from({ length: 5 }, (_, i) => ['path', 13 + i, 10]),
  ...Array.from({ length: 5 }, (_, i) => ['path', 13 + i, 22]),
  ...Array.from({ length: 8 }, (_, i) => ['wall', 9, 10 + i]),
  ...Array.from({ length: 8 }, (_, i) => ['wall', 22, 10 + i]),
  ...Array.from({ length: 6 }, (_, i) => [
    [10 + i, 6],
    [16 + i, 6],
    [9 + i, 24],
    [17 + i, 24],
  ])
    .flat()
    .map(([x, z]) => ['wall', x, z]),
];

const supply = (g) => {
  const { tokensCap, energyCap } = stats(g);
  g.tokens = tokensCap;
  g.energy = energyCap;
};

function setLevel(g, b, level) {
  const { hp, capacity } = info(g, b.type, level);
  Object.assign(b, { level, hp, maxHp: hp, stored: resource(b.type) ? capacity : 0 });
}

function add(g, type, x, z) {
  if (!canPlace(g, type, x, z))
    throw new Error('Invalid sandbox placement for ' + type + ' at ' + x + ',' + z);
  if (
    type !== 'core' &&
    (B[type].unlock > stats(g).level || g.buildings.filter((b) => b.type === type).length >= limit(g, type))
  ) {
    throw new Error('Sandbox structure exceeds unlock or limit for ' + type);
  }
  const b = { id: g.nextId++, type, x, z };
  setLevel(g, b, type === 'core' ? 4 : maxLevel(g, b));
  g.buildings.push(b);
}

export function scenario(key) {
  const g = createGame();
  if (key === 'start') return g;
  if (key !== 'max' && key !== 'mid') return null;
  const max = key === 'max';
  g.stars = Object.fromEntries(levels.slice(0, max ? levels.length : 9).map((_, i) => [i, 3]));
  if (max) {
    const core = g.buildings.find((b) => b.type === 'core');
    setLevel(g, core, maxLevel(g, core));
    for (const b of g.buildings) setLevel(g, b, maxLevel(g, b));
    for (const [type, x, z] of maxAdditions) add(g, type, x, z);
  } else {
    g.buildings = [];
    g.nextId = 1;
    for (const [type, x, z] of terraces) add(g, type, x, z);
  }

  for (const key of [...Object.keys(U), ...Object.keys(H)]) {
    while (!skillInfo(g, key).error) {
      supply(g);
      if (upgradeSkill(g, key)) break;
    }
  }
  g.captain = max ? 'nova' : 'sage';
  const specialists = max
    ? { tank: 4, ranger: 4, breaker: 2, patch: 3, arc: 2, volt: 2, glitch: 2, mortar: 2 }
    : { tank: 3, ranger: 3, breaker: 2, patch: 2, arc: 1, volt: 2, glitch: 1, mortar: 1 };
  Object.assign(g.army, specialists, { runner: 0 });
  const { space, spaceCap } = stats(g);
  g.army.runner = spaceCap - space;
  g.template = { ...g.army };
  supply(g);
  return g;
}

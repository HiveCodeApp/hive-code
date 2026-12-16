import { B, SIZE, U, canPlace, category, startBattle } from './engine.js';

const isPassable = (b) => ['trap', 'decor'].includes(category(b.type));
export const isScoredStructure = (b) => b.type !== 'wall' && !isPassable(b);

// Offsets are measured across the approach from the Core, in board tiles.
const wave = (side, time, units, offset = 0, spacing = 0.32) => ({ side, time, units, offset, spacing });

export const trials = [
  {
    name: 'Edge Probe',
    desc: 'A small Runner squad tests the west wall.',
    tip: 'Keep a Beam Tower close enough to cover the outside of the wall.',
    hp: 0.78,
    damage: 0.75,
    waves: [wave('west', 0.8, ['runner', 'runner', 'runner', 'runner'])],
  },
  {
    name: 'Breach Party',
    desc: 'A Breaker leads a northern rush while a second squad rounds the west side.',
    tip: 'Aim two towers at the most exposed corners. Walls buy time while they fire.',
    hp: 0.93,
    damage: 0.92,
    waves: [
      wave('north', 0.8, ['breaker', 'runner', 'runner', 'runner']),
      wave('west', 4, ['ranger', 'runner', 'runner'], 2),
    ],
  },
  {
    name: 'Crossfire Check',
    desc: 'Tanks lead Ranger squads in from the north and south in quick succession.',
    tip: 'Overlap Beam Towers where the Tanks will stop, and leave a second line behind them.',
    hp: 1.02,
    damage: 1,
    waves: [
      wave('north', 0.8, ['tank', 'ranger', 'ranger', 'runner'], 2),
      wave('south', 2.8, ['tank', 'ranger', 'runner', 'breaker'], -2),
    ],
  },
  {
    name: 'Swarm Current',
    desc: 'Tight packs rush the east and south before a second group hits a northern corner.',
    tip: 'Put a Pulse Cannon where the walls funnel multiple Runners into the same firing lane.',
    hp: 1.08,
    damage: 1.05,
    waves: [
      wave('east', 0.8, ['runner', 'runner', 'runner', 'runner', 'runner', 'runner', 'runner'], 2, 0.12),
      wave('south', 2.6, ['tank', 'runner', 'runner', 'runner', 'runner', 'runner'], -2, 0.13),
      wave('north', 6.2, ['breaker', 'runner', 'runner', 'runner'], -3, 0.14),
    ],
  },
  {
    name: 'Split Signal',
    desc: 'A western Tank draws fire while Breakers hit two distant flanks.',
    tip: 'Space out the defenses. A strong front still needs a tower behind each flank.',
    hp: 1.23,
    damage: 1.12,
    waves: [
      wave('west', 0.8, ['tank', 'ranger', 'ranger', 'runner', 'tank'], 1),
      wave('south', 2.8, ['breaker', 'breaker', 'runner', 'ranger', 'runner'], 3, 0.2),
      wave('east', 5.5, ['breaker', 'ranger', 'runner', 'runner', 'ranger'], -3, 0.2),
    ],
  },
  {
    name: 'Fourfront Siege',
    desc: 'Armored squads converge from opposite sides, then Breakers and Rangers follow up on both flanks.',
    tip: 'Build overlapping interior coverage around the Core so a breached wall leaves a second defense.',
    hp: 1.39,
    damage: 1.23,
    waves: [
      wave('north', 0.8, ['tank', 'ranger', 'ranger', 'breaker', 'runner'], -3, 0.18),
      wave('south', 1.6, ['tank', 'ranger', 'runner', 'breaker', 'runner'], 3, 0.2),
      wave('west', 4.3, ['breaker', 'tank', 'runner', 'runner', 'ranger', 'ranger'], 2, 0.2),
      wave('east', 5.6, ['breaker', 'breaker', 'runner', 'ranger', 'ranger', 'runner'], -2, 0.18),
    ],
  },
  {
    name: 'Repair Loop',
    desc: 'Patches keep alternating Tank squads on their feet as a third group breaches from the south.',
    tip: 'Pair a Pulse Cannon with overlapping Beam Towers to damage the escort and finish the Tank.',
    hp: 1.44,
    damage: 1.25,
    waves: [
      wave('west', 0.8, ['tank', 'patch', 'runner', 'ranger', 'patch', 'runner'], -2, 0.22),
      wave('east', 1.6, ['tank', 'patch', 'runner', 'ranger', 'tank', 'patch'], 2, 0.2),
      wave('south', 5.8, ['breaker', 'tank', 'patch', 'ranger', 'runner', 'runner', 'breaker'], 2, 0.18),
    ],
  },
  {
    name: 'Live Wire',
    desc: 'Arc teams attack three corners and exploit tightly packed structures.',
    tip: 'Leave open ground between important buildings so Arc damage has fewer targets to jump through.',
    hp: 1.58,
    damage: 1.43,
    waves: [
      wave('north', 0.8, ['tank', 'arc', 'arc', 'runner', 'breaker', 'patch'], 2, 0.22),
      wave('west', 2.4, ['tank', 'arc', 'runner', 'runner', 'arc', 'patch'], 3, 0.22),
      wave('east', 4.2, ['tank', 'breaker', 'arc', 'arc', 'ranger', 'runner', 'breaker', 'runner'], -3, 0.2),
    ],
  },
  {
    name: 'Grand Convergence',
    desc: 'Heavy four-sided waves bring Tanks, Patches, Arcs and Breakers to the final siege.',
    tip: 'Protect your Core with a second layer of fire. Give splash towers more than one direction to cover.',
    hp: 1.62,
    damage: 1.43,
    waves: [
      wave('north', 0.8, ['tank', 'patch', 'arc', 'arc', 'breaker', 'runner'], -2, 0.2),
      wave('south', 2.3, ['tank', 'patch', 'ranger', 'arc', 'runner', 'breaker', 'runner'], 2, 0.18),
      wave('east', 4, ['tank', 'breaker', 'patch', 'arc', 'ranger', 'runner', 'breaker'], -1, 0.2),
      wave('west', 6.2, ['tank', 'tank', 'patch', 'arc', 'arc', 'runner', 'runner', 'breaker'], 3, 0.18),
    ],
  },
];

const approaches = {
  west: { cell: (lane, depth) => [depth, lane], axis: 'z', direction: [-1, 0] },
  east: { cell: (lane, depth) => [SIZE - 1 - depth, lane], axis: 'z', direction: [1, 0] },
  north: { cell: (lane, depth) => [lane, depth], axis: 'x', direction: [0, -1] },
  south: { cell: (lane, depth) => [lane, SIZE - 1 - depth], axis: 'x', direction: [0, 1] },
};

function exterior(g) {
  const solid = { buildings: g.buildings.filter((b) => b.hp > 0 && !isPassable(b)) };
  const clear = Array.from({ length: SIZE * SIZE }, (_, i) =>
    canPlace(solid, 'wall', i % SIZE, Math.floor(i / SIZE)),
  );
  const lanes = {};
  for (const [side, { cell }] of Object.entries(approaches)) {
    const cells = [];
    for (let lane = 0; lane < SIZE; lane++) {
      for (let depth = 0; depth < SIZE; depth++) {
        const [x, z] = cell(lane, depth);
        if (!clear[z * SIZE + x]) break;
        cells.push({ x, z });
      }
    }
    lanes[side] = cells;
  }
  return lanes;
}

function entry(lanes, core, { side, offset }) {
  const {
    axis,
    direction: [dx, dz],
  } = approaches[side];
  const center = (B.core.size - 1) / 2;
  const x = core.x + center + 9 * dx + (axis === 'x' ? offset : 0);
  const z = core.z + center + 9 * dz + (axis === 'z' ? offset : 0);
  const preferred = lanes[side];
  const fallback = preferred.length ? preferred : Object.values(lanes).flat();
  let best = null,
    distance = Infinity;
  for (const cell of fallback) {
    const score = (cell.x - x) ** 2 + (cell.z - z) ** 2;
    if (score < distance) {
      best = cell;
      distance = score;
    }
  }
  return best;
}

export function startTrial(g, index) {
  if (!Number.isInteger(index) || !trials[index]) return null;
  const trial = trials[index];
  const core = g.buildings.find((b) => b.type === 'core' && b.hp > 0);
  if (!core) return null;
  const lanes = exterior(g);
  const schedule = [];
  for (const group of trial.waves) {
    const cell = entry(lanes, core, group);
    if (!cell) return null;
    group.units.forEach((type, i) => schedule.push({ type, ...cell, time: group.time + i * group.spacing }));
  }
  const r = startBattle(g, -1);
  r.trialIndex = index;
  r.wave = schedule.sort((a, b) => a.time - b.time);
  for (const [type, bot] of Object.entries(U)) {
    const spec = { ...bot, hp: Math.round(bot.hp * trial.hp), damage: Math.round(bot.damage * trial.damage) };
    if (bot.heal) spec.heal = Math.round(bot.heal * trial.damage);
    r.unitStats[type] = spec;
  }
  return r;
}

export function trialResult(r) {
  const isTrial = r?.index === -1 && Number.isInteger(r.trialIndex) && trials[r.trialIndex];
  const core = isTrial && r.buildings.find((b) => b.type === 'core');
  if (r?.done && core?.hp === 0) return { won: false, medals: 0, detail: 'The Model Core fell.' };
  const complete =
    core && r.done && r.serial > 0 && !r.wave.length && (r.time <= 0.000001 || !r.units.length);
  if (!complete) return { won: false, medals: 0, detail: 'Trial ended before the last attack resolved.' };
  const structures = r.buildings.filter((b) => isScoredStructure(b) && b.maxHp > 0);
  const coreIntegrity = core.hp / core.maxHp;
  const villageIntegrity = structures.reduce((sum, b) => sum + b.hp / b.maxHp, 0) / structures.length;
  const medals =
    1 +
    Number(coreIntegrity >= 0.6 && villageIntegrity >= 0.7) +
    Number(coreIntegrity >= 0.85 && villageIntegrity >= 0.9);
  return {
    won: true,
    medals,
    detail: `Core ${Math.floor(coreIntegrity * 100)}% · village ${Math.floor(villageIntegrity * 100)}% integrity`,
  };
}

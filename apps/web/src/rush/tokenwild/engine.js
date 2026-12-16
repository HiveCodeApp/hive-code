import { getHero, getTroopLevel } from './heroes.js';
import { newRaids, retrofitRaids } from './raids.js';

/** Tokenwild simulation. Public state is JSON data. Time is in seconds in a
 * battle and milliseconds since epoch for the persistent economy. */
export const SIZE = 32;
const legacySize = 18;
const mapOffset = (SIZE - legacySize) / 2;
const mapVersion = 2;
const starGates = [0, 0, 3, 6, 10, 15, 25, 40];

// Cost, durability, footprint, unlock tier and construction limits by tier.
function structure(name, desc, color, size, hp, tokens, energy, limits, unlock = 1, group = 'base') {
  return { name, desc, color, size, hp, tokens, energy, limits, unlock, group };
}
export const B = {
  core: structure(
    'Model Core',
    'The brain of your network. Earn stars to unlock higher tiers.',
    '#42c8ff',
    3,
    600,
    1450,
    440,
    [1],
  ),
  solar: structure(
    'Solar Bloom',
    'Grows energy for new bots and upgrades. Tap to harvest.',
    '#ffd54c',
    2,
    235,
    230,
    0,
    [2, 2, 3, 3, 4, 5, 6],
    1,
    'farm',
  ),
  mine: structure(
    'Token Mill',
    'Mints tokens for building and research. Tap to harvest.',
    '#ffae38',
    2,
    250,
    180,
    75,
    [2, 2, 3, 3, 4, 5, 6],
    1,
    'farm',
  ),
  battery: structure(
    'Power Cell',
    'Stores energy for your squad and network.',
    '#53dcff',
    2,
    310,
    260,
    0,
    [1, 2, 2, 3, 3, 4, 5],
    1,
    'storage',
  ),
  vault: structure(
    'Token Vault',
    'Raises the number of tokens you can keep.',
    '#ffc036',
    2,
    340,
    0,
    160,
    [1, 2, 2, 3, 3, 4, 5],
    1,
    'storage',
  ),
  factory: structure(
    'Bot Foundry',
    'Assemble a bigger squad for each raid.',
    '#ff8349',
    2,
    380,
    500,
    115,
    [1],
  ),
  lab: structure(
    'Neural Lab',
    'Improve every bot and earn extra power charges.',
    '#b699ff',
    2,
    335,
    480,
    180,
    [1],
  ),
  turret: structure(
    'Beam Tower',
    'Locks on to one bot at a time. Strong against armor.',
    '#ff6664',
    2,
    285,
    310,
    40,
    [3, 3, 4, 5, 6, 7, 8],
    1,
    'defense',
  ),
  pulse: structure(
    'Pulse Cannon',
    'Hits groups of bots in a single blast.',
    '#f88fca',
    2,
    300,
    560,
    125,
    [0, 1, 2, 2, 3, 4, 5],
    2,
    'defense',
  ),
  wall: structure(
    'Firewall',
    'Blocks ground bots until they break through or find a gap.',
    '#81b0b7',
    1,
    230,
    18,
    0,
    [96, 112, 136, 160, 192, 216, 240],
    1,
    'defense',
  ),
  coil: structure(
    'Chain Coil',
    'Lightning jumps to two more bots for 75% and 50% damage.',
    '#b493fb',
    2,
    310,
    430,
    95,
    [1, 2, 2, 3, 3, 4, 5],
    1,
    'defense',
  ),
  frost: structure(
    'Frost Tower',
    'Slows nearby bots’ movement and attacks by 45% for 1.6s.',
    '#88dcfb',
    2,
    285,
    610,
    155,
    [0, 1, 2, 2, 3, 3, 4],
    2,
    'defense',
  ),
  prism: structure(
    'Prism Beam',
    'Repeated hits on one bot ramp to 2.5× damage. Freeze resets the charge.',
    '#fc84c8',
    2,
    330,
    870,
    210,
    [0, 0, 1, 2, 2, 3, 4],
    3,
    'defense',
  ),
  relay: structure(
    'Repair Relay',
    'Repairs the most wounded nearby building. Firewalls, traps and decor are excluded.',
    '#80edbc',
    2,
    290,
    1050,
    290,
    [0, 0, 0, 1, 2, 2, 3],
    4,
    'defense',
  ),
  spark: structure(
    'Spark Trap',
    'Bursts once when a bot comes close, damaging the group.',
    '#ffb359',
    1,
    100,
    90,
    35,
    [2, 3, 4, 5, 6, 7, 8],
    1,
    'trap',
  ),
  snare: structure(
    'Snare Trap',
    'Slows bots’ movement and attacks by 45% for 3.5s.',
    '#a2db74',
    1,
    100,
    65,
    35,
    [2, 3, 4, 5, 6, 7, 8],
    1,
    'trap',
  ),
  cachetrap: structure(
    'Cache Trap',
    'Stuns bots caught in its burst for 1.4s.',
    '#f8d877',
    1,
    100,
    115,
    55,
    [0, 2, 3, 4, 5, 6, 7],
    2,
    'trap',
  ),
  echo: structure(
    'Echo Trap',
    'Halves nearby bots’ attack damage for 4.5s.',
    '#bb9cfc',
    1,
    100,
    155,
    70,
    [0, 0, 0, 2, 3, 4, 5],
    4,
    'trap',
  ),
  orchard: structure(
    'Token Orchard',
    'Grows tokens slowly and keeps a large harvest ready for longer breaks.',
    '#a4d876',
    2,
    220,
    380,
    90,
    [1, 2, 2, 3, 3, 4, 5],
    1,
    'farm',
  ),
  wind: structure(
    'Wind Turbine',
    'Banks energy over a long break. Builds up more slowly than a Solar Bloom.',
    '#9ddcef',
    2,
    230,
    350,
    45,
    [1, 2, 2, 3, 3, 4, 5],
    1,
    'farm',
  ),
  reactor: structure(
    'Thermal Reactor',
    'Fast energy production with a buffer tuned for short breaks.',
    '#fb9360',
    2,
    310,
    1160,
    460,
    [0, 0, 1, 2, 2, 3, 4],
    3,
    'farm',
  ),
  silo: structure(
    'Token Silo',
    'Adds token storage. Costs less Energy than a Token Vault.',
    '#eec875',
    2,
    285,
    310,
    90,
    [1, 2, 2, 3, 3, 4, 5],
    1,
    'storage',
  ),
  capacitor: structure(
    'Capacitor Bank',
    'Stores more energy than a Power Cell of the same level.',
    '#70dceb',
    2,
    330,
    640,
    90,
    [0, 1, 2, 2, 3, 4, 5],
    2,
    'storage',
  ),
  archive: structure(
    'Data Archive',
    'Holds tokens and energy together in the same footprint.',
    '#98affc',
    2,
    320,
    740,
    250,
    [0, 0, 1, 2, 2, 3, 4],
    3,
    'storage',
  ),
  beacon: structure(
    'Signal Beacon',
    'Marks a corner of the outpost with a soft glow.',
    '#ffd076',
    1,
    70,
    55,
    0,
    [8, 10, 12],
    1,
    'decor',
  ),
  grove: structure(
    'Pixel Grove',
    'A little pocket of greenery for the outpost.',
    '#a3da76',
    1,
    70,
    45,
    0,
    [12, 16, 20],
    1,
    'decor',
  ),
  statue: structure(
    'Founder Statue',
    'A monument for the first team through the valley.',
    '#b6a3d6',
    1,
    80,
    120,
    20,
    [4, 6, 8],
    1,
    'decor',
  ),
  flag: structure(
    'Rally Flag',
    'A bright banner for gates and gathering places.',
    '#f48795',
    1,
    65,
    45,
    0,
    [12, 16, 20],
    1,
    'decor',
  ),
  path: structure(
    'Garden Path',
    'Trim a walkway or build a plaza one tile at a time.',
    '#d7bb88',
    1,
    60,
    15,
    0,
    [36, 64, 96],
    1,
    'decor',
  ),
  pond: structure(
    'Cooling Pond',
    'A quiet water feature for an open corner of the village.',
    '#65cadd',
    2,
    80,
    120,
    15,
    [4, 6, 8],
    1,
    'decor',
  ),
};

const farms = {
  mine: { currency: 'tokens', rate: 110, growth: 0.55, fill: 5, bufferGrowth: 1, increment: 5 },
  solar: { currency: 'energy', rate: 75, growth: 0.55, fill: 5, bufferGrowth: 1, increment: 5 },
  orchard: { currency: 'tokens', rate: 38, growth: 0.42, fill: 40, bufferGrowth: 3, increment: 1 },
  wind: { currency: 'energy', rate: 38, growth: 0.42, fill: 35, bufferGrowth: 3, increment: 1 },
  reactor: { currency: 'energy', rate: 135, growth: 0.42, fill: 8, bufferGrowth: 1, increment: 1 },
};
const stores = {
  vault: { tokens: 2000, energy: 0 },
  battery: { tokens: 0, energy: 1200 },
  silo: { tokens: 1350, energy: 0 },
  capacitor: { tokens: 0, energy: 1900 },
  archive: { tokens: 1300, energy: 900 },
};
const weapons = {
  turret: { range: 5.4, damage: 37, interval: 0.6 },
  pulse: { range: 5.1, damage: 36, interval: 1.7 },
  coil: { range: 5.2, damage: 32, interval: 1.1 },
  frost: { range: 5, damage: 19, interval: 1.25 },
  prism: { range: 5.5, damage: 17, interval: 0.5 },
  relay: { range: 5, damage: 32, interval: 1.3 },
};
const triggers = {
  spark: { range: 1.35, damage: 90 },
  snare: { range: 1.6, damage: 15 },
  cachetrap: { range: 1.4, damage: 8 },
  echo: { range: 1.5, damage: 15 },
};
const originalEssentials = new Set(['core', 'solar', 'mine', 'battery', 'vault', 'factory', 'lab', 'turret']);

export const category = (type) => B[type]?.group ?? null;
export const resource = (type) => farms[type]?.currency ?? null;
export const defense = (b) => category(b?.type) === 'defense' && b.type !== 'wall';
export const trap = (b) => category(b?.type) === 'trap';
export const decor = (b) => category(b?.type) === 'decor';
export const U = {
  runner: {
    name: 'Runner',
    desc: 'Fast melee bot. Free to assemble.',
    space: 1,
    color: '#36d493',
    hp: 88,
    damage: 18,
    interval: 0.54,
    speed: 2.25,
    range: 0.86,
    cost: 0,
    unlock: 1,
  },
  tank: {
    name: 'Tank',
    desc: 'Draws fire and hunts defenses first.',
    space: 3,
    color: '#4aa4ff',
    hp: 440,
    damage: 40,
    interval: 1.05,
    speed: 1.4,
    range: 0.86,
    cost: 28,
    unlock: 1,
  },
  ranger: {
    name: 'Ranger',
    desc: 'Shoots over walls from a safe distance.',
    space: 2,
    color: '#bc8ffe',
    hp: 104,
    damage: 49,
    interval: 0.83,
    speed: 1.75,
    range: 3.65,
    cost: 19,
    unlock: 1,
  },
  breaker: {
    name: 'Breaker',
    desc: 'Smashes walls and damages nearby structures.',
    space: 2,
    color: '#ff963d',
    hp: 163,
    damage: 43,
    interval: 0.87,
    speed: 1.95,
    range: 0.86,
    cost: 17,
    unlock: 1,
  },
  patch: {
    name: 'Patch',
    desc: 'Repairs wounded allies nearby. Fires when nobody needs help.',
    space: 2,
    color: '#63f7ac',
    hp: 118,
    damage: 16,
    heal: 34,
    healRange: 3.6,
    interval: 1.1,
    speed: 2.22,
    range: 2.75,
    cost: 22,
    unlock: 2,
  },
  arc: {
    name: 'Arc',
    desc: 'Lightning jumps to two more buildings for 65% and 40% damage.',
    space: 3,
    color: '#b896ff',
    hp: 140,
    damage: 57,
    interval: 1,
    speed: 1.9,
    range: 3,
    cost: 36,
    unlock: 3,
  },
  volt: {
    name: 'Volt',
    desc: 'Fast melee bot. Every third hit shocks nearby structures.',
    space: 2,
    color: '#ffe45b',
    hp: 146,
    damage: 31,
    interval: 0.48,
    speed: 2.7,
    range: 0.86,
    cost: 21,
    unlock: 2,
  },
  glitch: {
    name: 'Glitch',
    desc: 'Ranged bot that hunts defenses and briefly disables them with each hit.',
    space: 3,
    color: '#f67dca',
    hp: 126,
    damage: 37,
    interval: 1.15,
    speed: 1.82,
    range: 3.45,
    cost: 33,
    unlock: 3,
  },
  mortar: {
    name: 'Mortar',
    desc: 'Long-range shells hit clustered structures. Keep it behind tougher bots.',
    space: 4,
    color: '#ffa660',
    hp: 96,
    damage: 76,
    interval: 1.65,
    speed: 1.37,
    range: 4.65,
    cost: 46,
    unlock: 4,
  },
};
export const H = {
  atlas: {
    name: 'Atlas',
    desc: 'Leads the charge and targets defenses first.',
    color: '#4bdcff',
    hp: 530,
    damage: 44,
    interval: 1,
    speed: 1.95,
    range: 0.86,
    ultimate: 'Bastion',
    ultimateDesc: 'Bots inside the shield take 65% less damage for 6s.',
    radius: 3.6,
    duration: 6,
  },
  iris: {
    name: 'Iris',
    desc: 'Fires over walls from behind the front line.',
    color: '#ff88dc',
    hp: 185,
    damage: 52,
    interval: 0.85,
    speed: 2.1,
    range: 4,
    ultimate: 'Starfall',
    ultimateDesc: 'Strikes buildings in the circle. Deals double damage to walls.',
    radius: 3.3,
    duration: 0.8,
    ultimateDamage: 200,
  },
  nova: {
    name: 'Nova',
    desc: 'Fast frontline captain with a targeted shock blast.',
    color: '#ffc665',
    hp: 325,
    damage: 46,
    interval: 0.68,
    speed: 2.32,
    range: 0.86,
    ultimate: 'Supernova',
    ultimateDesc: 'Damages buildings and disables defenses in the circle for 3s.',
    radius: 3.1,
    duration: 3,
    ultimateDamage: 135,
  },
  sage: {
    name: 'Sage',
    desc: 'Ranged support captain who can repair and accelerate the squad.',
    color: '#75efd5',
    hp: 235,
    damage: 41,
    interval: 0.87,
    speed: 2.02,
    range: 3.45,
    ultimate: 'Reboot',
    ultimateDesc: 'Repairs bots in the circle and makes them move and attack 80% faster for 5s.',
    radius: 3.6,
    duration: 5,
    ultimateHeal: 92,
  },
};
export function heroInfo(key, level = 1) {
  if (!Object.hasOwn(H, key) || !Number.isInteger(level) || level < 1 || level > 5) return null;
  const hero = H[key],
    scale = 1 + 0.2 * (level - 1);
  return {
    ...hero,
    key,
    level,
    hp: Math.round(hero.hp * scale),
    damage: Math.round(hero.damage * scale),
    ultimateDamage: Math.round((hero.ultimateDamage ?? 0) * scale),
    ...(hero.ultimateHeal ? { ultimateHeal: Math.round(hero.ultimateHeal * scale) } : {}),
  };
}
export const P = {
  boost: {
    name: 'Overclock',
    desc: 'Bots in range move and attack 80% faster for 7s.',
    color: '#67ffc4',
    radius: 3,
    duration: 7,
  },
  freeze: {
    name: 'Deep Freeze',
    desc: 'Disable defenses in range for 5s.',
    color: '#75deff',
    radius: 3.3,
    duration: 5,
  },
  mend: {
    name: 'Mend',
    desc: 'Instantly repairs wounded bots in the circle.',
    color: '#75f4a0',
    radius: 3.3,
    duration: 0.65,
  },
  surge: {
    name: 'Surge',
    desc: 'Instantly damages structures in the circle.',
    color: '#ffb268',
    radius: 2.5,
    duration: 0.65,
  },
};
const starter = {
  runner: 4,
  tank: 2,
  ranger: 2,
  breaker: 1,
  patch: 0,
  arc: 0,
  volt: 0,
  glitch: 0,
  mortar: 0,
};
const sumSpace = (army) => Object.keys(U).reduce((n, k) => n + (army[k] ?? 0) * U[k].space, 0);
const tier = (g, type) => g.buildings.find((b) => b.type === type)?.level || 0;
const stars = (g) => Object.values(g.stars).reduce((a, b) => a + b, 0);
const count = (g, type) => g.buildings.filter((b) => b.type === type).length;
const generator = (b) => resource(b.type) !== null;
const round5 = (n) => 5 * Math.round(n / 5);

export function info(g, type, level = 1) {
  const base = B[type],
    n = level - 1;
  const scale = type === 'core' ? 1.61 ** (n - 1) : 1.46 ** n;
  const cost = { tokens: Math.round(base.tokens * scale), energy: Math.round(base.energy * scale) };
  const hp = round5(base.hp * (1 + 0.38 * n + 0.042 * n * n));
  const requiredStars = type === 'core' ? starGates[level] : 0;
  let range = 0,
    rate = 0,
    capacity = 0,
    detail = '',
    damage = 0,
    interval = 0;
  let tokensCapacity = 0,
    energyCapacity = 0;
  switch (type) {
    case 'core':
      capacity = 1200 + 600 * n;
      detail = 'Tier ' + level + ' network · ' + capacity + ' base tokens';
      break;
    case 'mine':
    case 'solar':
    case 'orchard':
    case 'wind':
    case 'reactor': {
      const farm = farms[type];
      rate = farm.increment * Math.round((farm.rate * (1 + farm.growth * n)) / farm.increment);
      capacity = rate * (farm.fill + farm.bufferGrowth * n);
      detail = rate + '/min · ' + capacity + ' buffer';
      break;
    }
    case 'battery':
    case 'vault':
    case 'silo':
    case 'capacitor':
    case 'archive':
      tokensCapacity = stores[type].tokens * level;
      energyCapacity = stores[type].energy * level;
      capacity = tokensCapacity + energyCapacity;
      detail = [
        tokensCapacity ? '+' + tokensCapacity + ' token storage' : '',
        energyCapacity ? '+' + energyCapacity + ' energy storage' : '',
      ]
        .filter(Boolean)
        .join(' · ');
      break;
    case 'factory':
      capacity = 16 + n * 6;
      detail = capacity + ' squad space';
      break;
    case 'lab':
      detail = '+' + n * 20 + '% bot HP & damage · ' + (2 + Math.floor(level / 2)) + ' charges';
      break;
    case 'turret':
    case 'pulse':
    case 'coil':
    case 'frost':
    case 'prism':
    case 'relay': {
      const weapon = weapons[type];
      range = Math.round((weapon.range + n * 0.2) * 10) / 10;
      damage = Math.round(weapon.damage * (1 + n * 0.24));
      interval = weapon.interval;
      detail = damage + (type === 'relay' ? ' repair' : ' damage') + ' · ' + range + ' range';
      break;
    }
    case 'spark':
    case 'snare':
    case 'cachetrap':
    case 'echo':
      range = triggers[type].range;
      damage = Math.round(triggers[type].damage * (1 + n * 0.24));
      detail = damage + ' damage · ' + range + ' trigger range';
      break;
    case 'wall':
      detail = hp + ' HP per segment';
      break;
    default:
      detail = 'Decoration · Level ' + level;
  }
  return {
    cost,
    hp,
    range,
    rate,
    capacity,
    tokensCapacity,
    energyCapacity,
    detail,
    requiredStars,
    damage,
    interval,
  };
}

function building(id, type, x, z, level = 1) {
  const { hp } = info(null, type, level);
  return { id, type, x, z, level, hp, maxHp: hp, stored: 0 };
}
function ring(left, top, right, bottom, gaps = []) {
  const walls = [];
  for (let x = left; x <= right; x++)
    for (let z = top; z <= bottom; z++) {
      if (x > left && x < right && z > top && z < bottom) continue;
      if (!gaps.some(([a, b]) => a === x && b === z)) walls.push(['wall', x, z]);
    }
  return walls;
}

// One continuous perimeter, with bays for each store and open production
// lanes outside. Corners are shared by two segments, never charged twice.
function perimeter(points) {
  const walls = [];
  points.forEach(([x, z], i) => {
    const [endX, endZ] = points[(i + 1) % points.length];
    if (x !== endX && z !== endZ) throw new Error('Wall runs must follow a grid axis');
    while (x !== endX || z !== endZ) {
      walls.push(['wall', x, z]);
      x += Math.sign(endX - x);
      z += Math.sign(endZ - z);
    }
  });
  return walls;
}

export function createGame(now = Date.now()) {
  const g = {
    version: 1,
    mapVersion,
    last: now,
    nextId: 1,
    tokens: 1800,
    energy: 900,
    army: { ...starter },
    template: { ...starter },
    stars: {},
    buildings: [],
  };
  for (const [type, x, z] of [
    ['core', 7, 7],
    ['mine', -1, 8],
    ['solar', 7, 0],
    ['factory', 16, 7],
    ['lab', 8, 15],
    ['vault', 4, 10],
    ['battery', 11, 5],
    ['turret', 4, 6],
    ['turret', 11, 9],
    ...perimeter([
      [4, 3],
      [10, 3],
      [10, 2],
      [14, 2],
      [14, 12],
      [12, 12],
      [12, 13],
      [6, 13],
      [6, 14],
      [2, 14],
      [2, 4],
      [4, 4],
    ]),
  ]) {
    const b = building(g.nextId++, type, x + mapOffset, z + mapOffset);
    if (generator(b)) b.stored = info(g, type).rate * 3;
    g.buildings.push(b);
  }
  return g;
}

// Translate original saves exactly once, without changing player layouts.
// Targets are IDs, and dx/dz are local lane offsets. Only world coordinates
// and the row-major path indices depend on the dimensions of the board.
export function migrate(g, r = null) {
  if ((g.mapVersion ?? 1) < mapVersion) {
    const shift = (obj) => {
      for (const key of ['x', 'z', 'tx', 'tz']) if (Number.isFinite(obj[key])) obj[key] += mapOffset;
    };
    g.buildings.forEach(shift);
    if (r) {
      for (const list of [r.buildings, r.units, r.fx, r.wave]) list.forEach(shift);
      for (const u of r.units) {
        u.path = u.path.map((i) =>
          tile((i % legacySize) + mapOffset, Math.floor(i / legacySize) + mapOffset),
        );
      }
      boards.delete(r);
    }
    g.mapVersion = mapVersion;
  }
  if (r && !r.rally) r.rally = freshRally(r.index);
  // Pre-expansion saves retain their original team. Never grant a captain
  // or apply newer village upgrades to a raid already in progress.
  for (const army of [g.army, g.template, r?.army, r?.seed])
    if (army) {
      for (const k of Object.keys(U)) army[k] ??= 0;
    }
  if (r) {
    r.hero ??= null;
    r.training ??= {};
    for (const k of Object.keys(U)) {
      r.training[k] ??= 1;
      r.unitStats[k] ??= { ...U[k], unlocked: false };
    }
    for (const k of Object.keys(P)) {
      r.powers[k] ??= 0;
      r.powerStats[k] ??= { ...P[k], charges: 0 };
    }
  }
  return { game: g, battle: r };
}
export function stats(g) {
  const level = tier(g, 'core');
  let tokensCap = info(g, 'core', level).capacity,
    energyCap = tokensCap / 2;
  for (const b of g.buildings)
    if (category(b.type) === 'storage') {
      const { tokensCapacity, energyCapacity } = info(g, b.type, b.level);
      tokensCap += tokensCapacity;
      energyCap += energyCapacity;
    }
  return {
    level,
    tokensCap,
    energyCap,
    stars: stars(g),
    requiredStars: starGates[level + 1] || 0,
    space: sumSpace(g.army),
    spaceCap: info(g, 'factory', tier(g, 'factory')).capacity,
  };
}
export function advance(g, now = Date.now()) {
  if (!Number.isFinite(now) || now <= g.last) return;
  const minutes = (now - g.last) / 60000;
  g.last = now;
  for (const b of g.buildings)
    if (generator(b)) {
      const { rate, capacity } = info(g, b.type, b.level);
      b.stored = Math.min(capacity, b.stored + minutes * rate);
    }
}
export function limit(g, type) {
  const { limits } = B[type];
  return limits[Math.min(limits.length, tier(g, 'core')) - 1];
}
export function maxLevel(g, b) {
  if (b.type === 'core') return starGates.length - 1;
  return Math.min(tier(g, 'core') + 1, decor(b) ? 3 : starGates.length);
}
export function canPlace(g, type, x, z, ignoreId) {
  const s = B[type]?.size;
  if (!s || !Number.isInteger(x) || !Number.isInteger(z) || x < 0 || z < 0 || x + s > SIZE || z + s > SIZE)
    return false;
  return !g.buildings.some(
    (b) =>
      (ignoreId == null || b.id !== ignoreId) &&
      x < b.x + B[b.type].size &&
      z < b.z + B[b.type].size &&
      b.x < x + s &&
      b.z < z + s,
  );
}
function insufficient(g, cost) {
  if (g.tokens < cost.tokens) return 'Need ' + (cost.tokens - g.tokens) + ' more tokens';
  if (g.energy < cost.energy) return 'Need ' + (cost.energy - g.energy) + ' more energy';
  return null;
}
function pay(g, cost) {
  const error = insufficient(g, cost);
  if (error) return error;
  g.tokens -= cost.tokens;
  g.energy -= cost.energy;
  return null;
}
export function build(g, type, x, z) {
  if (!canPlace(g, type, x, z)) return 'Choose a clear patch of land';
  if (tier(g, 'core') < B[type].unlock) return 'Requires core tier ' + B[type].unlock;
  if (count(g, type) >= limit(g, type)) return 'Build limit reached';
  const error = pay(g, info(g, type).cost);
  if (error) return error;
  g.buildings.push(building(g.nextId++, type, x, z));
  return null;
}
export function lineInfo(g, x, z, x2, z2, type = 'wall') {
  const tiles = [],
    cost = { tokens: 0, energy: 0 };
  if (type !== 'wall' && type !== 'path') return { tiles, cost, error: 'Select Firewalls or Garden Paths' };
  if (![x, z, x2, z2].every((n) => Number.isInteger(n) && n >= 0 && n < SIZE)) {
    return { tiles, cost, error: 'Keep both ends inside the grid' };
  }
  if (x !== x2 && z !== z2) return { tiles, cost, error: 'Draw a straight line along the grid' };
  const length = 1 + Math.abs(x2 - x) + Math.abs(z2 - z);
  const dx = Math.sign(x2 - x),
    dz = Math.sign(z2 - z);
  for (let i = 0; i < length; i++) tiles.push({ x: x + i * dx, z: z + i * dz });
  const unit = info(g, type).cost;
  cost.tokens = unit.tokens * length;
  cost.energy = unit.energy * length;
  const left = limit(g, type) - count(g, type);
  let error = insufficient(g, cost);
  if (length > left)
    error =
      left > 0
        ? 'Room for ' + left + (type === 'wall' ? ' more wall segments' : ' more paths')
        : 'Build limit reached';
  if (tiles.some((t) => !canPlace(g, type, t.x, t.z))) error = 'Choose a clear line of tiles';
  return { tiles, cost, error };
}
export function buildLine(g, x, z, x2, z2, type = 'wall') {
  const { tiles, cost, error } = lineInfo(g, x, z, x2, z2, type);
  if (error) return error;
  const payment = pay(g, cost);
  if (payment) return payment;
  for (const t of tiles) g.buildings.push(building(g.nextId++, type, t.x, t.z));
  return null;
}
export function move(g, id, x, z) {
  const b = g.buildings.find((b) => b.id === id);
  if (!b || !canPlace(g, b.type, x, z, id)) return 'Choose a clear patch of land';
  b.x = x;
  b.z = z;
  return null;
}
export function upgrade(g, id) {
  const b = g.buildings.find((b) => b.id === id);
  if (!b) return 'Select a building';
  if (b.level >= maxLevel(g, b)) {
    return b.type === 'core' || b.level >= (decor(b) ? 3 : starGates.length)
      ? 'Fully upgraded'
      : 'Upgrade your core first';
  }
  const next = info(g, b.type, b.level + 1);
  if (stars(g) < next.requiredStars) return 'Earn ' + (next.requiredStars - stars(g)) + ' more raid stars';
  const error = pay(g, next.cost);
  if (error) return error;
  b.level++;
  b.maxHp = b.hp = next.hp;
  return null;
}
function optional(g, b) {
  if (g.jobs?.some((j) => j.ids.includes(b.id))) return false;
  return !originalEssentials.has(b.type) || count(g, b.type) > 1;
}
export function canSell(g, id) {
  const b = g.buildings.find((b) => b.id === id);
  return !!b && optional(g, b);
}
export function sell(g, id) {
  const b = g.buildings.find((b) => b.id === id);
  if (!b) return 'Select a building';
  if (!optional(g, b)) return 'Keep at least one ' + B[b.type].name;
  const { tokensCap, energyCap } = stats({ ...g, buildings: g.buildings.filter((v) => v !== b) });
  if (g.tokens > tokensCap || g.energy > energyCap) return 'Spend excess resources before selling storage';
  let tokens = 0,
    energy = 0;
  for (let i = 1; i <= b.level; i++) {
    const { cost } = info(g, b.type, i);
    tokens += cost.tokens;
    energy += cost.energy;
  }
  g.tokens = Math.min(tokensCap, g.tokens + Math.floor(tokens / 2));
  g.energy = Math.min(energyCap, g.energy + Math.floor(energy / 2));
  g.buildings.splice(g.buildings.indexOf(b), 1);
  return null;
}
export function collect(g, id) {
  const caps = stats(g);
  let any = false,
    ready = false;
  for (const b of g.buildings)
    if (generator(b) && (id == null || b.id === id)) {
      const k = resource(b.type);
      if (b.stored >= 1) ready = true;
      const take = Math.min(caps[k + 'Cap'] - g[k], Math.floor(b.stored));
      if (take <= 0) continue;
      b.stored -= take;
      g[k] += take;
      any = true;
    }
  return any ? null : ready ? 'Storage full' : 'Still generating';
}
export function unitInfo(g, k) {
  const u = U[k],
    training = getTroopLevel(g, k);
  const factor = (1 + 0.2 * (tier(g, 'lab') - 1)) * (1 + 0.08 * (training - 1));
  return {
    ...u,
    training,
    unlocked: tier(g, 'factory') >= u.unlock,
    hp: Math.round(u.hp * factor),
    damage: Math.round(u.damage * factor),
    ...(u.heal ? { heal: Math.round(u.heal * factor) } : {}),
  };
}
export function powerInfo(g, k) {
  const level = tier(g, 'lab');
  const charges =
    1 +
    Number(level >= (k === 'boost' ? 2 : k === 'freeze' ? 4 : 5)) +
    Number(level >= (k === 'boost' ? 6 : 8));
  return {
    ...P[k],
    charges,
    ...(k === 'mend' ? { heal: 55 + 5 * Math.max(0, level - 1) } : {}),
    ...(k === 'surge' ? { damage: 85 + 7 * Math.max(0, level - 1) } : {}),
  };
}
export function train(g, k, n = 1) {
  if (!Object.hasOwn(U, k) || !Number.isInteger(n) || n === 0) return 'Choose a bot';
  const u = unitInfo(g, k);
  if (!u.unlocked) return 'Upgrade your foundry first';
  if ((g.army[k] ?? 0) + n < 0) return 'No more bots of this type';
  const s = stats(g);
  if (s.space + u.space * n > s.spaceCap) return 'Not enough squad space';
  if (u.cost * n > g.energy) return 'Need ' + (u.cost * n - g.energy) + ' more energy';
  g.army[k] = (g.army[k] ?? 0) + n;
  g.energy = Math.min(s.energyCap, g.energy - u.cost * n);
  return null;
}
// Restore the previous raid loadout, keeping newly trained bots. Prefer the
// largest units first to avoid stranding slots after a manual lineup change.
function refillPlan(g) {
  let room = stats(g).spaceCap - sumSpace(g.army),
    energy = 0;
  const army = { ...g.army };
  for (const k of ['mortar', 'tank', 'arc', 'glitch', 'ranger', 'breaker', 'patch', 'volt', 'runner']) {
    const u = U[k];
    army[k] ??= 0;
    if (tier(g, 'factory') < u.unlock) continue;
    const n = Math.min(Math.floor(room / u.space), Math.max(0, (g.template[k] ?? 0) - army[k]));
    room -= n * u.space;
    army[k] += n;
    energy += n * u.cost;
  }

  army.runner += room;
  return { army, energy };
}
export function refillCost(g) {
  return refillPlan(g).energy;
}
export function refill(g) {
  const { army, energy } = refillPlan(g);
  if (sumSpace(g.army) === sumSpace(army)) return 'Squad already full';
  const error = pay(g, { tokens: 0, energy });
  if (error) return error;
  g.army = army;
  return null;
}

// Maps use explicit placements so every raid has a learnable approach. A
// rectangle describes a perimeter only. The optional pairs are its gates.
function stage(name, desc, level, tokens, energy, layout) {
  return {
    name,
    desc,
    level,
    loot: { tokens, energy },
    layout: layout.map(([type, x, z]) => [type, x + mapOffset, z + mapOffset]),
  };
}
const fort = ring;
const beam = (x, z) => ['turret', x, z];
const pulse = (x, z) => ['pulse', x, z];
const hub = (x = 7, z = 7) => ['core', x, z];
export const legacyLevels = [
  stage('Honeybyte Grove', 'Lead with a Tank. Look for the two gates.', 1, 540, 290, [
    hub(),
    beam(4, 7),
    beam(11, 4),
    beam(11, 11),
    ['mine', 6, 3],
    ['solar', 4, 10],
    ...perimeter([
      [2, 5],
      [4, 5],
      [4, 1],
      [10, 1],
      [10, 2],
      [14, 2],
      [14, 14],
      [7, 14],
      [7, 13],
      [2, 13],
    ]).filter(([, x, z]) => !((x === 2 && z >= 7 && z <= 8) || (z === 14 && x >= 8 && x <= 9))),
  ]),
  stage('Cache Creek', 'The open flank has a clear run to the core.', 1, 670, 340, [
    hub(9, 7),
    beam(4, 4),
    beam(4, 11),
    beam(13, 5),
    beam(13, 10),
    ['vault', 4, 7],
    ['mine', 9, 3],
    ['battery', 9, 12],
    ...fort(2, 2, 7, 14, [
      [2, 7],
      [2, 8],
      [7, 7],
      [7, 8],
    ]),
    ...fort(7, 1, 15, 1),
    ...fort(16, 1, 16, 5),
    ...fort(7, 15, 15, 15),
    ...fort(16, 11, 16, 15),
  ]),
  stage('Pulse Pasture', 'Spread out or freeze the Pulse Cannon.', 2, 820, 400, [
    hub(),
    pulse(8, 4),
    beam(4, 8),
    beam(11, 7),
    beam(8, 12),
    ['solar', 2, 3],
    ['mine', 13, 12],
    ['lab', 6, 17],
    ...perimeter([
      [2, 6],
      [5, 6],
      [5, 2],
      [11, 2],
      [11, 5],
      [14, 5],
      [14, 10],
      [11, 10],
      [11, 15],
      [4, 15],
      [4, 11],
      [2, 11],
    ]),
  ]),
  stage('Switchback', 'Break through the outer bend to silence the beams.', 2, 970, 430, [
    hub(6, 7),
    pulse(12, 7),
    beam(6, 3),
    beam(6, 12),
    beam(15, 12),
    pulse(1, 4),
    ['factory', 1, 7],
    ['mine', 11, 2],
    ['vault', 11, 13],
    ...perimeter([
      [4, 0],
      [14, 0],
      [14, 5],
      [10, 5],
      [10, 11],
      [9, 11],
      [9, 15],
      [4, 15],
    ]),
    ...fort(11, 10, 16, 10),
    ...fort(16, 4, 16, 9),
  ]),
  stage('Twin Pines', 'Two cannons cover the valley. Pick a side.', 2, 1150, 480, [
    hub(),
    pulse(2, 8),
    pulse(13, 7),
    beam(7, 1),
    beam(8, 14),
    beam(8, 4),
    beam(7, 11),
    ['battery', 13, 3],
    ['solar', 2, 12],
    ['mine', 2, 4],
    ['vault', 13, 11],
    ...fort(0, 2, 5, 15, [
      [0, 7],
      [0, 8],
    ]),
    ...fort(11, 1, 16, 14, [
      [16, 8],
      [16, 9],
    ]),
  ]),
  stage('Loop Lake', 'Rangers can reach across the inner ring.', 3, 1350, 570, [
    hub(),
    pulse(2, 7),
    pulse(13, 8),
    beam(7, 2),
    beam(8, 13),
    beam(2, 2),
    beam(13, 13),
    ['solar', 13, 2],
    ['mine', 2, 13],
    ...fort(5, 5, 11, 11),
    ...fort(0, 0, 16, 16, [
      [0, 4],
      [0, 5],
      [16, 11],
      [16, 12],
    ]),
  ]),
  stage('Buffer Bluffs', 'The vaults shield a long line of towers.', 3, 1600, 645, [
    hub(7, 10),
    beam(3, 6),
    beam(8, 6),
    beam(13, 6),
    pulse(3, 11),
    pulse(12, 11),
    ['vault', 3, 1],
    ['vault', 13, 1],
    ['factory', 8, 1],
    ['solar', 3, 16],
    ['mine', 12, 16],
    ...fort(1, 4, 16, 4, [
      [6, 4],
      [10, 4],
      [11, 4],
    ]),
    ...fort(1, 5, 1, 8),
    ...fort(16, 5, 16, 8),
    ...fort(1, 9, 15, 9, [
      [6, 9],
      [7, 9],
      [8, 9],
      [9, 9],
      [10, 9],
    ]),
    ...fort(1, 10, 1, 14),
    ...fort(15, 10, 15, 14),
    ...fort(5, 14, 11, 14),
  ]),
  stage('Signal Falls', 'Breach one pocket at a time.', 3, 1860, 730, [
    hub(),
    beam(2, 2),
    beam(13, 13),
    beam(2, 13),
    beam(13, 2),
    pulse(7, 4),
    pulse(8, 11),
    beam(4, 7),
    beam(11, 8),
    ['solar', 7, 0],
    ['lab', 8, 15],
    ...fort(0, 0, 5, 5),
    ...fort(11, 11, 16, 16),
    ...fort(0, 11, 5, 16),
    ...fort(11, 0, 16, 5),
  ]),
  stage('Quarry Nine', 'Use a Breaker to cut a shortcut through the quarry.', 4, 2160, 835, [
    hub(9, 7),
    pulse(4, 4),
    pulse(4, 11),
    beam(9, 2),
    beam(9, 13),
    beam(15, 7),
    beam(-1, 7),
    pulse(15, 10),
    ['vault', 4, 7],
    ['mine', 14, 2],
    ['mine', 14, 13],
    ['battery', -1, 11],
    beam(-1, 4),
    ...fort(2, 2, 7, 14, [
      [2, 9],
      [2, 10],
    ]),
    ...fort(8, 5, 13, 5),
    ...fort(8, 11, 13, 11),
    ...fort(13, 6, 13, 10),
    ...fort(18, 1, 18, 15),
    ...fort(12, 0, 18, 0),
    ...fort(12, 16, 18, 16),
  ]),
  stage('Glass Garden', 'Time a freeze to slip past the garden guard.', 4, 2480, 960, [
    hub(),
    pulse(2, 7),
    pulse(13, 7),
    pulse(7, 13),
    beam(2, 2),
    beam(13, 2),
    beam(2, 13),
    beam(13, 13),
    beam(2, 10),
    beam(13, 10),
    ['lab', 7, 2],
    ['solar', -3, 7],
    ['solar', 18, 7],
    ['vault', 7, 18],
    ['mine', 7, -3],
    ...fort(0, 0, 16, 16, [
      [7, 0],
      [8, 0],
      [7, 16],
      [8, 16],
    ]),
    ...fort(5, 5, 11, 11),
  ]),
  stage('Relay Ridge', 'Choose a flank before the towers lock on.', 5, 2850, 1100, [
    hub(8, 7),
    pulse(3, 2),
    pulse(3, 13),
    pulse(14, 7),
    beam(0, 7),
    beam(8, 4),
    beam(8, 11),
    beam(14, 3),
    beam(14, 13),
    pulse(4, 7),
    beam(14, 10),
    ['vault', -2, 3],
    ['battery', -2, 12],
    ['solar', 8, -1],
    ['mine', 8, 16],
    ...fort(1, 0, 6, 5),
    ...fort(1, 11, 6, 16),
    ...fort(12, 1, 17, 16, [
      [12, 7],
      [12, 8],
    ]),
    ...fort(7, 2, 11, 2),
    ...fort(7, 14, 11, 14),
  ]),
  stage('The Last Model', 'Crack the inner firewall and shut down the model.', 6, 3300, 1250, [
    hub(),
    pulse(2, 7),
    pulse(13, 8),
    pulse(7, 2),
    pulse(8, 13),
    beam(2, 2),
    beam(2, 13),
    beam(13, 2),
    beam(13, 13),
    beam(2, 10),
    beam(13, 5),
    ['vault', 7, -3],
    ['battery', 7, 18],
    ['mine', -3, 2],
    ['mine', 18, 13],
    ['factory', 18, 2],
    ['lab', -3, 13],
    ...fort(5, 5, 11, 11),
    ...fort(0, 0, 16, 16),
    ...fort(1, 5, 4, 5),
    ...fort(12, 11, 15, 11),
    ...fort(11, 1, 11, 4),
    ...fort(5, 12, 5, 15),
  ]),
  stage('Gradient Gate', 'Keep your lead Tank alive through the paired entry towers.', 6, 3900, 1470, [
    hub(8, 8),
    beam(2, 2),
    beam(8, 2),
    beam(14, 2),
    beam(2, 14),
    beam(8, 14),
    beam(15, 15),
    beam(2, 8),
    beam(14, 5),
    pulse(5, 8),
    pulse(12, 8),
    pulse(5, 12),
    pulse(12, 12),
    ['battery', 5, 2],
    ['mine', 12, 16],
    ['solar', 5, 16],
    ['vault', 15, 8],
    ...fort(0, 0, 18, 19, [
      [0, 7],
      [0, 8],
      [0, 9],
      [8, 19],
      [9, 19],
    ]),
    ...fort(6, 6, 11, 6, [
      [8, 6],
      [9, 6],
    ]),
  ]),
  stage(
    'Relay Foundry',
    'Chain damage through the production lanes before breaching the Core.',
    6,
    4500,
    1660,
    [
      hub(8, 8),
      beam(2, 2),
      beam(14, 2),
      beam(2, 14),
      beam(14, 14),
      beam(8, 1),
      beam(8, 17),
      pulse(8, 5),
      pulse(8, 13),
      pulse(4, 8),
      pulse(13, 8),
      beam(1, 8),
      beam(16, 8),
      ['factory', 4, 20],
      ['lab', 13, -3],
      ['vault', 20, 3],
      ['battery', 20, 13],
      ...fort(0, 0, 6, 6),
      ...fort(12, 0, 18, 6),
      ...fort(0, 12, 6, 18),
      ...fort(12, 12, 18, 18),
    ],
  ),
  stage('Firewall Delta', 'Break through a staggered channel or Rally around its opening.', 6, 5100, 1900, [
    hub(8, 8),
    beam(2, 3),
    beam(6, 3),
    beam(11, 3),
    beam(15, 3),
    beam(2, 14),
    beam(6, 14),
    beam(11, 14),
    beam(15, 14),
    pulse(2, 8),
    pulse(5, 8),
    pulse(12, 8),
    pulse(15, 8),
    ['mine', 3, -2],
    ['solar', 13, -2],
    ['lab', 8, 19],
    ...fort(1, 1, 17, 1, [
      [9, 1],
      [10, 1],
    ]),
    ...fort(1, 6, 17, 6, [
      [3, 6],
      [4, 6],
    ]),
    ...fort(1, 12, 17, 12, [
      [14, 12],
      [15, 12],
    ]),
    ...fort(1, 17, 17, 17, [
      [7, 17],
      [8, 17],
    ]),
    ...fort(0, 2, 0, 10),
    ...fort(18, 7, 18, 16),
  ]),
  stage('Prism Citadel', 'Time both powers before pushing into the inner square.', 7, 5900, 2180, [
    hub(8, 8),
    beam(2, 2),
    beam(8, 2),
    beam(15, 2),
    beam(2, 16),
    beam(8, 16),
    beam(15, 16),
    beam(2, 8),
    beam(16, 8),
    pulse(2, 5),
    pulse(2, 12),
    pulse(15, 5),
    pulse(15, 12),
    pulse(11, 16),
    ['battery', 5, 2],
    ['vault', 12, 2],
    ['solar', 5, 16],
    ['mine', 22, 16],
    ...fort(0, 0, 20, 20, [
      [0, 7],
      [0, 8],
      [10, 20],
      [11, 20],
    ]),
    ...fort(5, 5, 13, 13, [
      [9, 13],
      [10, 13],
    ]),
  ]),
  stage(
    'Copper Switchyard',
    'Open a lane from each end so the squad can sweep both tower rows.',
    7,
    6600,
    2460,
    [
      hub(8, 8),
      beam(3, 1),
      beam(3, 5),
      beam(3, 12),
      beam(3, 16),
      beam(14, 1),
      beam(14, 5),
      beam(14, 12),
      beam(14, 16),
      pulse(3, 8),
      pulse(8, 4),
      pulse(8, 13),
      pulse(14, 8),
      pulse(19, 8),
      ['factory', 8, -2],
      ['mine', 8, 19],
      ['solar', 19, 13],
      ...fort(1, 0, 1, 18, [
        [1, 4],
        [1, 5],
      ]),
      ...fort(6, 0, 6, 18, [
        [6, 8],
        [6, 9],
      ]),
      ...fort(12, 0, 12, 18, [
        [12, 13],
        [12, 14],
      ]),
      ...fort(17, 0, 17, 18, [
        [17, 9],
        [17, 10],
      ]),
    ],
  ),
  stage(
    'Null Basin',
    'The Core sits off-center. Use a second entry to take pressure off the main group.',
    7,
    7350,
    2750,
    [
      hub(12, 8),
      beam(4, 3),
      beam(8, 3),
      beam(12, 3),
      beam(15, 4),
      beam(4, 7),
      beam(4, 11),
      beam(5, 15),
      beam(10, 15),
      beam(14, 15),
      pulse(7, 7),
      pulse(8, 11),
      pulse(16, 8),
      pulse(12, 12),
      pulse(16, 12),
      ['mine', -3, 7],
      ['solar', 8, 20],
      ['lab', 12, -3],
      ...perimeter([
        [2, 0],
        [16, 0],
        [16, 2],
        [19, 2],
        [19, 16],
        [17, 16],
        [17, 18],
        [2, 18],
        [2, 16],
        [0, 16],
        [0, 3],
        [2, 3],
      ]).filter(([, x, z]) => !((x === 0 && z >= 6 && z <= 8) || (z === 18 && x >= 10 && x <= 11))),
      ...fort(10, 6, 13, 6),
      ...fort(10, 8, 10, 9),
    ],
  ),
  stage('Spectrum Vault', 'The vault has three firewalls. Save a tool for the inner wall.', 8, 8250, 3090, [
    hub(9, 9),
    beam(4, 4),
    beam(14, 4),
    beam(4, 14),
    beam(15, 15),
    beam(9, 4),
    beam(9, 15),
    pulse(4, 9),
    pulse(15, 9),
    pulse(-1, 4),
    pulse(20, 4),
    pulse(-1, 14),
    pulse(20, 14),
    beam(9, -1),
    beam(9, 20),
    ['vault', 4, -1],
    ['battery', 14, -1],
    ['mine', 4, 20],
    ['solar', 14, 20],
    ...fort(-3, -3, 23, 23, [
      [-3, 8],
      [-3, 9],
      [-3, 10],
      [9, 23],
      [10, 23],
    ]),
    ...fort(2, 2, 18, 18, [
      [2, 7],
      [2, 8],
      [9, 18],
      [10, 18],
    ]),
    ...fort(7, 7, 13, 13, [[9, 13]]),
  ]),
  stage('The Prime Array', 'Disable the flanking bastions, then converge on the inner ring.', 8, 9550, 3550, [
    hub(9, 9),
    pulse(3, 3),
    pulse(16, 3),
    pulse(3, 16),
    pulse(16, 16),
    beam(9, 2),
    beam(9, 17),
    beam(-4, 3),
    beam(22, 4),
    beam(4, 8),
    beam(15, 8),
    beam(4, 11),
    beam(15, 11),
    pulse(12, -3),
    pulse(6, 22),
    pulse(9, 5),
    pulse(9, 14),
    ['lab', -3, 9],
    ['factory', 22, 9],
    ['vault', 9, -3],
    ['solar', 9, 22],
    ...fort(0, 0, 20, 20, [
      [0, 9],
      [0, 10],
      [20, 9],
      [20, 10],
      [8, 20],
      [9, 20],
    ]),
    ...fort(1, 1, 6, 6, [[6, 4]]),
    ...fort(14, 1, 19, 6, [[14, 4]]),
    ...fort(1, 14, 6, 19, [[6, 16]]),
    ...fort(14, 14, 19, 19, [[14, 16]]),
    ...fort(7, 7, 13, 13, [
      [8, 7],
      [9, 7],
      [10, 7],
      [11, 7],
      [7, 9],
      [13, 10],
      [8, 13],
      [9, 13],
      [10, 13],
      [11, 13],
    ]),
  ]),
];
export const levels = [...retrofitRaids(legacyLevels, B), ...newRaids];
export function unlocked(g, index) {
  return Number.isInteger(index) && index >= 0 && index < levels.length && (!index || g.stars[index - 1] > 0);
}
const centered = (b, axis) => b[axis] + B[b.type].size / 2;
const sq = (x) => x * x;
const dist2 = (x, z, tx, tz) => sq(x - tx) + sq(z - tz);
function boxDist2(x, z, b) {
  const s = B[b.type].size;
  return sq(Math.max(0, b.x - x, x - b.x - s)) + sq(Math.max(0, b.z - z, z - b.z - s));
}
const inside = (x, z) => x >= 0 && z >= 0 && x < SIZE && z < SIZE && Number.isFinite(x) && Number.isFinite(z);
const tile = (x, z) => Math.floor(z) * SIZE + Math.floor(x);
const tileX = (n) => n % SIZE;
const tileZ = (n) => Math.floor(n / SIZE);
const tileCount = SIZE * SIZE;
const neighbors = Array.from({ length: tileCount }, (_, i) => {
  const out = [];
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!(dx || dz) || !inside(tileX(i) + dx, tileZ(i) + dz)) continue;
      out.push([i + dx + dz * SIZE, dx, dz]);
    }
  return out;
});

// Derived data never enters save files. A demolition invalidates the grid,
// so a new breach immediately becomes a valid route for the next squad.
const boards = new WeakMap();
function board(r) {
  if (boards.has(r)) return boards.get(r);
  const solid = Array(tileCount).fill(null),
    allowed = new Uint8Array(tileCount);
  const byId = new Map(),
    defenses = [],
    traps = [];
  for (const b of r.buildings)
    if (b.hp > 0) {
      // Passable objects do not influence occupancy, the deployment overlay,
      // or the firing-cell cache. Otherwise the grid would reveal hidden traps.
      if (trap(b)) {
        if (!b.triggered) traps.push(b);
        continue;
      }
      if (decor(b)) continue;
      byId.set(b.id, b);
      if (defense(b)) defenses.push(b);
      const s = B[b.type].size;
      for (let x = b.x; x < b.x + s; x++) for (let z = b.z; z < b.z + s; z++) solid[tile(x, z)] = b;
    }
  // Flood from the edge, excluding sealed courtyards even when they contain
  // apparently empty tiles. Deployments also require a one-tile buffer.
  const queue = [],
    seen = new Uint8Array(tileCount);
  function visit(i) {
    if (!seen[i] && !solid[i]) {
      seen[i] = 1;
      queue.push(i);
    }
  }
  for (let i = 0; i < SIZE; i++) {
    visit(i);
    visit(tileCount - 1 - i);
    visit(i * SIZE);
    visit((i + 1) * SIZE - 1);
  }
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h];
    allowed[i] = 1;
    for (const [j, dx, dz] of neighbors[i]) {
      if (!dx || !dz) visit(j);
      if (solid[j]) allowed[i] = 0;
    }
  }
  const grid = { solid, allowed, byId, defenses, traps, goals: new Map() };
  boards.set(r, grid);
  return grid;
}
export function canDeploy(r, x, z) {
  return r.index !== -1 && !r.done && inside(x, z) && !!board(r).allowed[tile(x, z)];
}

// A target is a footprint, not its center. Cache all possible firing cells
// so we can search for the lowest travel time to any accessible building.
function goals(grid, range, defensesOnly, focus) {
  const key = range + ':' + defensesOnly + ':' + (focus ?? '');
  if (grid.goals.has(key)) return grid.goals.get(key);
  const targets = Array(tileCount).fill(null);
  for (const b of grid.byId.values()) {
    if (focus != null && b.id !== focus) continue;
    if (b.type === 'wall' || (defensesOnly && !defense(b))) continue;
    const size = B[b.type].size,
      margin = Math.ceil(range);
    for (let x = Math.max(0, b.x - margin); x < Math.min(SIZE, b.x + size + margin); x++) {
      for (let z = Math.max(0, b.z - margin); z < Math.min(SIZE, b.z + size + margin); z++) {
        const i = tile(x, z),
          d = boxDist2(x + 0.5, z + 0.5, b);
        if ((grid.solid[i] && grid.solid[i].type !== 'wall') || d > range * range) continue;
        const prev = targets[i];
        if (!prev || d < boxDist2(x + 0.5, z + 0.5, prev)) targets[i] = b;
      }
    }
  }
  grid.goals.set(key, targets);
  return targets;
}

function legacyRoute(r, u, defensesOnly, focus) {
  const grid = board(r),
    spec = r.unitStats[u.type];
  const target = goals(grid, spec.range, defensesOnly, focus),
    src = tile(u.x, u.z);
  const distance = new Float64Array(tileCount).fill(Infinity);
  const parent = new Int16Array(tileCount).fill(-1);
  const open = [src];
  distance[src] = 0;
  // Dijkstra with a bounded frontier. Crossing a wall costs the time spent
  // breaking it, so normal bots prefer modest detours while Breakers punch in.
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (distance[open[i]] < distance[open[best]]) best = i;
    const here = open[best];
    open[best] = open[open.length - 1];
    open.pop();
    if (target[here]) {
      const path = [];
      for (let i = here; i !== src; i = parent[i]) path.push(i);
      path.reverse();
      const breach = path.findIndex((i) => grid.solid[i]);
      if (breach >= 0) {
        u.target = grid.solid[path[breach]].id;
        u.path = path.slice(0, breach);
      } else {
        u.target = target[here].id;
        u.path = path;
      }
      return true;
    }
    for (const [next, dx, dz] of neighbors[here]) {
      const b = grid.solid[next];
      if (b && b.type !== 'wall') continue;
      if (dx && dz && (grid.solid[here + dx] || grid.solid[here + dz * SIZE])) continue;
      const hit = spec.damage * (u.type === 'breaker' ? 6 : 1);
      const cost = (dx && dz ? Math.SQRT2 : 1) / spec.speed + (b ? Math.ceil(b.hp / hit) * spec.interval : 0);
      if (distance[here] + cost >= distance[next]) continue;
      if (!Number.isFinite(distance[next])) open.push(next);
      distance[next] = distance[here] + cost;
      parent[next] = here;
    }
  }
  return false;
}

function route(r, u, defensesOnly, focus = null) {
  if ((r.rulesVersion ?? 0) < 3) return legacyRoute(r, u, defensesOnly, focus);
  const grid = board(r),
    spec = r.unitStats[u.type];
  if (focus != null && !grid.byId.has(focus)) return false;
  const candidates =
    focus != null ? [grid.byId.get(focus)] : defensesOnly ? grid.defenses : grid.byId.values();
  let inRange = null,
    closest = sq(spec.range);
  for (const candidate of candidates) {
    if (candidate.type === 'wall') continue;
    const d = boxDist2(u.x, u.z, candidate);
    if (d <= closest && (!inRange || d < closest || candidate.id < inRange.id)) {
      inRange = candidate;
      closest = d;
    }
  }
  if (inRange) {
    u.target = inRange.id;
    u.path = [];
    return true;
  }
  const targets = goals(grid, spec.range, defensesOnly, focus),
    src = tile(u.x, u.z);
  const distance = new Float64Array(tileCount).fill(Infinity);
  const parent = new Int16Array(tileCount).fill(-1);
  // Heap entries carry their original cost. Improved entries are pushed again
  // and stale entries are discarded on pop.
  const heap = [];
  const before = (a, b) => a.cost < b.cost || (a.cost === b.cost && a.cell < b.cell);
  function enqueue(entry) {
    let i = heap.length;
    heap.push(entry);
    while (i > 0) {
      const above = (i - 1) >> 1;
      if (!before(entry, heap[above])) break;
      heap[i] = heap[above];
      i = above;
    }
    heap[i] = entry;
  }
  function dequeue() {
    const first = heap[0],
      last = heap.pop();
    if (!heap.length) return first;
    let i = 0;
    while (i * 2 + 1 < heap.length) {
      let child = i * 2 + 1;
      if (child + 1 < heap.length && before(heap[child + 1], heap[child])) child++;
      if (!before(heap[child], last)) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
    return first;
  }
  const mobility = (u.boost > 0 ? 1.8 : 1) * (u.slow > 0 ? 0.55 : 1);
  const speed = spec.speed * mobility;
  const damage = u.weaken > 0 ? Math.round(spec.damage / 2) : spec.damage;
  const wallHit = damage * (u.type === 'breaker' ? 6 : 1);
  distance[src] = 0;
  enqueue({ cell: src, cost: 0 });
  while (heap.length) {
    const { cell: here, cost } = dequeue();
    if (cost !== distance[here]) continue;
    if (targets[here]) {
      const path = [];
      for (let i = here; i !== src; i = parent[i]) path.push(i);
      path.reverse();
      const breach = path.findIndex((i) => grid.solid[i]);
      u.target = breach < 0 ? targets[here].id : grid.solid[path[breach]].id;
      u.path = breach < 0 ? path : path.slice(0, breach);
      return true;
    }
    for (const [next, dx, dz] of neighbors[here]) {
      const obstacle = grid.solid[next];
      if (obstacle && obstacle.type !== 'wall') continue;
      if (dx && dz && (grid.solid[here + dx] || grid.solid[here + dz * SIZE])) continue;
      const length =
        here === src
          ? Math.hypot(tileX(next) + 0.5 - u.x, tileZ(next) + 0.5 - u.z)
          : dx && dz
            ? Math.SQRT2
            : 1;
      // Arriving bots can usually strike immediately. The half-interval
      // accounts for a partially spent cooldown and keeps one-shot walls
      // from being treated as empty ground.
      const breach = obstacle ? ((Math.ceil(obstacle.hp / wallHit) - 0.5) * spec.interval) / mobility : 0;
      const arrival = cost + length / speed + breach;
      if (arrival >= distance[next]) continue;
      distance[next] = arrival;
      parent[next] = here;
      enqueue({ cell: next, cost: arrival });
    }
  }
  return false;
}

function effect(r, type, x, z, life, color, extra = {}) {
  r.fx.push({ type, x, z, t: 0, life, color, ...extra });
}
function insertUnit(r, type, x, z) {
  const id = ++r.serial,
    hp = r.unitStats[type].hp;
  // A stable lane offset makes a group traversing the same route readable.
  const dx = 0.3 * Math.cos(id * 2.4),
    dz = 0.3 * Math.sin(id * 2.4);
  x = Math.floor(x) + 0.5 + dx;
  z = Math.floor(z) + 0.5 + dz;
  r.units.push({
    id,
    type,
    x,
    z,
    dx,
    dz,
    hp,
    maxHp: hp,
    cool: 0,
    boost: 0,
    angle: 0,
    path: [],
    target: null,
  });
  effect(r, 'drop', x, z, 0.45, r.unitStats[type].color);
  return id;
}

function scheduleRaid(r, level) {
  const groups = [
    ['tank', 'runner', 'runner', 'ranger'],
    ['breaker', 'runner'],
  ];
  for (let i = 1; i < level; i++) groups[i % 2].push(i % 2 ? 'ranger' : 'tank', 'runner');
  const { allowed, solid } = board(r);
  const cells = [...allowed.keys()].filter((i) => allowed[i]);
  // A densely paved home may have no legal buffered deployment. Simulation
  // raiders still need an entrance, starting at a clear edge if possible.
  if (!cells.length) for (let i = 0; i < tileCount; i++) if (!solid[i]) cells.push(i);
  const core = r.buildings.find((b) => b.type === 'core');
  groups.forEach((group, n) => {
    // Approach the player's actual core from opposite sides. Extra terrain
    // around the original village should not add a long march to each wave.
    const x = core.x + (n ? -7 : 10),
      z = core.z + (n ? -2 : 5);
    const cell = cells.sort((a, b) => dist2(tileX(a), tileZ(a), x, z) - dist2(tileX(b), tileZ(b), x, z))[0];
    if (cell == null) return;
    group.forEach((type, i) =>
      r.wave.push({ type, x: tileX(cell), z: tileZ(cell), time: n * 4.5 + i * 0.36 }),
    );
  });
  r.wave.sort((a, b) => a.time - b.time);
}

// Shared by campaigns, home drills and imported villages. Initialize only
// fresh battle copies; a resumed battle keeps spent traps and beam locks.
export function prepareBattleBuildings(buildings) {
  for (const b of buildings) {
    if (!defense(b) && !trap(b)) continue;
    const { range, damage, interval } = info(null, b.type, b.level);
    if (trap(b)) {
      Object.assign(b, { range, damage, triggered: false });
      continue;
    }
    Object.assign(b, { range, damage, interval, cool: 0, freeze: 0, target: null });
    if (b.type === 'prism') b.ramp = 0;
  }
  return buildings;
}

export function startBattle(g, index, { legacy = false, loan = false } = {}) {
  const home = index === -1;
  const stage = (legacy || loan ? legacyLevels : levels)[index];
  if (!home && (!stage || !unlocked(g, index))) return null;
  const buildings = home
    ? g.buildings.map((b) => ({ ...b }))
    : stage.layout.map(([type, x, z], i) =>
        building(i + 1, type, x, z, category(type) === 'decor' ? Math.min(3, stage.level) : stage.level),
      );
  prepareBattleBuildings(buildings);
  const r = {
    index,
    rulesVersion: legacy ? 2 : 3,
    buildings,
    units: [],
    fx: [],
    wave: [],
    army: { ...g.army },
    seed: { ...g.army },
    labLevel: tier(g, 'lab'),
    factoryLevel: tier(g, 'factory'),
    training: {},
    hero: null,
    serial: 0,
    powers: {},
    powerStats: {},
    unitStats: {},
    rally: freshRally(index),
    time: 90,
    clock: 0,
    elapsed: 0,
    started: home,
    done: false,
    spent: false,
    stars: 0,
    percent: 0,
    best: g.stars[index] || 0,
    loot: { tokens: 0, energy: 0 },
    excess: { tokens: 0, energy: 0 },
  };
  const level = tier(g, 'core');
  for (const k of Object.keys(U)) {
    r.army[k] ??= 0;
    r.seed[k] ??= 0;
    r.unitStats[k] = home
      ? {
          ...U[k],
          hp: Math.round(U[k].hp * (1 + 0.11 * (level - 1))),
          damage: Math.round(U[k].damage * (1 + 0.11 * (level - 1))),
        }
      : unitInfo(g, k);
    r.training[k] = r.unitStats[k].training ?? 1;
    if (home) r.army[k] = 0;
  }
  const captain = home ? null : getHero(g);
  if (captain) {
    const { key, level } = captain;
    r.hero = { key, level, ready: true, unitId: null };
    r.unitStats[key] = heroInfo(key, level);
  }
  for (const k of Object.keys(P)) {
    r.powerStats[k] = powerInfo(g, k);
    if (legacy && k !== 'boost' && k !== 'freeze') r.powerStats[k].charges = 0;
    r.powers[k] = home ? 0 : r.powerStats[k].charges;
  }
  if (home) scheduleRaid(r, level);
  return r;
}
export function deploy(r, k, x, z) {
  if (!Object.hasOwn(U, k) || !r.army[k]) return 'No bots of this type left';
  if (!canDeploy(r, x, z)) return 'Deploy outside the enemy perimeter';
  const captain = !r.started && !r.daily && r.hero;
  r.started = true;
  r.army[k]--;
  insertUnit(r, k, x, z);
  if (captain) captain.unitId = insertUnit(r, captain.key, x, z);
  return null;
}

export function ultimate(r, x, z) {
  const hero = r.hero;
  if (!hero || r.index < 0 || r.daily) return 'No captain on this raid';
  if (!r.started) return 'Deploy a bot first';
  if (r.done || (r.spent && !r.replay)) return 'Raid finished';
  if (!hero.ready) return 'Captain ability already used';
  if (!r.units.some((u) => u.id === hero.unitId && u.type === hero.key && u.hp > 0)) return 'Captain is down';
  if (!inside(x, z)) return 'Choose a point on the field';
  const { radius, duration, color, ultimateDamage, ultimateHeal } = r.unitStats[hero.key];
  if (hero.key === 'atlas') {
    effect(r, 'bastion', x, z, duration, color, { radius });
  } else if (hero.key === 'sage') {
    const targets = botsInRadius(r, x, z, radius);
    if (!targets.length) return 'Aim at a squad bot';
    for (const u of targets) {
      u.hp = Math.min(r.unitStats[u.type].hp, u.hp + ultimateHeal);
      u.reboot = duration;
    }
    effect(r, 'reboot', x, z, duration, color, { radius });
  } else {
    const targets = structuresInRadius(r, x, z, radius);
    if (!targets.length) return 'Aim at a building or wall';
    const nova = hero.key === 'nova';
    effect(r, nova ? 'supernova' : 'starfall', x, z, duration, color, { radius });
    for (const b of targets) {
      if (nova && defense(b)) b.suppressed = Math.max(b.suppressed ?? 0, duration);
      damageStructure(r, b, ultimateDamage * (!nova && b.type === 'wall' ? 2 : 1));
    }
    if (r.percent === 100) r.done = true;
  }
  hero.ready = false;
  return null;
}
export function cast(r, k, x, z) {
  if (!r.started) return 'Deploy a bot first';
  if (r.done || !Object.hasOwn(P, k) || !r.powers[k]) return 'No charges left';
  if (!inside(x, z)) return 'Choose a point on the field';
  const { duration, radius, color, heal, damage } = r.powerStats[k];
  if (k === 'mend') {
    const targets = botsInRadius(r, x, z, radius).filter((u) => u.hp < r.unitStats[u.type].hp);
    if (!targets.length) return 'Aim at a wounded squad bot';
    for (const u of targets) u.hp = Math.min(r.unitStats[u.type].hp, u.hp + heal);
  } else if (k === 'surge') {
    const targets = structuresInRadius(r, x, z, radius);
    if (!targets.length) return 'Aim at a building or wall';
    for (const b of targets) damageStructure(r, b, damage);
    if (r.percent === 100) r.done = true;
  }
  r.powers[k]--;
  effect(r, k, x, z, duration, color, { radius });
  return null;
}

function botsInRadius(r, x, z, radius) {
  return r.units.filter((u) => u.hp > 0 && dist2(x, z, u.x, u.z) <= sq(radius));
}

function structuresInRadius(r, x, z, radius) {
  return [...board(r).byId.values()].filter((b) => boxDist2(x, z, b) <= sq(radius));
}

function freshRally(index) {
  return { charges: index >= 0 ? 2 : 0, target: null, remaining: 0 };
}
// The command sets a destination, not a free attack. Retain cooldowns and
// let each bot find a firing position with the ordinary wall breach costs.
function clearRoutes(r) {
  for (const u of r.units) {
    u.target = null;
    u.path = [];
  }
}
function redirect(r, target) {
  r.rally.target = target;
  r.rally.remaining = target == null ? 0 : 7;
  clearRoutes(r);
}
export function rally(r, x, z) {
  if (r.index < 0) return 'Rally is only available on raids';
  if (r.done || r.spent) return 'Raid finished';
  if (!r.started) return 'Deploy a bot first';
  const order = r.rally ?? freshRally(r.index);
  if (!order.charges) return 'No Rally charges left';
  const b = inside(x, z) && board(r).solid[tile(x, z)];
  if (!b || !b.hp || b.type === 'wall') return 'Choose a standing building';
  if (order.target === b.id) return 'Already targeting this building';
  r.rally = order;
  order.charges--;
  redirect(r, b.id);
  return null;
}

function damageStructure(r, b, amount) {
  if (b.hp <= 0 || trap(b) || decor(b)) return;
  b.hp = Math.max(0, b.hp - amount);
  if (b.hp === 0) {
    b.freeze = 0;
    effect(r, 'burst', centered(b, 'x'), centered(b, 'z'), 0.72, B[b.type].color, { radius: B[b.type].size });
    boards.delete(r);
    if (r.rally?.target === b.id) redirect(r, null);
    // A Breaker opening a new lane should help the whole rallied squad.
    else if (r.rally?.target != null && b.type === 'wall') clearRoutes(r);
    if (b.type !== 'wall') score(r);
  }
}

function score(r) {
  let total = 0,
    ruined = 0,
    core = false;
  for (const b of r.buildings)
    if (b.type !== 'wall' && !trap(b) && !decor(b)) {
      total++;
      if (!b.hp) {
        ruined++;
        if (b.type === 'core') core = true;
      }
    }
  r.percent = Math.floor((ruined * 100) / total);
  r.stars = Number(core) + Number(r.percent >= 50) + Number(r.percent === 100);
  if (r.index !== -1 && !r.friendly && !r.daily && r.stars) {
    const loot = levels[r.index].loot;
    const factor = (0.4 + r.stars / 5) * (r.best >= r.stars ? 0.65 : 1);
    for (const k of ['tokens', 'energy']) r.loot[k] = Math.round(loot[k] * factor);
  }
}

function walk(u, x, z, stride) {
  const dx = x - u.x,
    dz = z - u.z,
    d = Math.hypot(dx, dz);
  u.angle = Math.atan2(dx, dz);
  if (d <= stride) {
    u.x = x;
    u.z = z;
    return true;
  }
  u.x += (stride * dx) / d;
  u.z += (stride * dz) / d;
  return false;
}

function followRoute(r, u, b, stride) {
  if ((r.rulesVersion ?? 0) < 3) {
    const moving = u.path.length > 0;
    const next = moving ? u.path[0] : tile(u.x, u.z);
    const x = tileX(next) + 0.5 + (moving ? u.dx : 0),
      z = tileZ(next) + 0.5 + (moving ? u.dz : 0);
    if (walk(u, x, z, stride) && moving) u.path.shift();
    return;
  }
  const range2 = sq(r.unitStats[u.type].range);
  while (stride > 0 && boxDist2(u.x, u.z, b) > range2) {
    const next = u.path[0] ?? tile(u.x, u.z);
    // Lane offsets separate squads in transit. The final position has to
    // match the center used by the firing-cell search, especially for melee.
    const lane = u.path.length > 1;
    const x = tileX(next) + 0.5 + (lane ? u.dx : 0),
      z = tileZ(next) + 0.5 + (lane ? u.dz : 0);
    const distance = Math.hypot(x - u.x, z - u.z);
    if (distance > 1e-9 && !walk(u, x, z, stride)) break;
    if (!u.path.length) break;
    u.path.shift();
    stride -= distance;
  }
}

// Repairs and ordinary shots share a cooldown. Prioritize the lowest
// remaining health fraction so small bots can benefit alongside Tanks.
function repair(r, u, spec) {
  let ally = null;
  for (const candidate of r.units) {
    if (
      candidate === u ||
      candidate.hp <= 0 ||
      candidate.hp >= candidate.maxHp ||
      dist2(u.x, u.z, candidate.x, candidate.z) > sq(spec.healRange)
    )
      continue;
    if (!ally || candidate.hp / candidate.maxHp < ally.hp / ally.maxHp) ally = candidate;
  }
  if (!ally) return false;
  u.angle = Math.atan2(ally.x - u.x, ally.z - u.z);
  if (u.cool <= 0) {
    u.cool = spec.interval;
    ally.hp = Math.min(ally.maxHp, ally.hp + spec.heal);
    effect(r, 'heal', u.x, u.z, 0.45, spec.color, { tx: ally.x, tz: ally.z });
  }
  return true;
}

function chain(r, first, spec) {
  const struck = new Set([first]);
  let x = centered(first, 'x'),
    z = centered(first, 'z');
  for (const factor of [0.65, 0.4]) {
    let next = null,
      distance = sq(3.5);
    for (const b of board(r).byId.values()) {
      if (b.hp <= 0 || b.type === 'wall' || struck.has(b)) continue;
      const d = boxDist2(x, z, b);
      if (d <= distance) {
        next = b;
        distance = d;
      }
    }
    if (!next) return;
    struck.add(next);
    const tx = centered(next, 'x'),
      tz = centered(next, 'z');
    effect(r, 'arc', x, z, 0.24, spec.color, { tx, tz });
    damageStructure(r, next, Math.round(spec.damage * factor));
    x = tx;
    z = tz;
  }
}

function act(r, u, dt) {
  if (u.stun > 0) return;
  const grid = board(r),
    spec = r.unitStats[u.type];
  const boost = (u.boost > 0 ? 1.8 : 1) * (u.slow > 0 ? 0.55 : 1);
  u.cool = Math.max(0, u.cool - dt * boost);
  if (u.type === 'patch' && repair(r, u, spec)) return;
  if (!grid.byId.has(u.target)) {
    const focus = r.rally?.target;
    const picked =
      (focus != null && route(r, u, false, focus)) ||
      ((u.type === 'tank' || u.type === 'atlas' || u.type === 'glitch') &&
        grid.defenses.length &&
        route(r, u, true));
    if (!picked && !route(r, u, false)) return;
  }
  const b = grid.byId.get(u.target);
  if (boxDist2(u.x, u.z, b) > sq(spec.range)) {
    followRoute(r, u, b, spec.speed * dt * boost);
    return;
  }
  const tx = centered(b, 'x'),
    tz = centered(b, 'z');
  u.angle = Math.atan2(tx - u.x, tz - u.z);
  if (u.cool > 0) return;
  u.cool = spec.interval;
  const source = u.type,
    attack = { source, unit: u.id, tx, tz };
  if (source === 'arc') effect(r, 'arc', u.x, u.z, 0.24, spec.color, attack);
  else if (source === 'glitch') effect(r, 'glitch', u.x, u.z, 0.33, spec.color, attack);
  else if (spec.range > 1) effect(r, 'shot', u.x, u.z, 0.21, spec.color, attack);
  else effect(r, 'hit', 0.6 * u.x + 0.4 * tx, 0.6 * u.z + 0.4 * tz, 0.2, spec.color, { source, unit: u.id });
  const breaker = u.type === 'breaker';
  const damage = u.weaken > 0 ? Math.round(spec.damage / 2) : spec.damage;
  damageStructure(r, b, damage * (breaker && b.type === 'wall' ? 6 : 1));
  if (u.type === 'arc') chain(r, b, u.weaken > 0 ? { ...spec, damage } : spec);
  if (source === 'glitch' && defense(b) && b.hp > 0) {
    b.suppressed = Math.max(b.suppressed ?? 0, 0.8);
    b.freeze = Math.max(b.freeze, b.suppressed);
  }
  if (source === 'volt') u.hits = ((u.hits ?? 0) + 1) % 3;
  if (source === 'mortar' || (source === 'volt' && u.hits === 0)) {
    const radius = source === 'mortar' ? 1.85 : 1.6;
    effect(r, source, tx, tz, source === 'mortar' ? 0.55 : 0.45, spec.color, { source, unit: u.id, radius });
    for (const other of structuresInRadius(r, tx, tz, radius)) {
      if (other !== b) damageStructure(r, other, Math.round(damage * (source === 'mortar' ? 0.55 : 0.8)));
    }
  }
  if (breaker)
    for (const other of board(r).byId.values()) {
      if (b === other || !other.hp || boxDist2(tx, tz, other) > sq(1.55)) continue;
      damageStructure(r, other, Math.round(damage * (other.type === 'wall' ? 2 : 0.55)));
    }
}
function hurt(r, u, damage) {
  if (!u.hp) return;
  const dealt = u.shield > 0 ? Math.max(1, Math.round(damage * 0.35)) : damage;
  u.hp = Math.max(0, u.hp - dealt);
  if (!u.hp) effect(r, 'burst', u.x, u.z, 0.4, r.unitStats[u.type].color, { radius: 0.55 });
}

function springTraps(r) {
  if (!r.units.length) return;
  for (const b of board(r).traps) {
    if (b.triggered) continue;
    const x = centered(b, 'x'),
      z = centered(b, 'z');
    if (!r.units.some((u) => u.hp > 0 && dist2(x, z, u.x, u.z) <= sq(b.range))) continue;
    b.triggered = true;
    const radius = b.range + 0.8;
    effect(r, b.type, x, z, 0.65, B[b.type].color, { radius });
    for (const u of r.units) {
      if (!u.hp || dist2(x, z, u.x, u.z) > sq(radius)) continue;
      hurt(r, u, b.damage);
      if (b.type === 'snare') u.slow = Math.max(u.slow || 0, 3.5);
      if (b.type === 'cachetrap') u.stun = Math.max(u.stun || 0, 1.4);
      if (b.type === 'echo') u.weaken = Math.max(u.weaken || 0, 4.5);
    }
  }
}

// Repairs never resurrect a fallen target or undo destruction progress.
function relay(r, b, x, z) {
  let ally = null;
  for (const other of board(r).byId.values()) {
    if (
      other === b ||
      other.type === 'wall' ||
      other.hp >= other.maxHp ||
      boxDist2(x, z, other) > sq(b.range)
    )
      continue;
    if (!ally || other.hp / other.maxHp < ally.hp / ally.maxHp) ally = other;
  }
  b.target = ally?.id ?? null;
  if (!ally) return;
  b.cool = b.interval;
  ally.hp = Math.min(ally.maxHp, ally.hp + b.damage);
  effect(r, 'relay', x, z, 0.45, B.relay.color, { tx: centered(ally, 'x'), tz: centered(ally, 'z') });
}

function discharge(r, b, x, z, first) {
  const struck = new Set();
  let target = first;
  for (const scale of [1, 0.75, 0.5]) {
    if (!target) break;
    struck.add(target);
    effect(r, 'coil', x, z, 0.25, B.coil.color, { tx: target.x, tz: target.z });
    hurt(r, target, Math.round(b.damage * scale));
    x = target.x;
    z = target.z;
    target = null;
    let nearest = sq(2.8);
    for (const u of r.units) {
      if (!u.hp || struck.has(u)) continue;
      const d = dist2(x, z, u.x, u.z);
      if (d <= nearest) {
        nearest = d;
        target = u;
      }
    }
  }
}

function defend(r, b, dt) {
  const x = centered(b, 'x'),
    z = centered(b, 'z');
  const prism = b.type === 'prism';
  if (
    prism &&
    b.target != null &&
    (b.freeze > 0 ||
      !r.units.some((u) => u.id === b.target && u.hp > 0 && dist2(x, z, u.x, u.z) <= sq(b.range)))
  ) {
    b.target = null;
    b.ramp = 0;
  }
  if (b.freeze > 0) return;
  b.cool = Math.max(0, b.cool - dt);
  if (b.cool > 0) return;
  if (b.type === 'relay') return relay(r, b, x, z);
  let nearest = sq(b.range),
    victim = null;
  for (const u of r.units)
    if (u.hp > 0) {
      const d = dist2(x, z, u.x, u.z);
      if (d > sq(b.range)) continue;
      if (u.id === b.target) {
        victim = u;
        break;
      }
      if (d <= nearest) {
        nearest = d;
        victim = u;
      }
    }
  if (!victim) return;
  b.target = victim.id;
  b.cool = b.interval;
  if (b.type === 'coil') return discharge(r, b, x, z, victim);
  const tx = victim.x,
    tz = victim.z;
  if (prism) {
    b.ramp = Math.min(4, (b.ramp || 0) + 1);
    effect(r, 'prism', x, z, 0.35, B.prism.color, { tx, tz, ramp: b.ramp });
    hurt(r, victim, Math.round(b.damage * (1 + 0.5 * (b.ramp - 1))));
    return;
  }
  const frost = b.type === 'frost',
    radius = frost ? 1.7 : b.type === 'pulse' ? 1.5 : 0;
  effect(r, radius ? b.type : 'shot', x, z, radius ? 0.35 : 0.18, B[b.type].color, { tx, tz, radius });
  for (const u of r.units) {
    if (!u.hp || (u !== victim && !(radius && dist2(tx, tz, u.x, u.z) <= sq(radius)))) continue;
    hurt(r, u, b.damage);
    if (frost) u.slow = Math.max(u.slow || 0, 1.6);
  }
}

const tick = 1 / 30;
const expire = (duration) => Math.max(0, Math.round(duration / tick) - 1) * tick;
function simulate(r) {
  r.elapsed += tick;
  r.time = Math.max(0, (r.daily?.time ?? 90) - r.elapsed);
  if (r.daily && r.time < 1e-6) r.time = 0;
  while (r.wave.length && r.wave[0].time <= r.elapsed) {
    const { type, x, z } = r.wave.shift();
    insertUnit(r, type, x, z);
  }
  for (const u of r.units) {
    u.boost = u.reboot ?? 0;
    if (u.reboot > 0) u.reboot = expire(u.reboot);
    if (u.shield) u.shield = 0;
  }
  for (const b of board(r).defenses) {
    b.freeze = b.suppressed ?? 0;
    if (b.suppressed > 0) b.suppressed = expire(b.suppressed);
  }
  for (const f of r.fx) {
    if (f.type === 'boost') {
      for (const u of r.units)
        if (dist2(f.x, f.z, u.x, u.z) <= sq(f.radius)) u.boost = Math.max(u.boost, f.life - f.t);
    } else if (f.type === 'bastion') {
      for (const u of r.units) if (dist2(f.x, f.z, u.x, u.z) <= sq(f.radius)) u.shield = f.life - f.t;
    } else if (f.type === 'freeze') {
      for (const b of board(r).defenses)
        if (boxDist2(f.x, f.z, b) <= sq(f.radius)) b.freeze = Math.max(b.freeze, f.life - f.t);
    }
    f.t += tick;
  }
  r.fx = r.fx.filter((f) => f.t < f.life);
  springTraps(r);
  for (const u of r.units)
    if (u.hp > 0) {
      act(r, u, tick);
      if (u.stun > 0) u.stun = expire(u.stun);
      if (u.slow > 0) u.slow = expire(u.slow);
      if (u.weaken > 0) u.weaken = expire(u.weaken);
    }
  for (const b of board(r).defenses) defend(r, b, tick);
  r.units = r.units.filter((u) => u.hp > 0);
  if (r.percent === 100 || r.time < 1e-6 || (!r.wave.length && !r.units.length && !sumSpace(r.army)))
    r.done = true;
  if (r.rally?.target != null) {
    const ticksLeft = Math.round(r.rally.remaining / tick) - 1;
    if (r.done || ticksLeft <= 0) redirect(r, null);
    else r.rally.remaining = ticksLeft * tick;
  }
}
export function step(r, dtSeconds) {
  if (!r.started || r.done || !Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
  r.clock += dtSeconds;
  while (r.clock + 1e-10 >= tick && !r.done) {
    r.clock = Math.max(0, r.clock - tick);
    simulate(r);
  }
  if (r.done) r.clock = 0;
}
export function finish(g, r) {
  if (r.spent) return;
  r.done = r.spent = true;
  if (r.rally?.target != null) redirect(r, null);
  // Daily challenges borrow their squad and handle rewards separately.
  if (!r.started || r.index === -1 || r.daily || r.friendly) return;
  g.template = { ...r.seed };
  g.army = { ...r.army };
  if (r.stars > (g.stars[r.index] || 0)) g.stars[r.index] = r.stars;
  const caps = stats(g);
  for (const k of ['tokens', 'energy']) {
    const gain = Math.max(0, Math.min(r.loot[k], caps[k + 'Cap'] - g[k]));
    r.excess[k] = r.loot[k] - gain;
    r.loot[k] = gain;
    g[k] += gain;
  }
}

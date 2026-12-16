import { createGame, levels, P, startBattle, U } from './engine.js';

const dayMs = 86400000;
const rotationStart = Date.UTC(2026, 11, 15) / dayMs;
const originalRotationLength = 8;

const rotations = [
  {
    title: 'Overclock Window',
    index: 0,
    difficulty: 'Easy',
    time: 90,
    desc: 'Overclock lasts four seconds longer. Bring the whole squad through the same opening.',
    tip: 'Enter through the western gate. Deploy your Tank first, then Overclock the bots as they bunch up behind it.',
    army: { runner: 4, tank: 3, ranger: 4, breaker: 1 },
    powers: { boost: 2, freeze: 1 },
    strength: 1.2,
    powerDuration: { boost: 4 },
  },
  {
    title: 'Low-Precision Dash',
    index: 1,
    difficulty: 'Standard',
    time: 65,
    desc: 'Runners move 40% faster but have 25% less health. You have 65 seconds.',
    tip: 'Approach Cache Creek from the open east flank. Let the Tanks take fire before the quick Runners arrive.',
    army: { runner: 9, tank: 3, ranger: 3, breaker: 1 },
    powers: { boost: 2, freeze: 1 },
    strength: 1.35,
    units: { runner: { speed: 1.4, hp: 0.75 } },
  },
  {
    title: 'Long Context',
    index: 2,
    difficulty: 'Standard',
    time: 90,
    desc: 'Rangers can fire 35% farther. You have three charges of Deep Freeze.',
    tip: 'Support the Tanks from outside the southern wall. Freeze the Pulse Cannon once the front line approaches it.',
    army: { runner: 3, tank: 3, ranger: 6, breaker: 1 },
    powers: { boost: 1, freeze: 3 },
    strength: 1.5,
    units: { ranger: { range: 1.35 } },
  },
  {
    title: 'Batch Breach',
    index: 3,
    difficulty: 'Easy',
    time: 90,
    desc: 'Enemy Firewalls have 30% less health and Breakers deal 35% more damage.',
    tip: 'Send Breakers behind a Tank on the east bend. Follow them through the gap with ranged support.',
    army: { runner: 4, tank: 3, ranger: 4, breaker: 5 },
    powers: { boost: 2, freeze: 1 },
    strength: 1.45,
    units: { breaker: { damage: 1.35 } },
    wallHealth: 0.7,
  },
  {
    title: 'Mixture of Experts',
    index: 4,
    difficulty: 'Standard',
    time: 90,
    desc: 'Tanks have 35% more health. Breakers deal 30% more damage. The loan squad has no Runners.',
    tip: 'Start on one side of the valley and time your Freeze when the Pulse Cannon turns toward the lead Tank.',
    army: { runner: 0, tank: 4, ranger: 5, breaker: 4 },
    powers: { boost: 2, freeze: 2 },
    strength: 1.55,
    units: { tank: { hp: 1.35 }, breaker: { damage: 1.3 } },
  },
  {
    title: 'Cold Cache',
    index: 5,
    difficulty: 'Hard',
    time: 90,
    desc: 'Deep Freeze lasts three seconds longer. The squad has four charges and no Overclock.',
    tip: 'Enter through Loop Lake’s eastern opening. Save a Freeze for the inner ring so the Rangers can fire over it.',
    army: { runner: 3, tank: 2, ranger: 5, breaker: 1 },
    powers: { boost: 0, freeze: 4 },
    strength: 1.15,
    powerDuration: { freeze: 3 },
  },
  {
    title: 'Soft-Clock Siege',
    index: 6,
    difficulty: 'Standard',
    time: 90,
    desc: 'Enemy defenses deal 25% less damage. Loan Tanks and Breakers move 20% faster.',
    tip: 'Use the gaps in the southern wall to push your Breakers into the valley behind the Tanks.',
    army: { runner: 6, tank: 5, ranger: 5, breaker: 3 },
    powers: { boost: 2, freeze: 1 },
    strength: 1.6,
    units: { tank: { speed: 1.2 }, breaker: { speed: 1.2 } },
    defenseDamage: 0.75,
  },
  {
    title: 'Single-Pass Decode',
    index: 7,
    difficulty: 'Hard',
    time: 75,
    desc: 'Loan Rangers fire 25% more often. Enemy defenses deal full damage and you have 75 seconds.',
    tip: 'Attack the eastern pockets in sequence. Use both powers near the middle to keep your firing line moving.',
    army: { runner: 2, tank: 3, ranger: 5, breaker: 1 },
    powers: { boost: 2, freeze: 3 },
    strength: 1.15,
    units: { ranger: { interval: 0.8 } },
  },
  {
    title: 'Patch Relay',
    index: 8,
    difficulty: 'Standard',
    time: 90,
    desc: 'Patches fire and repair 25% more often. Keep them behind the front line.',
    tip: 'Send Tanks in from the west, then follow with Patches so they can repair damage from the outer towers.',
    army: { runner: 3, tank: 4, ranger: 7, breaker: 3, patch: 4 },
    powers: { boost: 1, freeze: 2 },
    strength: 1.55,
    units: { patch: { interval: 0.8 } },
  },
  {
    title: 'Arc Cascade',
    index: 9,
    difficulty: 'Standard',
    time: 90,
    desc: 'Arcs fire 25% more often. Send them toward tightly packed buildings to chain damage.',
    tip: 'Approach the garden from the east. Use Tanks to draw fire while the Arcs find targets close enough to chain.',
    army: { runner: 2, tank: 4, ranger: 3, breaker: 2, arc: 6 },
    powers: { boost: 1, freeze: 2 },
    strength: 1.75,
    units: { arc: { interval: 0.8 } },
  },
  {
    title: 'Redundant Circuit',
    index: 10,
    difficulty: 'Hard',
    time: 80,
    desc: 'You have two Overclocks and no Freeze. Enemy defenses deal 15% less damage.',
    tip: 'Enter from the west. Send Patches once the Tanks reach the first pocket and save some Arcs for the main line.',
    army: { tank: 5, ranger: 4, breaker: 3, patch: 4, arc: 5 },
    powers: { boost: 2 },
    strength: 1.75,
    defenseDamage: 0.85,
  },
  {
    title: 'Last Light',
    index: 11,
    difficulty: 'Hard',
    time: 90,
    desc: 'Firewalls have 20% less health. The loan squad has no Runners or Overclock.',
    tip: 'Lead with a Tank from the west. Open the ring with Breakers and use Freeze to cover the Arcs and Patches on their way in.',
    army: { tank: 5, ranger: 5, breaker: 5, patch: 3, arc: 5 },
    powers: { freeze: 3 },
    strength: 1.85,
    wallHealth: 0.8,
  },
];

export const dailyMissions = Object.freeze(rotations.map((preset) => preset.title));

function challenge(now, { legacy = false } = {}) {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid challenge date');
  // A saved date key already represents a local calendar day. ISO date-only
  // strings are parsed in UTC, so keep their civil date when retrying them.
  const savedKey = typeof now === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(now);
  const year = savedKey ? date.getUTCFullYear() : date.getFullYear();
  const month = savedKey ? date.getUTCMonth() : date.getMonth();
  const day = savedKey ? date.getUTCDate() : date.getDate();
  const localDay = new Date(0);
  localDay.setUTCFullYear(year, month, day);
  const offset = localDay.getTime() / dayMs - rotationStart;
  const rotation = legacy || offset <= 0 ? originalRotationLength : rotations.length;
  const preset = rotations[((offset % rotation) + rotation) % rotation];
  const key = `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (savedKey && now !== key) throw new RangeError('Invalid challenge date');
  return { key, preset, rotation };
}

function loanCounts(catalog, counts) {
  return Object.fromEntries(Object.keys(catalog).map((key) => [key, counts[key] ?? 0]));
}

function describe(key, rotation, { title, desc, tip, index, difficulty, time, army, powers, strength }) {
  return {
    key,
    rotation,
    title,
    desc,
    tip,
    index,
    map: levels[index].name,
    difficulty,
    time,
    army: loanCounts(U, army),
    powers: loanCounts(P, powers),
    strength,
  };
}

export function dailyInfo(now = Date.now(), options) {
  const { key, preset, rotation } = challenge(now, options);
  return describe(key, rotation, preset);
}

export function startDaily(now = Date.now(), options) {
  const { key, preset, rotation } = challenge(now, options);
  const daily = describe(key, rotation, preset);
  // Use a fresh base for baseline training stats, even on a late-campaign map.
  const practice = createGame(0);
  practice.captain = 'none';
  practice.army = { ...daily.army };
  if (daily.index > 0) practice.stars[daily.index - 1] = 1;

  // Loan squads and their time limits were tuned for these fixed layouts.
  const battle = startBattle(practice, daily.index, { legacy: options?.legacyBattle, loan: true });
  battle.daily = daily;
  battle.time = daily.time;
  battle.powers = { ...daily.powers };
  for (const [power, spec] of Object.entries(battle.powerStats)) {
    spec.charges = daily.powers[power];
    spec.duration += preset.powerDuration?.[power] ?? 0;
  }
  for (const [unit, spec] of Object.entries(battle.unitStats)) {
    const modifiers = preset.units?.[unit];
    spec.cost = 0;
    spec.hp = Math.round(spec.hp * daily.strength * (modifiers?.hp ?? 1));
    spec.damage = Math.round(spec.damage * daily.strength * (modifiers?.damage ?? 1));
    spec.speed *= modifiers?.speed ?? 1;
    spec.range *= modifiers?.range ?? 1;
    spec.interval *= modifiers?.interval ?? 1;
  }
  for (const b of battle.buildings) {
    if (b.type === 'wall' && preset.wallHealth) b.hp = b.maxHp = Math.round(b.maxHp * preset.wallHealth);
    if (b.damage && preset.defenseDamage) b.damage = Math.round(b.damage * preset.defenseDamage);
  }
  return battle;
}

const maxLevel = 5;

// Each upgrade specifies the Core level, campaign stars and price for the
// destination level.
const captains = {
  atlas: {
    stars: 1,
    upgrades: [
      [2, 4, 840, 320],
      [3, 12, 1500, 560],
      [5, 28, 2700, 1020],
      [7, 52, 4550, 1720],
    ],
  },
  iris: {
    stars: 8,
    upgrades: [
      [3, 12, 1100, 440],
      [4, 20, 1850, 720],
      [5, 33, 3100, 1240],
      [7, 56, 4900, 1900],
    ],
  },
  nova: {
    stars: 4,
    upgrades: [
      [2, 8, 980, 400],
      [3, 15, 1650, 650],
      [5, 30, 2850, 1120],
      [7, 54, 4700, 1820],
    ],
  },
  sage: {
    stars: 14,
    upgrades: [
      [3, 18, 1150, 475],
      [4, 24, 1950, 775],
      [5, 35, 3200, 1290],
      [7, 58, 5100, 1990],
    ],
  },
};

const commonGates = [
  [2, 4],
  [3, 10],
  [5, 25],
  [7, 50],
];
const troopCosts = [1, 1.8, 3.1, 5.2];
const troops = {
  runner: { foundry: 1, tokens: 520, energy: 190, gates: commonGates },
  tank: { foundry: 1, tokens: 720, energy: 300, gates: commonGates },
  ranger: { foundry: 1, tokens: 650, energy: 270, gates: commonGates },
  breaker: { foundry: 1, tokens: 620, energy: 240, gates: commonGates },
  patch: {
    foundry: 2,
    tokens: 820,
    energy: 340,
    gates: [
      [3, 10],
      [4, 18],
      [5, 30],
      [7, 53],
    ],
  },
  arc: {
    foundry: 3,
    tokens: 930,
    energy: 390,
    gates: [
      [4, 17],
      [5, 26],
      [6, 38],
      [7, 55],
    ],
  },
  volt: {
    foundry: 2,
    tokens: 790,
    energy: 315,
    gates: [
      [3, 9],
      [4, 17],
      [5, 29],
      [7, 52],
    ],
  },
  glitch: {
    foundry: 3,
    tokens: 900,
    energy: 380,
    gates: [
      [4, 16],
      [5, 25],
      [6, 37],
      [7, 54],
    ],
  },
  mortar: {
    foundry: 4,
    tokens: 1040,
    energy: 450,
    gates: [
      [4, 20],
      [5, 29],
      [6, 41],
      [7, 58],
    ],
  },
};

function campaignStars(g) {
  return Object.values(g.stars ?? {}).reduce(
    (total, value) => (Number.isInteger(value) && value > 0 ? total + Math.min(value, 3) : total),
    0,
  );
}

function tier(g, type) {
  return g.buildings?.find((b) => b.type === type)?.level ?? 0;
}

function levelOf(levels, key) {
  const value = levels?.[key];
  return Number.isInteger(value) ? Math.max(1, Math.min(value, maxLevel)) : 1;
}

export function getHero(g) {
  const stars = campaignStars(g);
  if (g.captain === 'none' || stars < captains.atlas.stars) return null;
  const key = Object.hasOwn(captains, g.captain) && stars >= captains[g.captain].stars ? g.captain : 'atlas';
  return { key, level: levelOf(g.heroLevels, key), ready: true };
}

export function getTroopLevel(g, key) {
  return Object.hasOwn(troops, key) ? levelOf(g.training, key) : 1;
}

function starRequirement(earned, required) {
  const more = required - earned;
  return more > 0 ? `Earn ${more} more campaign ${more === 1 ? 'star' : 'stars'}` : null;
}

export function equipHero(g, key) {
  if (key !== 'none') {
    if (!Object.hasOwn(captains, key)) return 'Choose a captain';
    const error = starRequirement(campaignStars(g), captains[key].stars);
    if (error) return error;
  }
  g.captain = key;
  return null;
}

export function skillInfo(g, key) {
  const hero = Object.hasOwn(captains, key) ? captains[key] : null;
  const troop = Object.hasOwn(troops, key) ? troops[key] : null;
  const level = hero ? levelOf(g.heroLevels, key) : getTroopLevel(g, key);
  const max = level === maxLevel;
  const requiredFoundry = troop?.foundry ?? 0;
  const stars = campaignStars(g);
  const core = tier(g, 'core');
  const foundry = tier(g, 'factory');
  const baseStars = hero?.stars ?? 0;
  const baseCore = Math.max(1, requiredFoundry - 1);
  const unlockError =
    !hero && !troop
      ? 'Choose a skill'
      : (starRequirement(stars, baseStars) ??
        (foundry < requiredFoundry ? `Requires Bot Foundry Lv. ${requiredFoundry}` : null));
  const info = {
    level,
    cost: { tokens: 0, energy: 0 },
    error: unlockError,
    requiredStars: baseStars,
    requiredCore: baseCore,
    requiredFoundry,
    max,
    unlocked: !unlockError,
  };
  if (unlockError) return info;
  if (max) return { ...info, error: 'Fully upgraded' };

  const next = level - 1;
  if (hero) {
    const [requiredCore, requiredStars, tokens, energy] = hero.upgrades[next];
    Object.assign(info, { requiredCore, requiredStars, cost: { tokens, energy } });
  } else {
    const [requiredCore, requiredStars] = troop.gates[next];
    const scale = troopCosts[next];
    const tokens = Math.round((troop.tokens * scale) / 10) * 10;
    const energy = Math.round((troop.energy * scale) / 10) * 10;
    Object.assign(info, { requiredCore, requiredStars, cost: { tokens, energy } });
  }

  info.error = starRequirement(stars, info.requiredStars);
  if (!info.error && core < info.requiredCore) info.error = `Requires Core Lv. ${info.requiredCore}`;
  if (!info.error && (g.tokens ?? 0) < info.cost.tokens)
    info.error = `Need ${info.cost.tokens - (g.tokens ?? 0)} more Tokens`;
  if (!info.error && (g.energy ?? 0) < info.cost.energy)
    info.error = `Need ${info.cost.energy - (g.energy ?? 0)} more Energy`;
  return info;
}

export function upgradeSkill(g, key) {
  const { level, cost, error } = skillInfo(g, key);
  if (error) return error;
  const track = Object.hasOwn(captains, key) ? 'heroLevels' : 'training';
  g[track] ??= {};
  g[track][key] = level + 1;
  g.tokens -= cost.tokens;
  g.energy -= cost.energy;
  return null;
}

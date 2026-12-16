import {
  B,
  H,
  SIZE,
  U,
  canPlace,
  info,
  limit,
  maxLevel,
  prepareBattleBuildings,
  startBattle,
  stats,
  unitInfo,
} from './engine.js';
import { chips, configure, equipped } from './chips.js';
import { getHero, skillInfo } from './heroes.js';

const SLOT_COUNT = 3;
const LEGACY_TYPES = [
  'core',
  'solar',
  'mine',
  'battery',
  'vault',
  'factory',
  'lab',
  'turret',
  'pulse',
  'wall',
];
// Keep these IDs stable even if the building catalog changes order.
const CHALLENGE_TYPES = [
  ...LEGACY_TYPES,
  'coil',
  'frost',
  'prism',
  'relay',
  'spark',
  'snare',
  'cachetrap',
  'echo',
  'orchard',
  'wind',
  'reactor',
  'silo',
  'capacitor',
  'archive',
  'beacon',
  'grove',
  'statue',
  'flag',
  'path',
  'pond',
];
const RECORD_BYTES = 4;
const MAX_RECORDS = SIZE * SIZE;
const TROOPS_ADDED_AFTER_PRESETS = new Set(['patch', 'arc', 'volt', 'glitch', 'mortar']);
const useSlot = (slot) => Number.isInteger(slot) && slot >= 0 && slot < SLOT_COUNT;
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function position({ id, type, x, z }) {
  return { id, type, x, z };
}

function legalPlacement(plan, entry) {
  return Object.hasOwn(B, entry.type) && canPlace(plan, entry.type, entry.x, entry.z);
}

function nearestPlacement(plan, entry) {
  let distance = Infinity;
  let nearest = null;
  for (let z = 0; z < SIZE; z++) {
    for (let x = 0; x < SIZE; x++) {
      const candidateDistance = (x - entry.x) ** 2 + (z - entry.z) ** 2;
      if (candidateDistance >= distance || !canPlace(plan, entry.type, x, z)) continue;
      nearest = { ...entry, x, z };
      distance = candidateDistance;
    }
  }
  return nearest;
}

export function storeLayout(game, slot) {
  if (!useSlot(slot)) return 'Choose a layout slot';
  (game.layouts ??= [])[slot] = game.buildings.map(position);
  return null;
}

export function restoreLayout(game, slot) {
  if (!useSlot(slot)) return 'Choose a layout slot';
  const preset = game.layouts?.[slot];
  if (preset == null) return 'This layout slot is empty';
  if (!Array.isArray(preset) || preset.length > MAX_RECORDS) return 'This layout could not be restored';

  // Reserve preset tiles first, then reserve every unobstructed extra before
  // finding replacement tiles for the extras that need to move.
  const current = new Map(game.buildings.map((b) => [b.id, b]));
  const seen = new Set();
  const plan = { buildings: [] };
  for (const saved of preset) {
    if (!isRecord(saved) || !isCount(saved.id) || seen.has(saved.id))
      return 'This layout could not be restored';
    seen.add(saved.id);
    const building = current.get(saved.id);
    if (!building) continue;
    if (building.type !== saved.type || !legalPlacement(plan, saved))
      return 'This layout could not be restored';
    plan.buildings.push(position(saved));
  }

  const conflicts = [];
  for (const building of game.buildings) {
    if (seen.has(building.id)) continue;
    if (legalPlacement(plan, building)) plan.buildings.push(position(building));
    else conflicts.push(building);
  }
  // Fit larger footprints first so a displaced wall cannot take their only opening.
  conflicts.sort((a, b) => B[b.type].size - B[a.type].size);
  for (const building of conflicts) {
    const best = nearestPlacement(plan, position(building));
    if (!best) return `No room to move ${B[building.type].name}`;
    plan.buildings.push(best);
  }

  for (const { id, x, z } of plan.buildings) Object.assign(current.get(id), { x, z });
  return null;
}

export function storeSquad(game, slot) {
  if (!useSlot(slot)) return 'Choose a squad slot';
  (game.squads ??= [])[slot] = {
    army: Object.fromEntries(Object.keys(U).map((type) => [type, game.army[type] ?? 0])),
    chip: equipped(game),
    captain: getHero(game)?.key ?? 'none',
  };
  return null;
}

export function squadQuote(game, slot) {
  if (!useSlot(slot)) return { cost: 0, error: 'Choose a squad slot' };
  const preset = game.squads?.[slot];
  if (preset == null) return { cost: 0, error: 'This squad slot is empty' };
  if (!isRecord(preset.army) || !Object.hasOwn(chips, preset.chip)) {
    return { cost: 0, error: 'This squad could not be restored' };
  }
  const current = stats(game);
  if (current.stars < chips[preset.chip].gate) return { cost: 0, error: 'This chip is still locked' };
  if (
    preset.captain !== undefined &&
    preset.captain !== 'none' &&
    (!Object.hasOwn(H, preset.captain) || !skillInfo(game, preset.captain).unlocked)
  ) {
    return { cost: 0, error: 'This captain is still locked' };
  }

  let space = 0;
  let cost = 0;
  for (const type of Object.keys(U)) {
    const quantity =
      preset.army[type] === undefined && TROOPS_ADDED_AFTER_PRESETS.has(type) ? 0 : preset.army[type];
    if (!isCount(quantity)) return { cost: 0, error: 'This squad could not be restored' };
    const unit = unitInfo(game, type);
    if (quantity && !unit.unlocked) return { cost: 0, error: `${unit.name} is still locked` };
    space += quantity * unit.space;
    cost += (quantity - (game.army[type] ?? 0)) * unit.cost;
  }
  if (space > current.spaceCap) return { cost: 0, error: 'Not enough squad space' };
  if (cost > game.energy) return { cost, error: `Need ${cost - game.energy} more energy` };
  const refundRoom = Math.max(0, current.energyCap - game.energy);
  const minimumCost = refundRoom ? -refundRoom : 0;
  return { cost: Math.max(minimumCost, cost), error: null };
}

export function restoreSquad(game, slot) {
  const { cost, error } = squadQuote(game, slot);
  if (error) return error;
  const { army, chip, captain } = game.squads[slot];
  game.energy -= cost;
  game.army = Object.fromEntries(Object.keys(U).map((type) => [type, army[type] ?? 0]));
  game.chip = chip;
  if (captain !== undefined) game.captain = captain;
  return null;
}

function validVillage(buildings, types) {
  if (!Array.isArray(buildings) || !buildings.length || buildings.length > MAX_RECORDS) return false;
  const plan = { buildings: [] };
  for (const b of buildings) {
    if (
      !isRecord(b) ||
      !types.includes(b.type) ||
      !isCount(b.level) ||
      b.level < 1 ||
      !legalPlacement(plan, b)
    )
      return false;
    plan.buildings.push(b);
  }
  const cores = buildings.filter(({ type }) => type === 'core');
  if (cores.length !== 1 || !buildings.every((b) => b.level <= maxLevel(plan, b))) return false;

  const quantities = Object.fromEntries(types.map((type) => [type, 0]));
  for (const { type } of buildings) quantities[type]++;
  return types.every((type) => quantities[type] <= limit(plan, type));
}

function toBase64Url(binary) {
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function exportChallenge(game) {
  if (!validVillage(game.buildings, CHALLENGE_TYPES)) return '';
  let binary = '';
  for (const { type, x, z, level } of game.buildings) {
    binary += String.fromCharCode(CHALLENGE_TYPES.indexOf(type), x, z, level);
  }
  return 'TW2.' + toBase64Url(binary);
}

function decodeVillage(code) {
  const maxLength = 4 + Math.ceil((MAX_RECORDS * RECORD_BYTES * 4) / 3);
  if (typeof code !== 'string' || code.length > maxLength + 100) return null;
  const value = code.trim();
  if (value.length > maxLength) return null;
  const match = /^TW([12])\.([A-Za-z0-9_-]+)$/.exec(value);
  if (!match) return null;
  const [, version, encoded] = match;
  const types = version === '1' ? LEGACY_TYPES : CHALLENGE_TYPES;
  try {
    const binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
    if (binary.length % RECORD_BYTES || toBase64Url(binary) !== encoded) return null;
    const buildings = [];
    for (let offset = 0; offset < binary.length; offset += RECORD_BYTES) {
      buildings.push({
        type: types[binary.charCodeAt(offset)],
        x: binary.charCodeAt(offset + 1),
        z: binary.charCodeAt(offset + 2),
        level: binary.charCodeAt(offset + 3),
      });
    }
    return validVillage(buildings, types) ? buildings : null;
  } catch {
    return null;
  }
}

export function importChallenge(game, code, { legacy = false } = {}) {
  const layout = decodeVillage(code);
  if (!layout)
    return { battle: null, error: 'This challenge code is invalid or from an unsupported version' };
  const battle = startBattle(game, 0, { legacy });
  battle.buildings = prepareBattleBuildings(
    layout.map((b, index) => {
      const { hp } = info(game, b.type, b.level);
      return { ...b, id: index + 1, hp, maxHp: hp, stored: 0 };
    }),
  );
  battle.friendly = true;
  battle.best = 0;
  configure(game, battle);
  return { battle, error: null };
}

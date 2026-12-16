import { jobFor } from './construction.js';
import { canPlace, info, maxLevel, upgrade } from './engine.js';

const missing = 'Select a connected row of walls';

// A corner belongs to both runs. Follow only the requested axis, stopping
// at the first gap in each direction, regardless of construction order.
function run(g, id, axis) {
  if (axis !== 'x' && axis !== 'z') return [];
  const anchor = g.buildings.find((b) => b.id === id && b.type === 'wall');
  if (!anchor) return [];
  const cross = axis === 'x' ? 'z' : 'x';
  const line = new Map();
  for (const b of g.buildings) {
    if (b.type === 'wall' && b[cross] === anchor[cross]) line.set(b[axis], b);
  }
  let first = anchor[axis];
  while (line.has(first - 1)) first--;
  const tiles = [];
  for (let i = first; line.has(i); i++) tiles.push(line.get(i));
  return tiles.length >= 2 ? tiles : [];
}

export function rows(g, id) {
  const result = [];
  for (const axis of ['x', 'z']) {
    const tiles = run(g, id, axis);
    if (!tiles.length) continue;
    const cost = { tokens: 0, energy: 0 };
    let count = 0;
    for (const b of tiles) {
      if (jobFor(g, b.id) || b.level >= maxLevel(g, b)) continue;
      const next = info(g, 'wall', b.level + 1).cost;
      cost.tokens += next.tokens;
      cost.energy += next.energy;
      count++;
    }
    result.push({ axis, tiles, cost, count });
  }
  return result.sort((a, b) => b.tiles.length - a.tiles.length);
}

export function upgradeRow(g, id, axis) {
  const row = rows(g, id).find((r) => r.axis === axis);
  if (!row) return missing;
  if (!row.count) return 'No upgrades available for this row';
  // Stage the normal single-wall upgrades so a failure on the final
  // segment leaves the live wallet and every earlier segment untouched.
  const staged = { ...g, buildings: g.buildings.map((b) => ({ ...b })) };
  for (const b of row.tiles) {
    if (jobFor(g, b.id) || b.level >= maxLevel(g, b)) continue;
    const error = upgrade(staged, b.id);
    if (error) return error;
  }
  g.tokens = staged.tokens;
  g.energy = staged.energy;
  for (const b of row.tiles)
    Object.assign(
      b,
      staged.buildings.find((v) => v.id === b.id),
    );
  return null;
}

export function planRow(g, id, axis, x, z) {
  const row = run(g, id, axis);
  if (!row.length) return { tiles: [], error: missing };
  if (!Number.isInteger(x) || !Number.isInteger(z)) return { tiles: [], error: 'Choose a grid tile' };
  const anchor = row.find((b) => b.id === id);
  const dx = x - anchor.x,
    dz = z - anchor.z;
  const tiles = row.map((b) => ({ ...b, x: b.x + dx, z: b.z + dz }));
  const moving = new Set(row);
  const fixed = { buildings: g.buildings.filter((b) => !moving.has(b)) };
  const valid = tiles.every((b) => canPlace(fixed, 'wall', b.x, b.z));
  return { tiles, error: valid ? null : 'Keep the entire row on clear ground inside the grid' };
}

export function moveRow(g, id, axis, x, z) {
  const { tiles, error } = planRow(g, id, axis, x, z);
  if (error) return error;
  for (const tile of tiles) {
    const b = g.buildings.find((v) => v.id === tile.id);
    b.x = tile.x;
    b.z = tile.z;
  }
  return null;
}

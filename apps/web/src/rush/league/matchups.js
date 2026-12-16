// Replay snapshots retain the world coordinates but not the original row.
export function isDefender(o, field) {
  if (o.type !== 'wall') return false;
  if (o.at < 185) return o.x === 0;
  let h = Math.imul(Math.round(o.at * 1000) + (field ? 187 : 0), 0x45d9f3b);
  h = (h ^ (h >>> 16)) >>> 0;
  // Keep a static obstacle on one side of some two-lane closures.
  return (h + (o.x < 0 ? 5 : o.x > 0 ? 8 : 0)) % 10 < 6;
}

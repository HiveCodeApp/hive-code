import { advance, upgrade } from './engine.js';

// A local stack of edits between economy transactions. Never rewind IDs,
// progression or the clock, even when restoring a recycled producer.
export function editor(g) {
  const stack = [];
  const clear = () => {
    stack.length = 0;
  };
  function available() {
    const top = stack.at(-1);
    if (top && (top.tokens !== g.tokens || top.energy !== g.energy || top.army !== JSON.stringify(g.army)))
      clear();
    return stack.at(-1)?.label;
  }
  function run(label, op) {
    available();
    advance(g);
    const before = {
      buildings: g.buildings.map((b) => ({ ...b })),
      tokens: g.tokens,
      energy: g.energy,
      last: g.last,
    };
    const error = op();
    if (error) return error;
    stack.push({ label, before, tokens: g.tokens, energy: g.energy, army: JSON.stringify(g.army) });
    if (stack.length > 16) stack.shift();
    return null;
  }
  function undo() {
    const label = available();
    if (!label) return null;
    const now = g.last;
    Object.assign(g, stack.pop().before);
    advance(g, Math.max(now, Date.now()));
    return label;
  }
  return { run, undo, available, clear };
}

export function upgradeGroup(g, buildings) {
  const copy = { ...g, buildings: g.buildings.map((b) => ({ ...b })) };
  for (const b of buildings) {
    const err = upgrade(copy, b.id);
    if (err) return err;
  }
  for (const b of buildings)
    Object.assign(
      b,
      copy.buildings.find((t) => t.id === b.id),
    );
  g.tokens = copy.tokens;
  g.energy = copy.energy;
  return null;
}

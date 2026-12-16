// Chips are owned by star progress. A deployed squad carries a snapshot, so
// resuming an in-flight raid never applies a multiplier twice.
export const chips = {
  native: {
    name: 'Baseline',
    gate: 0,
    color: '#53dda5',
    mark: 'M21 32 29 40 44 23',
    desc: 'Standard bot stats. No trade-offs.',
  },
  int4: {
    name: 'Quantizer',
    gate: 1,
    color: '#ffbd43',
    mark: 'M30 20H39L32 30H40L26 45 30 34H23Z',
    desc: 'All bots move 30% faster but have 10% less health. Great for long approaches.',
  },
  moe: {
    name: 'Expert Router',
    gate: 5,
    color: '#ba88ff',
    mark: 'M32 44V34L22 26V20M32 34 42 26V20M32 34V20',
    desc: 'Tanks gain 25% health and Breakers deal 35% more damage. Runners deal 15% less.',
  },
  window: {
    name: 'Long Context',
    gate: 10,
    color: '#57ddff',
    mark: 'M25 22H21V42H25M39 22H43V42H39M28 32H36M32 28V36',
    desc: 'Rangers gain 1 tile of range, but take 15% longer between shots. Reach over deep walls.',
  },
};
export function equipped(g) {
  const k = g.chip;
  return Object.hasOwn(chips, k) && Object.values(g.stars).reduce((a, b) => a + b, 0) >= chips[k].gate
    ? k
    : 'native';
}
export function applyChip(k, bot) {
  const u = { ...bot };
  if (k === 'int4') {
    u.speed *= 1.3;
    u.hp = Math.round(u.hp * 0.9);
  }
  if (k === 'moe') {
    if (u.name === 'Tank') u.hp = Math.round(u.hp * 1.25);
    if (u.name === 'Breaker') u.damage = Math.round(u.damage * 1.35);
    if (u.name === 'Runner') u.damage = Math.round(u.damage * 0.85);
  }
  if (k === 'window' && u.name === 'Ranger') {
    u.range += 1;
    u.interval *= 1.15;
  }
  return u;
}
export function configure(g, r) {
  if (!r || r.index < 0 || r.chip) return;
  r.chip = equipped(g);
  for (const k in r.unitStats) r.unitStats[k] = applyChip(r.chip, r.unitStats[k]);
}
export function chipIcon(k) {
  const { color, mark } = chips[k];
  let pins = '';
  for (let n = 0; n < 4; n++) {
    pins +=
      '<g transform="rotate(' +
      n * 90 +
      ' 32 32)">' +
      [19, 27, 35, 43]
        .map(
          (x) => '<rect x="' + x + '" y="2" width="5" height="14" fill="#ffc857" rx="2" stroke-width="1.8"/>',
        )
        .join('') +
      '</g>';
  }
  return `<svg class="i chip" viewBox="0 0 64 64" aria-hidden="true" stroke="#142b37" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${pins}
 <rect x="9" y="10" width="46" height="47" rx="9" fill="#283b51"/>
 <rect x="9" y="7" width="46" height="46" rx="9" fill="${color}"/>
 <path fill="#fff" opacity=".55" stroke="none" d="M12 25V15Q12 10 18 10H45L34 14H17Z"/>
 <rect x="15" y="15" width="34" height="33" rx="6" fill="#1b3848"/>
 <path d="${mark}" fill="${k === 'int4' ? color : 'none'}" stroke="${color}" stroke-width="3.7"/>
 <circle cx="49" cy="12" r="2.1" fill="#fff" stroke="none"/></svg>`;
}

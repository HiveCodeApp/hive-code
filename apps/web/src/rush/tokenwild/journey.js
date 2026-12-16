// One ledger for campaign mastery, daily scores and defense medals.
// Only score increases give supply rewards. No streak resets or return timers.
import { stats, finish, levels } from './engine.js';
import { trials, trialResult, isScoredStructure } from './trials.js';

export const ranks = [
  ['rookie', 'Rookie', 0],
  ['sprout', 'Sprout', 3],
  ['copper', 'Copper', 9],
  ['prism', 'Prism', 19],
  ['aurora', 'Aurora', 34],
  ['nova', 'Nova', 50],
  ['comet', 'Comet', 70],
  ['quasar', 'Quasar', 90],
  ['zenith', 'Zenith', 128],
];
const used = (r, k) => (r.seed[k] || 0) - (r.army[k] || 0);
const originalBots = ['runner', 'tank', 'ranger', 'breaker'];
const ruined = (r, type) => r.buildings.filter((b) => b.type === type && !b.hp).length;
const casts = (r, k) => r.powerStats[k].charges - r.powers[k];
export const feats = [
  ['Call the shots', 'Rally on the Model Core.', (r) => r.coreOrder],
  ['Pincer move', 'Deploy at two points at least 7 tiles apart.', (r) => r.flanked],
  ['Cool heads', 'Freeze a Pulse Cannon.', (r) => r.frozePulse],
  ['Lightweight', 'Deploy at most one Tank.', (r) => used(r, 'tank') <= 1],
  [
    'Spare battery',
    'Keep at least one Overclock and one Deep Freeze charge.',
    (r) => r.powers.freeze && r.powers.boost,
  ],
  [
    'Through the glass',
    'Deploy at least one Ranger and no Breakers.',
    (r) => used(r, 'ranger') && !used(r, 'breaker'),
  ],
  [
    'Second front',
    'Use both Rally charges and deploy at two points at least 7 tiles apart.',
    (r) => !r.rally.charges && r.flanked,
  ],
  [
    'All hands',
    'Deploy a Runner, Tank, Ranger and Breaker and cast both powers.',
    (r) => originalBots.every((k) => used(r, k)) && casts(r, 'boost') && casts(r, 'freeze'),
  ],
  [
    'Open source',
    'Deploy a Breaker and destroy at least two Firewall tiles.',
    (r) => used(r, 'breaker') && r.buildings.filter((b) => b.type === 'wall' && !b.hp).length >= 2,
  ],
  ['Hot run', 'Win without Deep Freeze.', (r) => !casts(r, 'freeze')],
  [
    'Edge inference',
    'Leave at least three bots in reserve.',
    (r) => Object.values(r.army).reduce((a, b) => a + b, 0) >= 3,
  ],
  [
    'Final signal',
    'Earn all three stars after calling Rally on the Core.',
    (r) => r.stars === 3 && r.coreOrder,
  ],
  [
    'Field repair',
    'Deploy a Patch and at least two Tanks.',
    (r) => used(r, 'patch') > 0 && used(r, 'tank') >= 2,
  ],
  [
    'Current loop',
    'Deploy at least two Arcs and destroy at least four Beam Towers.',
    (r) => used(r, 'arc') >= 2 && ruined(r, 'turret') >= 4,
  ],
  [
    'Open channel',
    'Deploy a Breaker, destroy at least six Firewall tiles, and Rally on the Core.',
    (r) => used(r, 'breaker') > 0 && ruined(r, 'wall') >= 6 && r.coreOrder,
  ],
  [
    'Split prism',
    'Deploy from two distant points and cast Overclock and Deep Freeze.',
    (r) => r.flanked && casts(r, 'boost') && casts(r, 'freeze'),
  ],
  [
    'Two ends',
    'Deploy at two points at least 7 tiles apart and use both Rally charges.',
    (r) => r.flanked && !r.rally.charges,
  ],
  [
    'Stay online',
    'Deploy a Patch and an Arc and win without using Deep Freeze.',
    (r) => used(r, 'patch') > 0 && used(r, 'arc') > 0 && !casts(r, 'freeze'),
  ],
  [
    'Bastion breach',
    'Use a Hero ultimate and destroy eight Firewall tiles.',
    (r) => r.hero?.ready === false && ruined(r, 'wall') >= 8,
  ],
  [
    'Prime directive',
    'Earn three stars after using a Hero ultimate and Rallying on the Core.',
    (r) => r.stars === 3 && r.hero?.ready === false && r.coreOrder,
  ],
  [
    'Garden landing',
    'Deploy a Ranger and destroy both the Frost Tower and Chain Coil.',
    (r) => used(r, 'ranger') > 0 && ruined(r, 'frost') && ruined(r, 'coil'),
  ],
  [
    'Beacon sweep',
    'Deploy from two distant points and destroy the Repair Relay.',
    (r) => r.flanked && ruined(r, 'relay'),
  ],
  [
    'Records recovered',
    'Destroy both Data Archives and Rally on the Model Core.',
    (r) => ruined(r, 'archive') >= 2 && r.coreOrder,
  ],
  [
    'Causeway split',
    'Deploy from two distant points and destroy both Repair Relays.',
    (r) => r.flanked && ruined(r, 'relay') >= 2,
  ],
  [
    'Production halt',
    'Destroy all three Thermal Reactors and keep an Overclock charge.',
    (r) => ruined(r, 'reactor') >= 3 && r.powers.boost > 0,
  ],
  [
    'Cold stack',
    'Cast Deep Freeze and destroy both Prism Beams.',
    (r) => casts(r, 'freeze') && ruined(r, 'prism') >= 2,
  ],
  [
    'Bank crossing',
    'Deploy a Patch and an Arc and destroy both Repair Relays.',
    (r) => used(r, 'patch') && used(r, 'arc') && ruined(r, 'relay') >= 2,
  ],
  [
    'Furnace breach',
    'Deploy a Breaker, destroy six Firewall tiles and Rally on the Core.',
    (r) => used(r, 'breaker') && ruined(r, 'wall') >= 6 && r.coreOrder,
  ],
  [
    'Forecast clear',
    'Destroy all three Frost Towers and keep a Deep Freeze charge.',
    (r) => ruined(r, 'frost') >= 3 && r.powers.freeze > 0,
  ],
  [
    'Gate detail',
    'Deploy at least two Tanks and use both Rally charges.',
    (r) => used(r, 'tank') >= 2 && !r.rally.charges,
  ],
  [
    'Spires dark',
    'Destroy both Prism Beams after using a Hero ultimate.',
    (r) => ruined(r, 'prism') >= 2 && r.hero?.ready === false,
  ],
  [
    'First light',
    'Earn three stars after deploying from two distant points and using a Hero ultimate.',
    (r) => r.stars === 3 && r.flanked && r.hero?.ready === false,
  ],
];
export function initJourney(g) {
  g.log ??= { trials: {}, days: {}, raids: {}, reserve: { tokens: 0, energy: 0 }, lifetime: 0 };
  g.log.missions ??= {};
  return g.log;
}
const total = (values) => values.reduce((a, b) => a + b, 0);
export function progress(g) {
  const log = initJourney(g);
  const campaign = stats(g).stars,
    seals = Object.values(log.raids).filter((a) => a.seal).length;
  const medals = total(Object.values(log.trials).map((a) => a.score));
  const points = campaign + medals + seals + log.lifetime;
  const rank = ranks.filter((a) => a[2] <= points).length - 1;
  return {
    rank,
    points,
    seals,
    medals,
    campaign,
    daily: log.lifetime,
    portrait: ranks.find(([k, , n]) => k === log.portrait && n <= points)?.[0] || ranks[rank][0],
  };
}
export function claim(g) {
  const { reserve } = initJourney(g),
    caps = stats(g),
    gain = {};
  for (const k of ['tokens', 'energy']) {
    gain[k] = Math.min(reserve[k], Math.max(0, caps[k + 'Cap'] - g[k]));
    g[k] += gain[k];
    reserve[k] -= gain[k];
  }
  return gain;
}
export function noteDrop(r, x, z) {
  if (r.daily || r.index < 0) return;
  r.entries ??= [];
  if (r.entries.some(([a, b]) => Math.hypot(a - x, b - z) >= 7)) r.flanked = true;
  r.entries.push([x, z]);
}
export function observe(r) {
  if (r.index < 0) {
    if (!r.breach) {
      const lost = r.buildings.find((b) => b.hp <= 0 && isScoredStructure(b));
      if (lost) r.breach = { type: lost.type, second: Math.ceil(r.elapsed) };
    }
  } else if (!r.frozePulse) r.frozePulse = r.buildings.some((b) => b.type === 'pulse' && b.freeze > 0);
}
export function record(g, r) {
  if (r.spent || !r.started || r.replay || r.friendly) return null;
  const log = initJourney(g),
    old = progress(g);
  const trial = trials[r.trialIndex],
    drill = r.index < 0,
    day = r.daily;
  const defense = trial ? trialResult(r) : null;
  const score = drill
    ? (defense?.medals ?? Number(r.buildings.find((b) => b.type === 'core').hp > 0))
    : r.stars;
  const table = day ? log.days : trial ? log.trials : drill ? null : log.raids;
  const key = day ? day.key : trial ? r.trialIndex : r.index;
  const prev = table?.[key] || { score: 0 };
  const delta = Math.max(
    0,
    score - (table === log.raids ? Math.max(prev.score, g.stars[key] || 0) : prev.score),
  );
  const seal = !!(table === log.raids && !prev.seal && score >= 2 && feats[key][2](r));
  const seconds = Math.max(0.1, Math.round(r.elapsed * 10) / 10);
  const faster = score > 0 && score === prev.score && seconds < prev.seconds && !drill;
  const best = score > prev.score || faster;
  if (table) {
    table[key] = {
      score: Math.max(score, prev.score),
      seconds: best ? seconds : prev.seconds,
      seal: !!(seal || prev.seal),
    };
  }
  if (day) {
    log.missions[day.title] = Math.max(score, log.missions[day.title] || 0);
    log.lifetime = total(Object.values(log.missions));
  }
  const bonus = day ? delta * 100 : trial ? delta * 80 : seal ? 150 : 0;
  const supply = { tokens: bonus, energy: Math.round(bonus * 0.5) };
  log.reserve.tokens += supply.tokens;
  log.reserve.energy += supply.energy;
  finish(g, r);
  const now = progress(g);
  return {
    score,
    delta,
    day,
    trial,
    defense,
    drill,
    seal,
    supply,
    seconds,
    faster,
    previous: prev,
    now,
    old,
    won: score > 0,
  };
}
export function advise(r) {
  const standing = (k) => r.buildings.filter((b) => b.type === k && b.hp > 0).length;
  if (r.index < 0)
    return trials[r.trialIndex]?.tip || 'Move a tower closer to the first building lost, then test again.';
  if (r.stars === 3) return 'Full clear. Try beating your time with a different entry.';
  if (standing('core') && r.rally?.charges)
    return 'Your squad left the Core standing. Rally on it to secure a star.';
  if (standing('pulse') && r.powers.freeze)
    return 'A Pulse Cannon survived. Freeze it before your bots bunch up.';
  if (r.percent >= 50 && standing('core'))
    return 'Half the base fell. Use a Breaker to open a shorter path to the Core.';
  if (r.army.ranger > 0)
    return 'You had Rangers in reserve. Send them behind the first Tank to shoot over walls.';
  if (r.powers.boost > 0) return 'Try Overclock where your squad reaches the first tower.';
  if (r.stars === 2) return 'Send a second group to sweep up the remaining buildings.';
  return r.daily?.tip || levels[r.index].desc;
}

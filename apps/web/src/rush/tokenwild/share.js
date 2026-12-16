import * as E from './engine.js';
import { configure } from './chips.js';
import { startDaily } from './daily.js';
import { exportChallenge, importChallenge } from './workshop.js';
import { beginLog, logAction, saveReplay, validReplay, loadReplay } from './replay.js';

// Both formats carry only numbers and a map index, calendar date or
// canonical workshop village code. Keep the original order IDs fixed.
const legacyUnits = ['runner', 'tank', 'ranger', 'breaker'];
const secondUnits = [...legacyUnits, 'patch', 'arc'];
const units = [...secondUnits, 'volt', 'glitch', 'mortar'];
const chips = ['native', 'int4', 'moe', 'window'];
const captains = ['none', 'atlas', 'iris', 'nova', 'sage'];
const legacyOrders = [
  ...legacyUnits.map((k) => ['deploy', k]),
  ['cast', 'boost'],
  ['cast', 'freeze'],
  ['rally', 'rally'],
];
const secondOrders = [
  ...legacyOrders,
  ['deploy', 'patch'],
  ['deploy', 'arc'],
  ['ultimate', 'atlas'],
  ['ultimate', 'iris'],
];
const orders = [
  ...secondOrders,
  ['deploy', 'volt'],
  ['deploy', 'glitch'],
  ['deploy', 'mortar'],
  ['ultimate', 'nova'],
  ['ultimate', 'sage'],
  ['cast', 'mend'],
  ['cast', 'surge'],
];
const hz = 30,
  maxLength = 16000;
const uint = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const coord = (n) => Number.isFinite(n) && n >= 0 && n < E.SIZE;
const tuple = (a, length) => Array.isArray(a) && a.length === length;

// Detect transcription errors. The checksum is not proof of authenticity.
function checksum(body) {
  let hash = 2166136261;
  for (let i = 0; i < body.length; i++) hash = Math.imul(hash ^ body.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}
function encode(data, version) {
  const body = btoa(JSON.stringify(data)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return 'TWR' + version + '.' + body + '.' + checksum(body);
}

function loadout(s, roster) {
  const g = E.createGame(0);
  const lab = g.buildings.find((b) => b.type === 'lab');
  let labLevel = s.labLevel;
  if (labLevel == null) {
    // v1 recordings stored the Lab-scaled damage, before troop training.
    for (lab.level = 1; lab.level <= 6; lab.level++) {
      if (E.unitInfo(g, 'ranger').damage === s.unitStats.ranger.damage) {
        labLevel = lab.level;
        break;
      }
    }
  }
  const squad = roster.map((k) => s.army[k] ?? 0);
  const space = squad.reduce((sum, n, i) => sum + n * E.U[roster[i]].space, 0);
  const factory =
    s.factoryLevel ?? [1, 2, 3, 4, 5, 6, 7, 8].find((level) => space <= E.info(g, 'factory', level).capacity);
  if (!labLevel || !factory) return null;
  return [
    labLevel,
    factory,
    chips.indexOf(s.chip ?? 'native'),
    captains.indexOf(s.hero?.key ?? 'none'),
    s.hero?.level ?? 0,
    ...squad,
    ...roster.map((k) => s.training?.[k] ?? 1),
  ];
}

export function exportRun(g, slot = 0) {
  try {
    if (!uint(slot, 2)) return '';
    const record = g.replays?.[slot];
    if (!validReplay(record) || record.index < 0) return '';
    const { initial: s, events, elapsed, stars, percent, coreHeld } = record;
    let map = s.index;
    if (s.friendly) {
      const buildings = s.buildings.map(([, type, x, z, level]) => ({ type, x, z, level }));
      map = exportChallenge({ buildings });
      if (!map) return '';
    } else if (s.daily) map = s.daily.key;
    const commands = events.map(([tick, kind, key, x, z]) => [
      tick,
      orders.findIndex(([op, k]) => kind === op && key === k),
      x,
      z,
    ]);
    const version = record.version < 3 ? 2 : 3;
    const code = encode(
      [
        map,
        s.daily ? [s.daily.rotation ?? 8] : loadout(s, version === 2 ? secondUnits : units),
        Math.round(elapsed * hz),
        stars,
        percent,
        +coreHeld,
        commands,
      ],
      version,
    );
    // Older recordings may use a map or ruleset that has since changed.
    return importRun(code) ? code : '';
  } catch {
    return '';
  }
}

function opening(g, map, squad, version) {
  if (typeof map === 'string' && /^\d{4}-\d\d-\d\d$/.test(map)) {
    if (version === 1) return tuple(squad, 0) ? startDaily(map, { legacy: true, legacyBattle: true }) : null;
    if (!tuple(squad, 1) || (squad[0] !== 8 && squad[0] !== 12)) return null;
    const r = startDaily(map, { legacy: squad[0] === 8, legacyBattle: version < 3 });
    return r.daily.rotation === squad[0] ? r : null;
  }

  const legacy = version === 1;
  const roster = version < 3 ? secondUnits : units;
  if (!tuple(squad, legacy ? 6 : 5 + roster.length * 2)) return null;
  const [lab, factory, chip, captain, heroLevel, ...loadout] = legacy
    ? [squad[0], 6, squad[1], 0, 0, ...squad.slice(2), 0, 0, ...roster.map(() => 1)]
    : squad;
  const army = loadout.slice(0, roster.length),
    training = loadout.slice(roster.length);
  if (
    !uint(lab, legacy ? 6 : 8) ||
    !lab ||
    !uint(factory, 8) ||
    !factory ||
    !uint(chip, chips.length - 1) ||
    !uint(captain, version < 3 ? 2 : captains.length - 1) ||
    !uint(heroLevel, 5) ||
    !!captain !== !!heroLevel ||
    !army.every((n) => uint(n, legacy ? 46 : 58)) ||
    !training.every((n) => uint(n, 5) && n > 0)
  )
    return null;
  const space = army.reduce((sum, n, i) => sum + n * E.U[roster[i]].space, 0);
  if (
    !space ||
    space > (legacy ? 46 : E.info(g, 'factory', factory).capacity) ||
    roster.some((key, i) => (army[i] || training[i] > 1) && factory < E.U[key].unlock)
  )
    return null;
  // Unlock the requested map and chip only inside the temporary simulation.
  g.stars = Object.fromEntries(E.levels.map((_, i) => [i, 3]));
  g.chip = chips[chip];
  g.captain = captains[captain];
  if (captain) g.heroLevels = { [g.captain]: heroLevel };
  g.buildings.find((b) => b.type === 'lab').level = lab;
  g.buildings.find((b) => b.type === 'factory').level = factory;
  g.army = Object.fromEntries(roster.map((k, i) => [k, army[i]]));
  g.training = Object.fromEntries(roster.map((k, i) => [k, training[i]]));
  if (uint(map, legacy ? 11 : version === 2 ? 19 : E.levels.length - 1)) {
    delete g.stars[map];
    const r = E.startBattle(g, map, { legacy: version < 3 });
    configure(g, r);
    return r;
  }
  if (typeof map !== 'string' || !(legacy ? /^TW1\.[\w-]+$/ : /^TW[12]\.[\w-]+$/).test(map)) return null;
  const { battle } = importChallenge(g, map, { legacy: version < 3 });
  if (!battle || (legacy && battle.buildings.some((b) => b.level > (b.type === 'core' ? 5 : 6)))) return null;
  return battle;
}

export function importRun(code) {
  try {
    if (typeof code !== 'string' || code.length >= maxLength) return null;
    const text = code.trim();
    const match = /^TWR([123])\.([\w-]+)\.([0-9a-f]{8})$/.exec(text);
    if (!match || checksum(match[2]) !== match[3]) return null;
    const version = Number(match[1]),
      orderTable = version === 1 ? legacyOrders : version === 2 ? secondOrders : orders;
    const raw = atob(match[2].replaceAll('-', '+').replaceAll('_', '/'));
    if (!/^[\w.,+"\[\]-]+$/.test(raw)) return null;
    const data = JSON.parse(raw);
    if (!tuple(data, 7)) return null;
    const [map, squad, end, stars, percent, held, commands] = data;
    if (
      !uint(end, 90 * hz) ||
      !uint(stars, 3) ||
      !uint(percent, 100) ||
      !uint(held, 1) ||
      !Array.isArray(commands) ||
      !commands.length ||
      commands.length > (version === 1 ? 64 : 96)
    )
      return null;
    const g = E.createGame(0),
      r = opening(g, map, squad, version);
    if (!r || end > r.time * hz || commands[0]?.[0] !== 0 || !beginLog(r)) return null;
    let last = 0;
    for (const command of commands) {
      if (!tuple(command, 4)) return null;
      const [tick, op, x, z] = command;
      if (!uint(tick, end) || tick < last || !uint(op, orderTable.length - 1) || !coord(x) || !coord(z))
        return null;
      last = tick;
    }
    if (encode(data, version) !== text) return null;
    // Re-run each action through the same placement, charge and reserve
    // checks as live play. No balances or saved battle objects are imported.
    let now = 0;
    for (const [tick, op, x, z] of commands) {
      E.step(r, (tick - now) / hz);
      if (r.done) return null;
      const [kind, key] = orderTable[op];
      if (kind === 'ultimate' && r.hero?.key !== key) return null;
      const error = kind === 'rally' || kind === 'ultimate' ? E[kind](r, x, z) : E[kind](r, key, x, z);
      if (error || !logAction(r, kind, key, x, z)) return null;
      now = tick;
    }
    E.step(r, (end - now) / hz);
    if (
      Math.round(r.elapsed * hz) !== end ||
      r.stars !== stars ||
      r.percent !== percent ||
      Number(r.buildings.find((b) => b.type === 'core').hp > 0) !== held ||
      !saveReplay(g, r)
    )
      return null;
    return loadReplay(g);
  } catch {
    return null;
  }
}

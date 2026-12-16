import {
  B,
  H,
  P,
  U,
  SIZE,
  levels,
  defense,
  trap,
  decor,
  deploy,
  cast,
  rally,
  step,
  ultimate,
  migrate,
} from './engine.js';

// Bump this when fixed-step physics, order semantics, or snapshot fields
// change. Map edits alone are safe because each recording carries its map.
const version = 3,
  hz = 30,
  keep = 3,
  maxActions = 96,
  maxChars = 72000;
const legacyUnits = ['runner', 'tank', 'ranger', 'breaker'];
const secondUnits = [...legacyUnits, 'patch', 'arc'];
const oldPowers = ['boost', 'freeze'];
const oldHeroes = ['atlas', 'iris'];
const troopKeys = (rules) => (rules === 1 ? legacyUnits : rules === 2 ? secondUnits : Object.keys(U));
const powerKeys = (rules) => (rules < 3 ? oldPowers : Object.keys(P));
const heroKeys = (rules) => (rules < 3 ? oldHeroes : Object.keys(H));
const ticks = (seconds) => Math.round(seconds * hz);
const copy = (value) => JSON.parse(JSON.stringify(value));
const whole = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const coord = (n) => Number.isFinite(n) && n >= 0 && n < SIZE;
const positive = (n) => Number.isFinite(n) && n > 0 && n < 1e6;
const known = (dict, key) => typeof key === 'string' && Object.hasOwn(dict, key);
const actions = { deploy, cast, rally };
const supported = (v) => v === 1 || v === 2 || v === version;

// Detect damaged recordings independently of the village save. This is a
// corruption check, not an anti-cheat mechanism.
function checksum(data) {
  const text = JSON.stringify(data);
  if (text.length > maxChars) return null;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

// Repeated field names dominate storage on a village with long Firewalls.
// The optional tail preserves every tower modifier from a custom battle.
function pack({ id, type, x, z, level, hp, maxHp, stored, ...extra }) {
  const row = [id, type, x, z, level, hp, maxHp, stored];
  if (Object.keys(extra).length) row.push(extra);
  return row;
}
function unpack([id, type, x, z, level, hp, maxHp, stored, extra]) {
  return { ...extra, id, type, x, z, level, hp, maxHp, stored };
}

function validOpening(s, rules) {
  const troops = troopKeys(rules);
  if (
    !s ||
    !whole(s.index + 1, levels.length) ||
    !Number.isInteger(s.index) ||
    s.started !== (s.index === -1) ||
    s.elapsed !== 0 ||
    s.clock !== 0 ||
    s.done ||
    s.spent ||
    s.replay ||
    s.log ||
    !Array.isArray(s.units) ||
    s.units.length ||
    !Array.isArray(s.fx) ||
    s.fx.length ||
    !positive(s.time) ||
    s.time > 90 ||
    !Array.isArray(s.buildings) ||
    s.buildings.length > SIZE * SIZE
  )
    return false;
  if (
    s.daily &&
    (!/^\d{4}-\d\d-\d\d$/.test(s.daily.key) ||
      new Date(s.daily.key).toISOString().slice(0, 10) !== s.daily.key ||
      typeof s.daily.title !== 'string' ||
      /[<>]/.test(s.daily.title) ||
      s.daily.time !== s.time)
  )
    return false;
  if (s.trialIndex != null && !whole(s.trialIndex, 99)) return false;
  if (rules === 1 && (s.index >= 12 || s.hero != null)) return false;
  if (rules === 2 && s.index >= 20) return false;
  if (rules === 3 && s.rulesVersion !== 3) return false;
  if (
    s.hero != null &&
    (s.index < 0 ||
      s.daily ||
      !heroKeys(rules).includes(s.hero.key) ||
      !whole(s.hero.level, 5) ||
      !s.hero.level ||
      s.hero.ready !== true ||
      s.hero.unitId !== null)
  )
    return false;
  if (
    rules >= 2 &&
    s.training != null &&
    !troops.every((key) => whole(s.training[key], 5) && s.training[key] > 0)
  )
    return false;
  const ids = new Set();
  let cores = 0;
  for (const row of s.buildings) {
    if (!Array.isArray(row)) return false;
    const b = unpack(row);
    if (
      !known(B, b.type) ||
      !whole(b.id, Number.MAX_SAFE_INTEGER) ||
      ids.has(b.id) ||
      !whole(b.x, SIZE - B[b.type].size) ||
      !whole(b.z, SIZE - B[b.type].size) ||
      !whole(b.level - 1, decor(b) ? 2 : rules === 1 ? 5 : 7) ||
      !positive(b.hp) ||
      !positive(b.maxHp)
    )
      return false;
    if (defense(b)) {
      if (![b.damage, b.range, b.interval].every(positive)) return false;
      if (b.type === 'prism' && b.ramp !== 0) return false;
    }
    if (trap(b) && (b.triggered !== false || !positive(b.range) || !whole(b.damage, 1e6))) return false;
    if (b.type === 'core') cores++;
    ids.add(b.id);
  }
  for (const key of troops) {
    const u = s.unitStats?.[key];
    if (!u) return false;
    if (![u.hp, u.damage, u.range, u.speed, u.interval].every(positive) || !whole(s.army[key], 96))
      return false;
  }
  if (s.hero) {
    const hero = s.unitStats[s.hero.key];
    if (!hero || ![hero.hp, hero.damage, hero.range, hero.speed, hero.interval].every(positive)) return false;
    if (s.hero.key === 'sage' && !positive(hero.ultimateHeal)) return false;
    if (s.hero.key === 'nova' && !positive(hero.ultimateDamage)) return false;
  }
  for (const key of powerKeys(rules)) {
    const p = s.powerStats[key];
    if (!positive(p.radius) || !positive(p.duration) || !whole(s.powers[key], 16)) return false;
    if ((key === 'mend' && !positive(p.heal)) || (key === 'surge' && !positive(p.damage))) return false;
  }
  return (
    cores === 1 &&
    Array.isArray(s.wave) &&
    s.wave.length <= 96 &&
    s.wave.every((w) => troops.includes(w.type) && coord(w.x) && coord(w.z) && Number.isFinite(w.time))
  );
}
function validAction(a, last, end, rules, opening) {
  if (!Array.isArray(a) || a.length !== 5) return false;
  const [tick, kind, key, x, z] = a;
  return (
    whole(tick, end) &&
    tick >= last &&
    coord(x) &&
    coord(z) &&
    ((kind === 'deploy' && troopKeys(rules).includes(key)) ||
      (kind === 'cast' && powerKeys(rules).includes(key)) ||
      (kind === 'rally' && key === 'rally') ||
      (rules >= 2 && kind === 'ultimate' && heroKeys(rules).includes(key) && opening.hero?.key === key))
  );
}

export function beginLog(r) {
  if (!r || r.replay || r.log || r.spent || r.done || r.elapsed !== 0 || r.units.length) return false;
  try {
    const rules = r.rulesVersion === 2 ? 2 : version;
    const initial = copy({ ...r, buildings: r.buildings.map(pack) });
    const stamp = checksum(initial);
    if (stamp == null || !validOpening(initial, rules)) return false;
    r.log = { version: rules, initial, stamp, events: [], eventsStamp: checksum([]) };
    return true;
  } catch {
    return false;
  }
}

export function logAction(r, kind, key, x, z) {
  const log = r.log;
  if (!log || !supported(log.version) || r.replay || r.spent || !Array.isArray(log.events)) return false;
  const event = [ticks(r.elapsed), kind, key, x, z];
  if (
    log.events.length >= maxActions ||
    checksum(log.events) !== log.eventsStamp ||
    !validAction(event, log.events.at(-1)?.[0] ?? 0, hz * 90, log.version, log.initial)
  ) {
    delete r.log;
    return false;
  }
  log.events.push(event);
  log.eventsStamp = checksum(log.events);
  return true;
}

export function validReplay(record) {
  try {
    const { signature, ...data } = record;
    if (!whole(signature, 0xffffffff) || !supported(data.version) || checksum(data) !== signature)
      return false;
    const { initial, events, index, elapsed, stars, percent } = data;
    if (
      !validOpening(initial, data.version) ||
      index !== initial.index ||
      !whole(stars, 3) ||
      !whole(percent, 100) ||
      typeof data.coreHeld !== 'boolean' ||
      data.friendly !== initial.friendly ||
      !Number.isFinite(elapsed) ||
      elapsed < 0 ||
      elapsed > initial.time + 1e-6 ||
      !Array.isArray(events) ||
      events.length > maxActions ||
      JSON.stringify(data.daily) !== JSON.stringify(initial.daily) ||
      data.trialIndex !== initial.trialIndex
    )
      return false;
    if (index < 0) return events.length === 0;
    if (events[0]?.[0] !== 0 || events[0][1] !== 'deploy') return false;
    return (
      events.filter((event) => event?.[1] === 'ultimate').length <= 1 &&
      events.every((event, i) =>
        validAction(event, i ? events[i - 1][0] : 0, ticks(elapsed), data.version, initial),
      )
    );
  } catch {
    return false;
  }
}

export function pruneReplays(g) {
  g.replays = Array.isArray(g.replays) ? g.replays.slice(0, keep).filter(validReplay) : [];
  return g.replays;
}

export function saveReplay(g, r) {
  if (!r?.log || !r.started || r.spent || r.replay) return false;
  const log = r.log;
  delete r.log;
  try {
    if (
      !supported(log.version) ||
      checksum(log.initial) !== log.stamp ||
      checksum(log.events) !== log.eventsStamp
    )
      return false;
    const { index, stars, percent, elapsed } = r;
    const record = copy({
      version: log.version,
      index,
      stars,
      percent,
      elapsed,
      coreHeld: r.buildings.some((b) => b.type === 'core' && b.hp > 0),
      trialIndex: r.trialIndex,
      daily: r.daily,
      friendly: r.friendly,
      initial: log.initial,
      events: log.events,
    });
    record.signature = checksum(record);
    if (!validReplay(record)) return false;
    g.replays = [record, ...pruneReplays(g).slice(0, keep - 1)];
    return true;
  } catch {
    return false;
  }
}

function dispatch(r) {
  const p = r.replay;
  while (p.events[p.cursor]?.[0] === ticks(r.elapsed)) {
    const [, kind, key, x, z] = p.events[p.cursor++];
    // Rally checks the settlement flag. Keep the real playback object spent
    // and share only this replay's private squad and order with the command.
    const error =
      kind === 'ultimate'
        ? ultimate(r, x, z)
        : kind === 'rally'
          ? rally({ ...r, spent: false }, x, z)
          : actions[kind](r, key, x, z);
    if (error) throw new Error('Invalid replay command');
  }
}

export function loadReplay(g, slot = 0) {
  if (!whole(slot, keep - 1) || !validReplay(g.replays?.[slot])) return null;
  try {
    const { initial: r, events, elapsed, stars, percent, version: rules } = copy(g.replays[slot]);
    r.buildings = r.buildings.map(unpack);
    r.rulesVersion = rules;
    migrate({ mapVersion: 2 }, r);
    r.spent = true;
    r.replay = { events, cursor: 0, elapsed, stars, percent, buffer: 0 };
    dispatch(r);
    if (!r.started) return null;
    if (ticks(elapsed) === 0) r.done = true;
    return r;
  } catch {
    return null;
  }
}

// Advance only as far as the next command or the recorded manual stop.
// Commands on the same tick preserve insertion order regardless of frame rate.
export function playStep(r, dt) {
  if (!r?.replay || r.done || !Number.isFinite(dt) || dt <= 0) return;
  const p = r.replay;
  try {
    p.buffer += dt * hz;
    const due = Math.floor(p.buffer + 1e-9),
      end = ticks(p.elapsed);
    p.buffer = Math.max(0, p.buffer - due);
    const until = Math.min(end, ticks(r.elapsed) + due);
    while (!r.done && ticks(r.elapsed) < until) {
      const next = Math.min(until, p.events[p.cursor]?.[0] ?? end);
      const advance = next - ticks(r.elapsed);
      if (advance <= 0) throw new Error('Invalid event order');
      step(r, advance / hz);
      if (ticks(r.elapsed) !== next) throw new Error('Replay diverged');
      dispatch(r);
    }
    if (ticks(r.elapsed) === end) r.done = true;
    if (r.done && (ticks(r.elapsed) !== end || r.percent !== p.percent || r.stars !== p.stars)) {
      throw new Error('Result mismatch');
    }
  } catch {
    r.done = true;
    p.error = 'This recording could not be replayed.';
  }
}

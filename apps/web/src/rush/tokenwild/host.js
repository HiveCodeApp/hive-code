import { B, H, P, SIZE, U, decor, levels, trap } from './engine.js';
import { chips } from './chips.js';
import { dailyInfo, dailyMissions } from './daily.js';
import { ranks } from './journey.js';
import { trials } from './trials.js';
import { validJobs } from './construction.js';

const SAVE_KEY = 'tokenwild.save';
const BACKUP_KEY = `${SAVE_KEY}.backup`;
const SAVE_VERSION = 1;
const GAME_VERSION = 1;
const BRIDGE_VERSION = 1;
// Leave space for both the primary and backup while keeping three large
// replays, three layouts and an active checkpoint in one recoverable save.
const MAX_SAVE_LENGTH = 750_000;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const hasType = (catalog, type) => typeof type === 'string' && Object.hasOwn(catalog, type);
const stars = (value) => count(value) && value <= 3;
const wallet = (value) => isRecord(value) && nonnegative(value.tokens) && nonnegative(value.energy);
const onBoard = (value) => nonnegative(value) && value < SIZE;
const positive = (value) => Number.isFinite(value) && value > 0;
const dateKey = (key) =>
  typeof key === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(key) &&
  Number.isFinite(Date.parse(key)) &&
  new Date(key).toISOString().slice(0, 10) === key;
const slotCount = 3;
const missions = new Set(dailyMissions);
const newerTroops = new Set(['patch', 'arc', 'volt', 'glitch', 'mortar']);
const newerPowers = new Set(['mend', 'surge']);

const optionalCount = (catalog, key) =>
  (catalog === U && newerTroops.has(key)) || (catalog === P && newerPowers.has(key));

function counts(value, catalog) {
  return (
    isRecord(value) &&
    Object.keys(catalog).every(
      (key) => (optionalCount(catalog, key) && value[key] === undefined) || count(value[key]),
    )
  );
}

function buildings(value, enemy = false) {
  if (!Array.isArray(value) || value.length > SIZE * SIZE) return false;
  const ids = new Set();
  return (
    value.filter((building) => building?.type === 'core').length === 1 &&
    value.every((b) => {
      if (!isRecord(b) || !hasType(B, b.type) || ids.has(b.id) || !count(b.id)) return false;
      ids.add(b.id);
      const { size } = B[b.type];
      const maxLevel = decor(b) ? 3 : b.type === 'core' && !enemy ? 7 : 8;
      return (
        count(b.x) &&
        count(b.z) &&
        b.x + size <= SIZE &&
        b.z + size <= SIZE &&
        count(b.level) &&
        b.level > 0 &&
        b.level <= maxLevel &&
        nonnegative(b.hp) &&
        Number.isFinite(b.maxHp) &&
        b.maxHp > 0 &&
        nonnegative(b.stored) &&
        (b.triggered == null || (trap(b) && typeof b.triggered === 'boolean')) &&
        (b.ramp == null || (b.type === 'prism' && nonnegative(b.ramp)))
      );
    })
  );
}

function validGame(game) {
  return (
    isRecord(game) &&
    game.version === GAME_VERSION &&
    buildings(game.buildings) &&
    validJobs(game) &&
    count(game.nextId) &&
    game.buildings.every((building) => building.id < game.nextId) &&
    nonnegative(game.last) &&
    wallet(game) &&
    counts(game.army, U) &&
    counts(game.template, U) &&
    isRecord(game.stars) &&
    Object.entries(game.stars).every(
      ([index, best]) =>
        String(Number(index)) === index &&
        count(Number(index)) &&
        Number(index) < levels.length &&
        stars(best),
    )
  );
}

function indexedKey(key, length) {
  const index = Number(key);
  return String(index) === key && count(index) && index < length;
}

function records(table, validKey) {
  if (!isRecord(table)) return {};
  return Object.fromEntries(
    Object.entries(table).flatMap(([key, entry]) => {
      if (!validKey(key) || !isRecord(entry) || !stars(entry.score)) return [];
      const record = { score: entry.score };
      if (nonnegative(entry.seconds)) record.seconds = entry.seconds;
      if (typeof entry.seal === 'boolean') record.seal = entry.seal;
      return [[key, record]];
    }),
  );
}

function cleanJourney(log) {
  const days = records(log.days, dateKey);
  const missionStars = {};
  if (isRecord(log.missions)) {
    for (const [title, value] of Object.entries(log.missions)) {
      if (missions.has(title) && stars(value)) missionStars[title] = value;
    }
  } else {
    for (const [date, { score }] of Object.entries(days)) {
      const { title } = dailyInfo(date, { legacy: true });
      missionStars[title] = Math.max(score, missionStars[title] ?? 0);
    }
  }
  return {
    trials: records(log.trials, (key) => indexedKey(key, trials.length)),
    days,
    raids: records(log.raids, (key) => indexedKey(key, levels.length)),
    reserve: wallet(log.reserve)
      ? { tokens: log.reserve.tokens, energy: log.reserve.energy }
      : { tokens: 0, energy: 0 },
    lifetime: count(log.lifetime) ? log.lifetime : 0,
    ...(ranks.some(([key]) => key === log.portrait) ? { portrait: log.portrait } : {}),
    missions: missionStars,
  };
}

function layoutSlot(layout) {
  if (!Array.isArray(layout) || !layout.length || layout.length > SIZE * SIZE) return null;
  const ids = new Set();
  const result = [];
  for (const entry of layout) {
    if (!isRecord(entry) || !count(entry.id) || ids.has(entry.id) || !hasType(B, entry.type)) return null;
    const { id, type, x, z } = entry;
    if (!count(x) || !count(z) || x + B[type].size > SIZE || z + B[type].size > SIZE) return null;
    ids.add(id);
    result.push({ id, type, x, z });
  }
  return result;
}

function squadSlot(squad) {
  if (!isRecord(squad) || !hasType(chips, squad.chip) || !counts(squad.army, U)) return null;
  return {
    army: Object.fromEntries(Object.keys(U).map((key) => [key, squad.army[key] ?? 0])),
    chip: squad.chip,
    ...(validCaptain(squad.captain) ? { captain: squad.captain } : {}),
  };
}

function dailyMode(battle) {
  if (!isRecord(battle.daily) || !dateKey(battle.daily.key)) return null;
  const rotation = battle.daily.rotation;
  if (rotation != null && rotation !== 8 && rotation !== 12) return null;
  const daily = dailyInfo(battle.daily.key, { legacy: rotation !== 12 });
  return daily.index === battle.index ? daily : null;
}

const rankLevel = (value) => count(value) && value >= 1 && value <= 5;
const validCaptain = (value) => value === 'none' || hasType(H, value);

function validHero(battle) {
  const hero = battle.hero;
  return (
    hero == null ||
    (battle.index >= 0 &&
      battle.daily == null &&
      isRecord(hero) &&
      hasType(H, hero.key) &&
      rankLevel(hero.level) &&
      typeof hero.ready === 'boolean' &&
      (hero.unitId === null || count(hero.unitId)) &&
      isRecord(battle.unitStats?.[hero.key]))
  );
}

function cleanRanks(record, catalog) {
  return Object.fromEntries(
    Object.keys(catalog).flatMap((key) => (rankLevel(record?.[key]) ? [[key, record[key]]] : [])),
  );
}

function validMode(battle) {
  if (battle.friendly != null && typeof battle.friendly !== 'boolean') return false;
  if (
    battle.trialIndex != null &&
    (battle.index !== -1 || !count(battle.trialIndex) || battle.trialIndex >= trials.length)
  )
    return false;
  if (battle.friendly && (battle.index < 0 || battle.daily != null)) return false;
  return battle.daily == null || dailyMode(battle) !== null;
}

function validBreach(breach) {
  return isRecord(breach) && hasType(B, breach.type) && count(breach.second);
}

function validRally(rally) {
  return (
    isRecord(rally) &&
    count(rally.charges) &&
    rally.charges <= 2 &&
    (rally.target === null || count(rally.target)) &&
    nonnegative(rally.remaining) &&
    rally.remaining <= 7
  );
}

function safeReplayOpening(initial) {
  if (!isRecord(initial) || !validMode(initial) || !validHero(initial)) return false;
  if (initial.breach != null && !validBreach(initial.breach)) return false;
  if (initial.rally != null && !validRally(initial.rally)) return false;
  if (initial.chip != null && !hasType(chips, initial.chip)) return false;
  if (initial.daily == null) return true;
  const canonical = dailyMode(initial);
  return (
    ['title', 'desc', 'tip', 'map', 'difficulty', 'time', 'index'].every(
      (key) => initial.daily[key] === canonical[key],
    ) &&
    counts(initial.daily.army, U) &&
    counts(initial.daily.powers, P)
  );
}

function cleanGameOptions(game) {
  if (game.chip != null && !hasType(chips, game.chip)) delete game.chip;
  if (game.captain != null && !validCaptain(game.captain)) game.captain = 'none';
  if (game.heroLevels != null) game.heroLevels = cleanRanks(game.heroLevels, H);
  if (game.training != null) game.training = cleanRanks(game.training, U);
  if (game.log != null) game.log = cleanJourney(isRecord(game.log) ? game.log : {});
  if (game.layouts != null)
    game.layouts = Array.isArray(game.layouts) ? game.layouts.slice(0, slotCount).map(layoutSlot) : [];
  if (game.squads != null)
    game.squads = Array.isArray(game.squads) ? game.squads.slice(0, slotCount).map(squadSlot) : [];
  if (game.replays != null) {
    // Replay checksums are verified by pruneReplays before use. Leave valid
    // recording bytes alone and discard unsafe metadata rather than rewriting it.
    game.replays = Array.isArray(game.replays)
      ? game.replays
          .slice(0, 3)
          .filter(
            (replay) =>
              safeReplayOpening(replay?.initial) &&
              JSON.stringify(replay.daily) === JSON.stringify(replay.initial.daily),
          )
      : [];
  }
}

function cleanBattleOptions(battle) {
  if (battle.daily != null) battle.daily = dailyMode(battle);
  if (battle.training != null) battle.training = cleanRanks(battle.training, U);
  if (battle.breach != null) {
    if (validBreach(battle.breach))
      battle.breach = { type: battle.breach.type, second: battle.breach.second };
    else delete battle.breach;
  }
  if (battle.rally != null && !validRally(battle.rally)) delete battle.rally;
  if (battle.chip != null && !hasType(chips, battle.chip)) delete battle.chip;
  if (battle.entries != null) {
    battle.entries = Array.isArray(battle.entries)
      ? battle.entries.filter((entry) => Array.isArray(entry) && entry.length === 2 && entry.every(onBoard))
      : [];
  }
  for (const field of ['flanked', 'coreOrder', 'frozePulse']) {
    if (battle[field] != null && typeof battle[field] !== 'boolean') delete battle[field];
  }
  if (battle.log != null && !safeReplayOpening(battle.log.initial)) delete battle.log;
}

function validBattle(battle) {
  return (
    isRecord(battle) &&
    Number.isInteger(battle.index) &&
    battle.index >= -1 &&
    battle.index < levels.length &&
    battle.replay == null &&
    validMode(battle) &&
    validHero(battle) &&
    buildings(battle.buildings, battle.index >= 0) &&
    Array.isArray(battle.units) &&
    battle.units.every(
      (unit) =>
        isRecord(unit) &&
        (hasType(U, unit.type) || (unit.type === battle.hero?.key && hasType(H, unit.type))) &&
        count(unit.id) &&
        onBoard(unit.x) &&
        onBoard(unit.z) &&
        nonnegative(unit.hp) &&
        Number.isFinite(unit.maxHp) &&
        unit.maxHp > 0 &&
        Number.isFinite(unit.dx) &&
        Number.isFinite(unit.dz) &&
        nonnegative(unit.cool) &&
        Array.isArray(unit.path) &&
        ['slow', 'stun', 'weaken'].every((key) => unit[key] == null || nonnegative(unit[key])) &&
        unit.path.every((index) => count(index) && index < SIZE * SIZE),
    ) &&
    Array.isArray(battle.fx) &&
    battle.fx.every(
      (effect) =>
        isRecord(effect) &&
        typeof effect.type === 'string' &&
        nonnegative(effect.t) &&
        nonnegative(effect.life),
    ) &&
    counts(battle.army, U) &&
    counts(battle.seed, U) &&
    counts(battle.powers, P) &&
    [...Object.keys(U), ...(battle.hero ? [battle.hero.key] : [])].every((key) => {
      const spec = battle.unitStats?.[key];
      if (newerTroops.has(key) && spec === undefined) return !battle.army[key] && !battle.seed[key];
      return isRecord(spec) && [spec.hp, spec.damage, spec.speed, spec.range, spec.interval].every(positive);
    }) &&
    Object.keys(P).every((key) => {
      const spec = battle.powerStats?.[key];
      if (newerPowers.has(key) && spec === undefined) return !battle.powers[key];
      return isRecord(spec) && positive(spec.radius) && positive(spec.duration) && count(spec.charges);
    }) &&
    Array.isArray(battle.wave) &&
    battle.wave.every(
      (spawn) =>
        isRecord(spawn) &&
        hasType(U, spawn.type) &&
        onBoard(spawn.x) &&
        onBoard(spawn.z) &&
        nonnegative(spawn.time),
    ) &&
    nonnegative(battle.time) &&
    nonnegative(battle.elapsed) &&
    nonnegative(battle.clock) &&
    count(battle.serial) &&
    stars(battle.stars) &&
    stars(battle.best) &&
    nonnegative(battle.percent) &&
    battle.percent <= 100 &&
    wallet(battle.loot) &&
    wallet(battle.excess) &&
    typeof battle.started === 'boolean' &&
    typeof battle.done === 'boolean' &&
    typeof battle.spent === 'boolean'
  );
}

function decode(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > MAX_SAVE_LENGTH) return null;
  try {
    const snapshot = JSON.parse(raw);
    if (!isRecord(snapshot)) return null;
    if (snapshot.version > SAVE_VERSION || snapshot.game?.version > GAME_VERSION) return { future: true };
    if (snapshot.version !== SAVE_VERSION || !validGame(snapshot.game)) return null;
    cleanGameOptions(snapshot.game);
    if (snapshot.battle == null) return { game: snapshot.game, battle: null };
    if (validBattle(snapshot.battle)) {
      cleanBattleOptions(snapshot.battle);
      return { game: snapshot.game, battle: snapshot.battle };
    }
    return { game: snapshot.game, battle: null, damagedBattle: true };
  } catch {
    return null;
  }
}

export function load() {
  try {
    const storage = window.localStorage;
    const primary = decode(storage.getItem(SAVE_KEY));
    if (primary?.future) return null;
    if (primary && !primary.damagedBattle) return { game: primary.game, battle: primary.battle };

    const backup = decode(storage.getItem(BACKUP_KEY));
    if (backup && !backup.future && !backup.damagedBattle)
      return { game: backup.game, battle: backup.battle };
    const game = primary?.game ?? backup?.game;
    return game ? { game, battle: null } : null;
  } catch {
    return null;
  }
}

export function importSave(raw) {
  const snapshot = decode(raw);
  if (!snapshot?.game || snapshot.damagedBattle) return null;
  return { game: snapshot.game, battle: snapshot.battle };
}

export function exportSave(game, battle = null) {
  try {
    const snapshot = importSave(JSON.stringify({ version: SAVE_VERSION, game, battle }));
    if (!snapshot) return null;
    const raw = JSON.stringify({ version: SAVE_VERSION, ...snapshot });
    return raw.length <= MAX_SAVE_LENGTH ? raw : null;
  } catch {
    return null;
  }
}

function saveLocal(raw) {
  try {
    const storage = window.localStorage;
    const previousRaw = storage.getItem(SAVE_KEY);
    const previous = decode(previousRaw);
    if (previous?.future) return false;
    if (raw === previousRaw) return true;
    if (previous && !previous.damagedBattle) {
      try {
        storage.setItem(BACKUP_KEY, previousRaw);
      } catch {
        // The browser may have room to replace the primary without holding another copy.
      }
    }
    storage.setItem(SAVE_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

let hostRestore = null;
let hostStorage = null;
let restoring = false;

export function save(game, battle = null) {
  if (restoring) return false;
  const raw = exportSave(game, battle);
  if (!raw) return false;
  if (!hostStorage) return saveLocal(raw);
  if (hostStorage.raw === raw) return true;
  try {
    hostStorage.parent.postMessage(
      {
        source: 'tokenwild',
        version: BRIDGE_VERSION,
        type: 'save:write',
        id: hostStorage.id,
        raw,
      },
      hostStorage.origin,
    );
    hostStorage.raw = raw;
    return true;
  } catch {
    return false;
  }
}

function configuredHost() {
  if (typeof window === 'undefined' || window.parent === window || window.origin === 'null') return null;
  try {
    const current = new URL(window.location.href);
    const supplied = current.searchParams.get('hostOrigin');
    if (!supplied || !['http:', 'https:'].includes(current.protocol)) return null;
    const host = new URL(supplied);
    return ['http:', 'https:'].includes(host.protocol) && supplied === host.origin ? host.origin : null;
  } catch {
    return null;
  }
}

export function loadHostSave() {
  const origin = configuredHost();
  if (!origin || new URL(window.location.href).searchParams.get('hostStorage') !== '1') return null;
  if (hostRestore) return hostRestore;
  const parent = window.parent;
  const id = Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4))).join('.');
  restoring = true;
  hostRestore = new Promise((resolve) => {
    const timeout = setTimeout(() => finish(null), 1500);
    function finish(snapshot) {
      clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      restoring = false;
      resolve(snapshot);
    }
    function onMessage(event) {
      if (event.source !== parent || event.origin !== origin) return;
      const message = event.data;
      if (
        !isRecord(message) ||
        message.source !== 'tokenwild-host' ||
        message.version !== BRIDGE_VERSION ||
        message.type !== 'save:loaded' ||
        message.id !== id
      )
        return;
      const snapshot = importSave(message.raw);
      if (message.raw === null || snapshot) hostStorage = { parent, origin, id, raw: message.raw };
      finish(message.raw === null ? { empty: true } : snapshot);
    }
    try {
      window.addEventListener('message', onMessage);
      parent.postMessage({ source: 'tokenwild', version: BRIDGE_VERSION, type: 'save:load', id }, origin);
    } catch {
      finish(null);
    }
  });
  return hostRestore;
}

export function hostStatus() {
  if (hostStorage) return 'linked';
  return hostRestore ? 'offline' : 'local';
}

export function subscribe(callback) {
  const origin = configuredHost();
  if (!origin) return () => {};

  function onMessage(event) {
    if (event.source !== window.parent || event.origin !== origin) return;
    const message = event.data;
    if (!isRecord(message) || message.source !== 'tokenwild-host' || message.version !== BRIDGE_VERSION)
      return;
    if (message.type === 'pause') callback('pause', true);
    if (message.type === 'resume') callback('resume', false);
    if (message.type === 'mute' && typeof message.muted === 'boolean') callback('mute', message.muted);
  }

  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}

export function announce(event, detail = {}) {
  const origin = configuredHost();
  if (!origin || !['ready', 'paused'].includes(event) || !isRecord(detail)) return;
  window.parent.postMessage(
    { source: 'tokenwild', version: BRIDGE_VERSION, type: event, detail: {} },
    origin,
  );
}

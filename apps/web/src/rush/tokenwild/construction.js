import { B, category, info, stats, maxLevel, upgrade, advance } from './engine.js';

export const builders = (g) => 2 + Number(stats(g).level >= 3) + Number(stats(g).level >= 6);
export const jobFor = (g, id) => g.jobs?.find((j) => j.ids.includes(id));
export const timeLabel = (s) =>
  s < 60 ? Math.ceil(s) + 's' : Math.floor(s / 60) + 'm ' + String(Math.ceil(s) % 60).padStart(2, '0') + 's';
export const remaining = (job, now = Date.now()) => Math.max(0, Math.ceil((job.end - now) / 1000));

export function duration(group) {
  const { type } = group[0],
    n = Math.max(...group.map((b) => b.level));
  const factor =
    type === 'core'
      ? 2.4
      : type === 'wall' || category(type) === 'decor'
        ? 0.45
        : category(type) === 'trap'
          ? 0.7
          : 1;
  return Math.round(
    [0, 14, 26, 46, 82, 140, 220, 340][n] * factor +
      Math.min(240, (group.length - 1) * (type === 'wall' || type === 'path' ? 1 : 8)),
  );
}
export function validJobs(g) {
  if (g.jobs === undefined) return true;
  if (!Array.isArray(g.jobs) || g.jobs.length > 4 || !g.buildings) return false;
  if (!g.jobs.length) return true;
  if (!g.army || !g.stars || g.jobs.length > builders(g)) return false;
  const ids = new Set();
  return g.jobs.every((j) => {
    if (
      !j ||
      !Number.isSafeInteger(j.start) ||
      !Number.isSafeInteger(j.end) ||
      j.start < 0 ||
      j.end < j.start ||
      !Array.isArray(j.ids) ||
      !j.ids.length ||
      j.ids.length > g.buildings.length
    )
      return false;
    const group = j.ids.map((id) => g.buildings.find((b) => b.id === id));
    for (const b of group) {
      if (!b || b.type !== group[0].type || ids.has(b.id) || b.level >= maxLevel(g, b)) return false;
      ids.add(b.id);
    }
    return j.end - j.start <= duration(group) * 1000;
  });
}
export function schedule(g, group, now = Date.now()) {
  if (!group.length) return 'No upgrades available';
  if ((g.jobs?.length || 0) >= builders(g))
    return 'All builders are busy. Open Builders to check the next finish.';
  if (group.some((b) => jobFor(g, b.id))) return 'A builder is already working here';
  const ids = group.map((b) => b.id);
  if (
    new Set(ids).size !== ids.length ||
    group.some((b) => !g.buildings.includes(b) || b.type !== group[0].type)
  )
    return 'Choose a matching group';
  const draft = { ...g, buildings: g.buildings.map((b) => ({ ...b })) };
  for (const id of ids) {
    const message = upgrade(draft, id);
    if (message) return message;
  }
  const start = Math.max(now, g.last);
  g.tokens = draft.tokens;
  g.energy = draft.energy;
  (g.jobs ??= []).push({ ids, start, end: start + duration(group) * 1000 });
  return null;
}
// Credit production at the original rate up to each finish boundary, then
// advance the upgraded rate for the remainder of the offline interval.
export function advanceVillage(g, now = Date.now()) {
  const completed = [];
  if (g.jobs?.length) {
    const ready = g.jobs.filter((j) => j.end <= now).sort((a, b) => a.end - b.end);
    for (const job of ready) {
      advance(g, job.end);
      for (const id of job.ids) {
        const b = g.buildings.find((t) => t.id === id);
        b.level++;
        b.maxHp = b.hp = info(g, b.type, b.level).hp;
        completed.push(b);
      }
      g.jobs.splice(g.jobs.indexOf(job), 1);
    }
  }
  advance(g, now);
  return completed;
}
export function speedUp(g, seconds, now = Date.now()) {
  for (const j of g.jobs || [])
    j.end = Math.max(j.start, Math.min(j.end, Math.max(now, j.end - seconds * 1000)));
}
export function cancelJob(g, j) {
  if (!j || !g.jobs?.includes(j)) return 'This project has already finished';
  const caps = stats(g);
  for (const id of j.ids) {
    const b = g.buildings.find((t) => t.id === id),
      price = info(g, b.type, b.level + 1).cost;
    for (const k of ['tokens', 'energy']) {
      const take = Math.min(caps[k + 'Cap'] - g[k], price[k]);
      g[k] += take;
      if (take < price[k]) g.log.reserve[k] += price[k] - take;
    }
  }
  g.jobs.splice(g.jobs.indexOf(j), 1);
  return null;
}

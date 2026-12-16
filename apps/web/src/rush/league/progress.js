import { kits } from './run.js';
const previous = 'rush-league-1',
  current = 'rush-league-2';
function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}
export function progress(refresh) {
  const legacy = read(previous);
  const data = Object.assign(
    { mode: 0, sound: true, bank: 0, owned: [0], kit: [0, 0], best: [0, 0] },
    read(current) || legacy || {},
  );
  function save() {
    try {
      localStorage.setItem(current, JSON.stringify(data));
    } catch {}
  }
  // An already-open V1 game can still finish. Import only the difference since
  // its last checkpoint, without replacing V2 purchases or career progress.
  function sync(old) {
    if (!old || !Array.isArray(old.best) || !Array.isArray(old.owned)) return;
    if (data.checkpoint) {
      let delta = old.bank - data.checkpoint.bank;
      for (const index of old.owned) {
        if (data.checkpoint.owned.includes(index) || !kits[index]) continue;
        if (data.owned.includes(index)) delta += kits[index][1];
        else data.owned.push(index);
      }
      data.bank = Math.max(0, data.bank + delta);
      data.best = data.best.map((v, i) => Math.max(v, old.best[i] || 0));
    }
    data.checkpoint = { bank: old.bank, owned: [...old.owned] };
    save();
  }
  sync(legacy);
  window.addEventListener('storage', (e) => {
    if (e.key === previous && e.newValue) {
      sync(read(previous));
      refresh();
    }
  });
  return { data, save };
}

// Career milestones persist locally. Each claim advances that goal to a new tier.
const challenges = [
  ['sweeps', 'All-star route', 'Grab all three stars on a raised route', 1, 60],
  ['clutch', 'In the zone', 'Time a perfect three or deep pass', 2, 40],
  ['bounties', 'On assignment', 'Finish stage tasks', 3, 45],
  ['distance', 'Go the distance', 'Run across both arenas', 250, 25, 'm'],
  ['clears', 'Clean technique', 'Jump or slide past gates', 8, 20],
  ['goals', 'Showtime', 'Score through the bonus gates', 2, 35],
  ['perfect', 'Perfect timing', 'Hit the second half of the timing bar', 2, 55],
  ['near', 'Just in time', 'Dodge in the last 0.15 seconds', 3, 45],
  ['smashes', 'Break through', 'Smash barriers with a shield or Rush', 5, 35],
];
export function milestones(data) {
  data.totals ??= {};
  data.ranks ??= {};
  const track = (r, last) => {
    const diff = { ...r.stats, distance: Math.floor(r.distance - r.startAt) };
    for (const [k] of challenges) {
      data.totals[k] = (data.totals[k] || 0) + diff[k] - (last[k] || 0);
      last[k] = diff[k];
    }
  };
  const list = () =>
    challenges.map(([k, name, desc, base, reward, unit = '']) => {
      const rank = data.ranks[k] || 0,
        value = data.totals[k] || 0;
      const target = (base * (rank + 1) * (rank + 2)) / 2;
      return {
        k,
        name,
        desc,
        target,
        value,
        unit,
        rank,
        reward: reward + Math.min(50, rank * 5),
        done: value >= target,
      };
    });
  const ready = () => list().filter((c) => c.done).length;
  const claim = (k) => {
    const c = list().find((c) => c.k === k);
    if (!c?.done) return;
    data.bank += c.reward;
    data.ranks[k] = c.rank + 1;
  };
  return { track, list, ready, claim };
}

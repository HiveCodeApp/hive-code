export function daily(data) {
  const day = new Date().toISOString().slice(0, 10);
  if (data.cup?.day !== day) data.cup = { day, best: [0, 0], tier: 0 };
  return data.cup;
}
export const medals = [
  ['Bronze', 150, 15],
  ['Silver', 400, 30],
  ['Gold', 800, 60],
];
export function course(day, mode) {
  let seed = Number(day.replaceAll('-', '')) * 2 + mode;
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export function result(data, cup, m, distance) {
  cup.best[m] = Math.max(cup.best[m], Math.floor(distance));
  let award = 0;
  while (
    cup.best.every(Boolean) &&
    cup.tier < medals.length &&
    cup.best[0] + cup.best[1] >= medals[cup.tier][1]
  ) {
    award += medals[cup.tier++][2];
  }
  data.bank += award;
  return award;
}

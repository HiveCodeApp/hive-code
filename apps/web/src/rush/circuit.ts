// Four connector bits in clockwise order, starting at north.
export const rotate = (mask: number) => ((mask << 1) & 15) | (mask >> 3);
export const ports = [1, 2, 4, 8];
function neighbor(i: number, dir: number, n: number) {
  if ((dir === 1 && i % n === n - 1) || (dir === 3 && i % n === 0)) return -1;
  return i + [-n, 1, n, -1][dir];
}
export function powered(tiles: number[]) {
  const live = new Set([0]);
  for (const i of live)
    ports.forEach((bit, d) => {
      const j = neighbor(i, d, Math.sqrt(tiles.length));
      if (tiles[i] & bit && tiles[j] & ports[(d + 2) % 4]) live.add(j);
    });
  return live;
}
// A spanning tree guarantees a solution. Replaying a board uses the same scramble.
export function circuit(level = 0) {
  const size = Math.min(6, 4 + level);
  let seed = 1109 + level;
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  }
  const solution = Array<number>(size * size).fill(0);
  const connected = [0];
  while (connected.length < solution.length) {
    const edges = connected
      .flatMap((i) => ports.map((bit, d) => ({ i, bit, d, j: neighbor(i, d, size) })))
      .filter((e) => e.j !== 0 && solution[e.j] === 0);
    const { i, j, bit, d } = edges[random(edges.length)];
    solution[i] |= bit;
    solution[j] = ports[(d + 2) % 4];
    connected.push(j);
  }
  const tiles = solution.map((mask) => {
    for (let k = random(4); k > 0; k--) mask = rotate(mask);
    return mask;
  });
  if (powered(tiles).size === tiles.length) tiles[0] = rotate(tiles[0]);
  return { tiles, level, size, moves: 0 };
}

import type { z } from 'zod';
import { arcadeGames } from './games.ts';
import type { bundledGame, Manifest } from './manifest.ts';

const base = { api: 1, author: 'Hive', version: '1.0.0' } as const;
function arcade(
  game: z.infer<typeof bundledGame>['game'],
  id: string,
  name: string,
  summary: string,
): Manifest {
  return {
    ...base,
    id: 'hive.' + id,
    kind: 'game',
    name,
    summary,
    permissions: ['activity'],
    game: { template: 'bundled', game },
  };
}

export const bundledExtensions: Manifest[] = [
  ...arcadeGames.map(({ game, id, name, summary }) => arcade(game, id, name, summary)),
  {
    ...base,
    id: 'hive.pulse-pairs',
    name: 'Pulse Pairs',
    summary: 'Flip tiles to match six pairs of symbols in as few moves as possible.',
    kind: 'game',
    permissions: ['activity'],
    game: { template: 'pairs', pairs: 6, palette: 'mint', seed: 21601 },
  },
  {
    ...base,
    id: 'hive.parallel',
    name: 'Parallel planner',
    summary: 'Estimate how many more jobs will fit on this machine. No tasks are started.',
    kind: 'workload',
    permissions: ['hardware'],
    workload: { template: 'parallel', cores: 1, memoryMiB: 1024, diskMiB: 512, limit: 8 },
  },
];

export const optionalExtensions = ['hive.pulse-pairs', 'hive.parallel'];

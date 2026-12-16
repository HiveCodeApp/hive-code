import type { z } from 'zod';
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
  arcade(
    'rhythm',
    'rooftop-rhythm',
    'Rooftop Rhythm',
    'Hit the arrows in time with three original songs or your own local videos.',
  ),
  arcade(
    'floe',
    'floe-fox',
    'Floe Fox',
    'Plan each hop or glide to reach the lighthouse. Play 24 puzzles each in Classic and Slide.',
  ),
  arcade(
    'vault',
    'vault-tanks',
    'Vault Tanks',
    'Bank shots and collect coins in 20 crypto-themed missions, solo or with a friend.',
  ),
  arcade(
    'roll',
    'agent-roll',
    'Agent Roll',
    'Guide a robot through obstacle courses. Collect tokens and reach the goal.',
  ),
  arcade('signal', 'signal-link', 'Signal Link', 'Rotate circuit tiles to reconnect the network.'),
  arcade('lock', 'lock-shift', 'Lock Shift', 'Time your taps to open the lock.'),
  arcade('survival', 'swarm-survival', 'Swarm Survival', 'Dodge waves of drones and upgrade your robot.'),
  arcade('midway', 'midway-magic', 'Midway Magic', 'Aim for a high score across three carnival games.'),
  arcade('stratos', 'stratos', 'Stratos', 'Play 24 aim drills, build playlists and review your runs in 3D.'),
  arcade('aim', 'aim-relay', 'Aim Relay', 'Practice quick hits and steady tracking.'),
  {
    ...base,
    id: 'hive.pulse-pairs',
    name: 'Pulse Pairs',
    summary: 'Flip tiles to match six pairs of symbols in as few moves as possible.',
    kind: 'game',
    permissions: ['activity'],
    game: { template: 'pairs', pairs: 6, palette: 'mint', seed: 21601 },
  },
  arcade('league', 'rush-league', 'Rush League', 'Dodge defenders, dunk and score touchdowns in Prime Time.'),
  arcade('tokenwild', 'tokenwild', 'Tokenwild', 'Build a village, recruit bots and raid rival bases.'),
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

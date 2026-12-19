// The bundled Agent Arcade games, in gallery order. A new game needs its entry
// here, a player at apps/web/src/rush/games/<game>.tsx and a tile at
// apps/web/src/rush/tiles/<game>.webp. Everything else reads this list, so two
// new games only meet in this file. See "Add a bundled game" in docs/extensions.md.
export const arcadeGames = [
  {
    game: 'honey',
    id: 'honey-hop',
    name: 'Honey Hop',
    summary: 'Dodge fruit carts and ride lily pads through an endless orchard. Gather nectar for a shield.',
    keywords: 'bee crossing endless hopper',
  },
  {
    game: 'tilt',
    id: 'star-tilt',
    name: 'Star Tilt',
    summary: 'Dodge bumpers and gravity wells in six neon mazes. Collect three stars to unlock each cup.',
    keywords: 'marble ball labyrinth balance',
  },
  {
    game: 'rhythm',
    id: 'rooftop-rhythm',
    name: 'Rooftop Rhythm',
    summary: 'Hit the arrows in time with three original songs or your own local videos.',
  },
  {
    game: 'floe',
    id: 'floe-fox',
    name: 'Floe Fox',
    summary: 'Plan each hop or glide to reach the lighthouse. Play 24 puzzles each in Classic and Slide.',
  },
  {
    game: 'vault',
    id: 'vault-tanks',
    name: 'Vault Tanks',
    summary: 'Bank shots and collect coins in 20 crypto-themed missions, solo or with a friend.',
  },
  {
    game: 'roll',
    id: 'agent-roll',
    name: 'Agent Roll',
    summary: 'Guide a robot through obstacle courses. Collect tokens and reach the goal.',
  },
  {
    game: 'signal',
    id: 'signal-link',
    name: 'Signal Link',
    summary: 'Rotate circuit tiles to reconnect the network.',
  },
  {
    game: 'lock',
    id: 'lock-shift',
    name: 'Lock Shift',
    summary: 'Time your taps to open the lock.',
  },
  {
    game: 'aim',
    id: 'aim-relay',
    name: 'Aim Relay',
    summary: 'Play 24 aim drills, build playlists and review your runs in 3D.',
  },
  {
    game: 'league',
    id: 'rush-league',
    name: 'Rush League',
    summary: 'Dodge defenders, dunk and score touchdowns in Prime Time.',
    keywords: 'prime time',
  },
  {
    game: 'emberwing',
    id: 'emberwing',
    name: 'Emberwing',
    summary: 'Fly through shifting crystal gates in a volcanic canyon. Each gate makes you faster.',
    keywords: 'bird phoenix flight hard',
  },
] as const satisfies readonly ArcadeEntry[];

type ArcadeEntry = { game: string; id: string; name: string; summary: string; keywords?: string };
export type ArcadeGame = (typeof arcadeGames)[number]['game'];
export const arcadeGameKeys = arcadeGames.map((entry) => entry.game) as [ArcadeGame, ...ArcadeGame[]];

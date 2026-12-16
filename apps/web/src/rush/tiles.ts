import league from './tiles/league.webp';
import tokenwild from './tiles/tokenwild.webp';
import type { GameSlot } from '../../../../packages/extensions/src/api.ts';
import aim from './tiles/aim.webp';
import floe from './tiles/floe.webp';
import lock from './tiles/lock.webp';
import midway from './tiles/midway.webp';
import pairs from './tiles/pairs.webp';
import rhythm from './tiles/rhythm.webp';
import roll from './tiles/roll.webp';
import signal from './tiles/signal.webp';
import stratos from './tiles/stratos.webp';
import survival from './tiles/survival.webp';
import vault from './tiles/vault.webp';

const scenes = { league, tokenwild, aim, floe, lock, midway, pairs, rhythm, roll, signal, stratos, survival, vault };

// Gallery cards and extension icons share the same local gameplay scenes.
// Packages can choose a Pairs palette but can't supply arbitrary image URLs.
export function gameArt(game: GameSlot['game']) {
  const scene = game.template === 'pairs' ? 'pairs' : game.game;
  return {
    'data-art': scene,
    'data-palette': game.template === 'pairs' ? game.palette : undefined,
    style: { backgroundImage: `url("${scenes[scene]}")` },
  };
}

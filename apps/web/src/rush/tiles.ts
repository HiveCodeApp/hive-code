import type { GameSlot } from '../../../../packages/extensions/src/api.ts';

// Each bundled game has tiles/<game>.webp. Pulse Pairs uses tiles/pairs.webp.
const scenes: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('./tiles/*.webp', { eager: true, import: 'default' })).map(
    ([path, url]) => [path.slice('./tiles/'.length, -'.webp'.length), url],
  ),
);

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

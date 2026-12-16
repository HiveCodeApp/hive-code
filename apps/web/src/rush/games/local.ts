import { createElement, lazy } from 'react';
import type { Player } from './player';

const LocalGame = lazy(() => import('../LocalGame'));

// Rush League and Tokenwild run as standalone modules in a blank frame.
export function localPlayer(game: 'league' | 'tokenwild'): Player {
  return (slot, key) => {
    const session: { frame?: HTMLIFrameElement } = {};
    return {
      key,
      slot,
      temporarySaves: true,
      dispose: () => session.frame?.remove(),
      play: ({ held }) => createElement(LocalGame, { session, game, title: slot.name, held }),
    };
  };
}

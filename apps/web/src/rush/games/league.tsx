import { lazy } from 'react';
import type { Player } from './player';

const LocalGame = lazy(() => import('../LocalGame'));

const player: Player = (slot, key) => {
  const session: { frame?: HTMLIFrameElement } = {};
  return {
    key,
    slot,
    temporarySaves: true,
    dispose: () => session.frame?.remove(),
    play: ({ held }) => <LocalGame session={session} title={slot.name} held={held} />,
  };
};
export default player;

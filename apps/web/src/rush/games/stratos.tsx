import { lazy } from 'react';
import type { StratosSession } from '../stratos/Stratos';
import type { Player } from './player';

const Stratos = lazy(() => import('../stratos/Stratos'));

const player: Player = (slot, key) => {
  const session: StratosSession = {};
  return {
    key,
    slot,
    usesPointerLock: true,
    play: (props) => <Stratos session={session} {...props} />,
    dispose: () => {
      session.current?.dispose();
      session.current = undefined;
    },
  };
};
export default player;

import { lazy } from 'react';
import type { AimSession } from '../aim/AimRelay';
import type { Player } from './player';

const AimRelay = lazy(() => import('../aim/AimRelay'));

const player: Player = (slot, key) => {
  const session: AimSession = {};
  return {
    key,
    slot,
    usesPointerLock: true,
    play: (props) => <AimRelay session={session} {...props} />,
    dispose: () => {
      session.current?.dispose();
      session.current = undefined;
    },
  };
};
export default player;

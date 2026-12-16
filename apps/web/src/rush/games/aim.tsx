import { lazy } from 'react';
import type { AimSession } from '../aim/AimRelay';
import type { Player } from './player';

const AimRelay = lazy(() => import('../aim/AimRelay'));

const player: Player = (slot, key) => {
  const aim: AimSession = {};
  return { key, slot, usesPointerLock: true, play: (props) => <AimRelay session={aim} {...props} /> };
};
export default player;

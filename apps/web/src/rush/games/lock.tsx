import { lazy } from 'react';
import { LockRun } from '../lock';
import type { Player } from './player';

const LockShift = lazy(() => import('../LockShift'));

const player: Player = (slot, key) => {
  const locks = new LockRun();
  return { key, slot, play: (props) => <LockShift run={locks} {...props} /> };
};
export default player;

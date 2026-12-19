import { lazy } from 'react';
import type { Player } from './player';
import type { HoneySession } from '../honey/HoneyHop';

const HoneyHop = lazy(() => import('../honey/HoneyHop'));

const player: Player = (slot, key) => {
  const session: HoneySession = {};
  return { key, slot, temporarySaves: true, play: (props) => <HoneyHop session={session} {...props} /> };
};
export default player;

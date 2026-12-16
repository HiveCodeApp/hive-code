import { lazy } from 'react';
import type { FloeSession } from '../floe/FloeFox';
import type { Player } from './player';

const FloeFox = lazy(() => import('../floe/FloeFox'));

const player: Player = (slot, key) => {
  const session: FloeSession = {};
  return { key, slot, play: (props) => <FloeFox session={session} {...props} /> };
};
export default player;

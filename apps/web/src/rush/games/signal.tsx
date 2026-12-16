import { lazy } from 'react';
import { circuit } from '../circuit';
import type { Player } from './player';

const Circuit = lazy(() => import('../SignalLink'));

const player: Player = (slot, key) => {
  const network = circuit();
  return { key, slot, play: (props) => <Circuit session={network} {...props} /> };
};
export default player;

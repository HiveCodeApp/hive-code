import { lazy } from 'react';
import { Canyon } from '../canyon';
import type { Player } from './player';

const Emberwing = lazy(() => import('../Emberwing'));
const player: Player = (slot, key) => {
  const run = new Canyon();
  return { key, slot, play: (props) => <Emberwing run={run} {...props} /> };
};
export default player;

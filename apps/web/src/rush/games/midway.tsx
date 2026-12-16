import { lazy } from 'react';
import { Tour } from '../midway/tour';
import type { Player } from './player';

const Midway = lazy(() => import('../midway/Midway'));

const player: Player = (slot, key) => {
  const tour = new Tour();
  return { key, slot, play: (props) => <Midway tour={tour} {...props} /> };
};
export default player;

import { lazy } from 'react';
import type { Player } from './player';
import { Orbit } from '../tilt/orbit';
const Tilt = lazy(() => import('../tilt/Tilt'));
const player: Player = (slot, key) => {
  const run = new Orbit();
  return { slot, key, play: (props) => <Tilt run={run} {...props} /> };
};
export default player;

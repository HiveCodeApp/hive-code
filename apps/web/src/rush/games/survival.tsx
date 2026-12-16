import { lazy } from 'react';
import { SwarmRun } from '../SwarmRun';
import type { Player } from './player';

const SwarmSurvival = lazy(() => import('../SwarmSurvival'));

const player: Player = (slot, key) => {
  const swarm = new SwarmRun();
  return { key, slot, play: (props) => <SwarmSurvival run={swarm} {...props} /> };
};
export default player;

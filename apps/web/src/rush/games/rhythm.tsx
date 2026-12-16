import { lazy } from 'react';
import type { RhythmRun } from '../rhythm/run';
import type { Player } from './player';

const RooftopRhythm = lazy(() => import('../rhythm/RooftopRhythm'));

const player: Player = (slot, key) => {
  const session: { run?: RhythmRun } = {};
  return {
    key,
    slot,
    play: (props, _, draftVideo) => <RooftopRhythm session={session} draftVideo={draftVideo} {...props} />,
  };
};
export default player;

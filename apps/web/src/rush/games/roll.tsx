import { routes, Run } from '../course';
import type { Race } from '../FlightDeck';
import type { Player } from './player';

const player: Player = (slot, key) => {
  const race: Race = { run: new Run(routes.findIndex((r) => r.precision)), paused: false, eco: false };
  return {
    slot,
    key,
    prepare: (activity, roll) => roll?.warmUp(race, activity),
    cancel: () => race.warm?.cancel(),
    play: (props, roll) => {
      if (roll === null) return <p role="alert">Couldn’t load Agent Roll. Try reopening the arcade.</p>;
      if (!roll) return <p role="status">Loading game…</p>;
      return <roll.default race={race} {...props} />;
    },
  };
};
export default player;

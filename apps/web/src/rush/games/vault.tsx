import { lazy } from 'react';
import type { VaultRun } from '../vault/run';
import type { Player } from './player';

const VaultTanks = lazy(() => import('../vault/VaultTanks'));

const player: Player = (slot, key) => {
  const session: { run?: VaultRun } = {};
  return { key, slot, play: (props) => <VaultTanks session={session} {...props} /> };
};
export default player;

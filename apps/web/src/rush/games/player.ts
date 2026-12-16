import type { ReactNode } from 'react';
import type { GameSlot } from '../../../../../packages/extensions/src/api.ts';
import type { Flight } from '../activity';
import type { DraftVideo } from '../rhythm/task';
import type { ArcadeSound } from '../sound';

export type { DraftVideo };

export type RollModule = typeof import('../FlightDeck') | null | undefined;
export type GameProps = { flight: Flight; held: boolean; sound: ArcadeSound };
export type Game = {
  key: string;
  slot: GameSlot;
  prepare?: (flight: Flight, roll: RollModule) => void;
  cancel?: () => void;
  dispose?: () => void;
  // The detached window keeps a private session, so its saves vanish on close.
  temporarySaves?: boolean;
  usesPointerLock?: boolean;
  play: (props: GameProps, roll: RollModule, draftVideo?: DraftVideo) => ReactNode;
};
// Each file in this folder default-exports the player for the bundled game of the same name.
export type Player = (slot: GameSlot, key: string) => Game;

import { useLayoutEffect, useRef } from 'react';
import type { Flight } from '../activity';
import type { ArcadeSound } from '../sound';
import { createSession } from './session.js';
import './fonts.css';

export type StratosSession = { current?: ReturnType<typeof createSession> };

export default function Stratos({
  session,
  held,
  flight,
  sound,
}: {
  session: StratosSession;
  held: boolean;
  flight: Flight;
  sound: ArcadeSound;
}) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Keep the detached surface with this catalog entry so docking preserves
    // an unfinished round. No animation or input listeners run while paused.
    const game = (session.current ??= createSession(sound));
    container.current!.append(game.surface);
    game.connect();
    return () => game.disconnect();
  }, [session, sound]);
  useLayoutEffect(() => {
    session.current?.setState(held, flight.economical, sound.volume);
  }, [held, flight.economical, session, sound, sound.volume]);
  return <div ref={container} style={{ height: '100%', overflow: 'hidden' }} />;
}

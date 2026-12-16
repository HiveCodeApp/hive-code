import { useLayoutEffect, useState } from 'react';
import type { PairConfig, PairState } from '../../../../packages/extensions/src/pairs.ts';
import type { Flight } from './activity';
import { useExtensionWorker } from '../useExtensionWorker';
import PulsePairs from './PulsePairs';

export type PairSession = { config: PairConfig; board?: PairState };

export default function PairsGame({
  session,
  flight,
  held,
}: {
  session: PairSession;
  flight: Flight;
  held: boolean;
}) {
  const [state, update] = useState(session.board);
  const { failed, dispatch } = useExtensionWorker('game', (result) => {
    if ('deck' in result) {
      session.board = result;
      if (!held) update(result);
    }
  });
  useLayoutEffect(() => {
    if (!held) update(session.board);
  }, [held, session]);
  useLayoutEffect(() => {
    dispatch.current?.({ op: 'start', config: session.config, resume: session.board });
  }, [dispatch, session]);
  if (failed) return <p role="alert">This game stopped responding. Return to All games to try again.</p>;
  if (!state) return <p role="status">Dealing cards…</p>;
  return (
    <PulsePairs
      state={state}
      flight={flight}
      held={held}
      act={(action) => {
        if (!held) dispatch.current?.({ op: 'play', action });
      }}
    />
  );
}

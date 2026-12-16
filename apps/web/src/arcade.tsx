import { useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ArcadeReceiver } from '../../../packages/contracts/src/updates.ts';
import { parseArcadeFrame, type ArcadeFrame } from '../../../packages/extensions/src/popout.ts';
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './style.css';
import './theme.css';
import './tools.css';
import { ArcadePlayer } from './rush/ArcadePlayer';

const bridge = (window as Window & { hiveArcade?: ArcadeReceiver }).hiveArcade;
function DetachedPlayer({ receiver }: { receiver: ArcadeReceiver }) {
  const [frame, set] = useState<ArcadeFrame>();
  useLayoutEffect(() => {
    let timer: number;
    const unsubscribe = receiver.onFrame((value) => {
      const parsed = parseArcadeFrame(value);
      if (!parsed) return receiver.close();
      set(parsed);
      clearTimeout(timer);
      timer = window.setTimeout(
        () => set((last) => last && { ...last, hold: 'offline', notice: null }),
        6500,
      );
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [receiver]);
  return (
    frame && (
      <ArcadePlayer
        detached
        open
        frame={frame}
        close={() => receiver.close()}
        review={(revision) => receiver.review(revision)}
      />
    )
  );
}
createRoot(document.getElementById('root')!).render(
  bridge ? (
    <DetachedPlayer receiver={bridge} />
  ) : (
    <p role="status">Open Agent Arcade from the Hive desktop app.</p>
  ),
);

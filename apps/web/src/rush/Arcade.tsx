import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Gamepad2, X } from 'lucide-react';
import type { Snapshot, Thread } from '../../../../packages/contracts/src/index.ts';
import { gameEvent } from '../../../../packages/extensions/src/api.ts';
import type { ArcadeFrame, ArcadeNotice } from '../../../../packages/extensions/src/popout.ts';
import type { ArcadeAction } from '../../../../packages/contracts/src/updates.ts';
import { ArcadePlayer } from './ArcadePlayer';
import { ArcadeActivity } from './ArcadeActivity';
import { arcadeNotices, flight } from './activity';
import { gameArt } from './tiles';
import { rhythmTask } from './rhythm/task';

export type ArcadeHandle = { play: (id: string) => void };

// This owner alone resolves the current thread. Detached windows can ask
// to open the displayed notice, never supply a target or an answer.
export function Arcade({
  state,
  thread,
  online,
  navigate,
  manage,
  draftSong,
  ref,
}: {
  state: Snapshot;
  thread?: Thread;
  online: boolean;
  navigate: (id: string) => void;
  manage: () => void;
  draftSong?: (text: string) => void;
  ref?: Ref<ArcadeHandle>;
}) {
  const [open, show] = useState(false);
  const [initial, start] = useState<string>();
  const [pinned, pin] = useState(false);
  const [detached, pop] = useState(false);
  const launch = useRef(0);
  const [error, fail] = useState('');
  const [notices] = useState(arcadeNotices);
  const [notice, setNotice] = useState<ArcadeNotice | null>(null);
  const bridge = window.hiveDesktop?.arcade;
  const watching = open || detached || pinned ? state.threads : undefined;
  useLayoutEffect(() => {
    setNotice(notices.observe(watching, thread));
  }, [notices, watching, thread]);
  const frame: ArcadeFrame = {
    api: 1,
    games: state.extensions?.games ?? [],
    flight: gameEvent(true, flight(state, thread), false).flight,
    hold: online ? 'none' : 'offline',
    notice: online ? notice : null,
  };

  function openGallery(id?: string) {
    pin(false);
    fail('');
    start(id);
    show(true);
  }
  useImperativeHandle(ref, () => ({
    play: (id) => {
      if (detached) {
        ++launch.current;
        bridge?.close();
        pop(false);
      }
      openGallery(id);
    },
  }));

  // Dialog dismissal waits for an animation. Resolve against the latest
  // committed snapshot after that delay, including decisions on another device.
  const pendingReview = useRef<((revision: number) => void) | undefined>(undefined);
  useLayoutEffect(() => {
    pendingReview.current = (revision) => {
      if (!online || !watching) return;
      const id = notices.open(revision);
      if (!id) return;
      navigate(id);
      setNotice(notices.observe(watching, thread));
    };
    return () => {
      pendingReview.current = undefined;
    };
  }, [online, watching, thread, notices, navigate]);
  const review = (revision: number) => pendingReview.current?.(revision);
  const onAction = useEffectEvent((event: ArcadeAction) => {
    if (event === 'closed') pop(false);
    else if (typeof event === 'object' && detached) review(event.review);
    else if (event === 'ready' && detached) bridge?.publish(frame);
  });
  useLayoutEffect(() => {
    if (!bridge) return;
    const remove = bridge.onAction((action) => onAction(action));
    return () => {
      ++launch.current;
      remove();
      bridge.close();
    };
  }, [bridge]);
  // The stream may update on each token. Publish only when a permitted field
  // changes, plus a heartbeat so a detached window can detect a stalled owner.
  const encoded = detached ? JSON.stringify(frame) : '';
  useLayoutEffect(() => {
    if (!bridge || !encoded) return;
    const projection = JSON.parse(encoded) as ArcadeFrame;
    const send = () => bridge.publish(projection);
    send();
    const timer = window.setInterval(send, 2000);
    return () => clearInterval(timer);
  }, [bridge, encoded]);

  async function detach() {
    if (!bridge) return;
    const id = ++launch.current;
    pin(false);
    show(false);
    pop(true);
    if (!(await bridge.open().catch(() => false)) && launch.current === id) {
      pop(false);
      openGallery();
      fail('Couldn’t open a separate window. You can still play here.');
    }
  }
  const docked = frame.games.find((slot) => slot.id === initial);
  return (
    <>
      <button
        className="rush-launch"
        data-tip={detached ? 'Show Agent Arcade' : 'Agent Arcade'}
        aria-label="Open Agent Arcade"
        onClick={() => (detached ? void detach() : openGallery(pinned ? initial : undefined))}
      >
        <Gamepad2 size={17} />
      </button>
      <div
        className="rush-dock"
        data-pinned={pinned}
        inert={!pinned}
        role="region"
        aria-label="Arcade activity"
      >
        <button aria-label="Resume Arcade" onClick={() => openGallery(initial)}>
          {docked ? <span {...gameArt(docked.game)} aria-hidden /> : <Gamepad2 size={15} />}
          <b>{docked?.name ?? 'Agent Arcade'}</b>
        </button>
        <ArcadeActivity frame={frame} review={review} />
        <button aria-label="Unpin activity" onClick={() => pin(false)}>
          <X size={13} />
        </button>
      </div>
      <ArcadePlayer
        open={open}
        draftVideo={
          draftSong &&
          ((url, id) => {
            const task = rhythmTask(url, id);
            if (task) draftSong(task);
          })
        }
        frame={frame}
        initial={initial}
        error={error}
        close={() => show(false)}
        review={review}
        manage={manage}
        detach={bridge && (() => void detach())}
        pin={(id) => {
          start(id);
          pin(true);
        }}
      />
    </>
  );
}

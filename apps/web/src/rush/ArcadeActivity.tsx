import { ArrowUpRight, CircleCheck, MessageCircleMore } from 'lucide-react';
import type { ArcadeFrame } from '../../../../packages/extensions/src/popout.ts';
import { RuntimeText } from '../RuntimeCheck';
import { pilots } from './activity';

const notices = [
  ['reply', 'Waiting for you', MessageCircleMore],
  ['finished', 'Thread finished', CircleCheck],
] as const;

// Share a single slot with the normal activity label. Nothing is placed over
// the game, and a new notice never takes focus from the controls.
export function ArcadeActivity({
  frame: { flight, notice, hold },
  review,
}: {
  frame: ArcadeFrame;
  review: (revision: number) => void;
}) {
  const status =
    hold === 'offline' ? 'Offline' : flight.mode + (flight.count ? ' · ' + flight.count + ' active' : '');
  return (
    <div className="rush-activity" role="status">
      <div className="rush-mode" aria-hidden={!!notice}>
        <i style={{ background: pilots[flight.pilot] }} />
        <RuntimeText text={status} />
      </div>
      {notices.map(([kind, label, Icon]) => (
        <button
          key={kind}
          className="rush-notice"
          data-notice={kind}
          data-tip="Open thread"
          aria-hidden={notice?.kind !== kind}
          inert={notice?.kind !== kind}
          onClick={() => notice?.kind === kind && review(notice.revision)}
        >
          <Icon size={15} aria-hidden />
          <b>{label}</b>
          <ArrowUpRight size={13} aria-hidden />
        </button>
      ))}
    </div>
  );
}

import { useState } from 'react';
import { Shrink } from 'lucide-react';
import type { Thread } from '../../../packages/contracts/src/index.ts';
import { ChatNotice } from './ChatNotice';
import { RuntimeText } from './RuntimeCheck';
import './context-meter.css';

// Don't replay an old completion on reload or when returning to a thread.
export function CompactionNotice({ thread }: { thread?: Thread }) {
  const [initial, seen] = useState(thread?.compactedAt);
  const busy = thread?.active?.compacting;
  if (busy && initial !== thread?.compactedAt) seen(thread?.compactedAt);
  const done = thread?.compactedAt !== undefined && thread.compactedAt !== initial;
  return (
    <ChatNotice
      icon={Shrink}
      timerKey={!busy && done ? String(thread?.compactedAt) : undefined}
      dismissLabel="Dismiss compaction notice"
    >
      {(busy || done) && (
        <div role="status">
          <RuntimeText text={busy ? 'Compacting context…' : 'Context compacted'} />
        </div>
      )}
    </ChatNotice>
  );
}

const tokens = new Intl.NumberFormat();
export function ContextMeter({ thread, hidden }: { thread?: Thread; hidden: boolean }) {
  const hide = !thread || thread.provider === 'demo' || hidden;
  const reading = thread?.contextUsage;
  const busy = thread?.active?.compacting;
  const fraction = reading?.limit ? Math.min(1, reading.used / reading.limit) : undefined;
  const label = busy
    ? 'Compacting context…'
    : reading?.limit
      ? `Context · ${Math.round(fraction! * 100)}% used · ${tokens.format(reading.used)} of ${tokens.format(reading.limit)} tokens`
      : reading
        ? `Context · ${tokens.format(reading.used)} tokens · Limit unavailable`
        : 'Waiting for context usage';
  return (
    <span className="context-slot" hidden={hide} inert={hide}>
      <span
        className="context-meter"
        role="img"
        tabIndex={0}
        aria-label={label}
        data-tip={label}
        data-busy={!!busy}
        data-high={fraction !== undefined && fraction >= 0.9}
      >
        <svg viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r="7" strokeDasharray={fraction === undefined ? '2 2' : undefined} />
          <circle
            cx="10"
            cy="10"
            r="7"
            pathLength="1"
            strokeDasharray="1"
            strokeDashoffset={1 - (fraction ?? 0)}
          />
          <circle cx="10" cy="10" r="7" pathLength="1" strokeDasharray=".32 .68" />
        </svg>
      </span>
    </span>
  );
}

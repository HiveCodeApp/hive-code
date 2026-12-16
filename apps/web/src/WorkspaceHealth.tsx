import { useEffect, useId, useLayoutEffect, useRef, useState, ViewTransition } from 'react';
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  Copy,
  FileText,
  MessageSquare,
  UsersRound,
} from 'lucide-react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import { RuntimeText } from './RuntimeCheck';
import { healthReport, resourceMessage, updateWait, type HealthInput } from './healthReport';

// A draft that cannot be opened (e.g. a deferred history while offline)
// is selectable on request. Its text is never passed to the report builder.
export function WorkspaceHealth({
  state,
  slots,
  local,
  review,
  read,
  discard,
}: {
  state: Snapshot;
  slots: string[];
  local: Omit<HealthInput, 'drafts'>;
  review: (slot: string) => void;
  read: (slot: string) => string;
  discard: (slot: string) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [inspecting, inspect] = useState<string>();
  const preview = useRef<HTMLTextAreaElement>(null);
  const focused = inspecting !== undefined && slots.includes(inspecting) ? inspecting : undefined;
  useEffect(() => {
    if (focused === undefined || !open) return;
    const field = preview.current;
    field?.focus({ preventScroll: true });
    field?.select();
    field?.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [focused, open]);
  const [outcome, setOutcome] = useState<'copied' | 'failed' | 'copying'>();
  useEffect(() => {
    if (!outcome || outcome === 'copying') return;
    const timer = setTimeout(() => setOutcome(undefined), 3000);
    return () => clearTimeout(timer);
  }, [outcome]);
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const el = panel.current;
    let current = true;
    void Promise.allSettled(el.getAnimations().map((a) => a.finished)).then(() => {
      if (current && el.getClientRects().length)
        el.parentElement?.scrollIntoView({
          block: 'nearest',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
    });
    return () => {
      current = false;
    };
  }, [open]);
  const report = healthReport(state, { ...local, drafts: slots.length }, state.render?.now ?? Date.now());
  const { service, update, threads, accounts, editor, hardware } = report;
  const status =
    service === 'storage-failure'
      ? 'Work stopped · unable to save'
      : service === 'offline'
        ? 'Offline · last known state'
        : hardware.reading !== 'current'
          ? resourceMessage[hardware.reading]
          : 'Connected';
  const slotsInUse = report.slots.running;
  const summary = [
    status,
    slotsInUse !== null ? slotsInUse + (slotsInUse === 1 ? ' turn running' : ' turns running') : '',
    slots.length ? slots.length + (slots.length === 1 ? ' draft' : ' drafts') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const attention = [
    threads.approvals && threads.approvals + (threads.approvals === 1 ? ' decision' : ' decisions'),
    threads.quota && threads.quota + ' at limit',
    threads.interrupted && threads.interrupted + ' interrupted',
    threads.failed && threads.failed + ' failed',
  ]
    .filter(Boolean)
    .join(' · ');
  const holds = [
    editor.sending && 'a message is being saved',
    editor.terminal && 'the terminal is running',
    editor.dictating && 'dictation is active',
    editor.drafts && 'there are unsent drafts',
  ].filter(Boolean);
  const restart =
    service === 'storage-failure'
      ? 'Copy your drafts and check storage before reopening Hive.'
      : update === 'ready'
        ? holds.length
          ? 'Restart paused while ' + holds.join(' and ') + '.'
          : 'Close Settings to restart Hive.'
        : update
          ? updateWait[update]
          : '';
  const profiles = accounts
    ? accounts.connected +
      ' connected' +
      (accounts.attention ? ' · ' + accounts.attention + ' need attention' : '')
    : 'Checking…';
  const copy = async () => {
    setOutcome('copying');
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setOutcome('copied');
    } catch {
      setOutcome('failed');
    }
  };
  const threadsById = new Map(state.threads.map((t) => [t.id, t]));
  const orphanedTeam = focused?.startsWith('team:') && !threadsById.has(focused.slice(5));
  return (
    <>
      <button
        className="settings-link health-trigger"
        type="button"
        aria-label="Workspace health"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          inspect(undefined);
          setOpen(!open);
        }}
      >
        <Activity size={17} aria-hidden />
        <span>
          <b>Workspace health</b>
          <small>
            <RuntimeText text={summary} />
          </small>
        </span>
        <ChevronRight size={16} aria-hidden />
      </button>
      <div id={id} className="team-collapse health-panel" hidden={!open} inert={!open} ref={panel}>
        <div className="health-details">
          <dl>
            <div>
              <dt>Work</dt>
              <dd>
                <RuntimeText
                  text={
                    threads.queuedMessages +
                    ' queued · ' +
                    threads.schedules +
                    ' scheduled · ' +
                    threads.sleeping +
                    ' sleeping'
                  }
                />
              </dd>
            </div>
            <div>
              <dt>Needs review</dt>
              <dd>
                <RuntimeText text={attention || 'None'} />
              </dd>
            </div>
            <div>
              <dt>Accounts</dt>
              <dd>
                <RuntimeText text={profiles} />
              </dd>
            </div>
            {report.build !== null && (
              <div>
                <dt>Desktop</dt>
                <dd>Build {report.build}</dd>
              </div>
            )}
          </dl>
          <div className="team-collapse" hidden={!restart} inert={!restart}>
            <p className="health-hold">
              <RuntimeText text={restart} />
            </p>
          </div>
          <div className="team-collapse" hidden={!slots.length} inert={!slots.length}>
            <div className="health-drafts">
              <b>Unsent drafts</b>
              <div role="group" aria-label="Unsent drafts">
                {slots.map((slot) => {
                  const team = slot.startsWith('team:');
                  const target = team ? slot.slice(5) : slot;
                  const thread = threadsById.get(target);
                  const title = target ? thread?.title || 'Unavailable thread' : 'New thread';
                  const previewOnly =
                    service !== 'connected' ||
                    !!thread?.handoff ||
                    !!thread?.pairedRound ||
                    (!team && !!thread?.retired) ||
                    (team && !thread);
                  const Action = previewOnly ? FileText : ArrowUpRight;
                  const Icon = team ? UsersRound : MessageSquare;
                  return (
                    <ViewTransition key={slot || 'new'} default="thread-move">
                      <button
                        type="button"
                        aria-expanded={previewOnly ? focused === slot : undefined}
                        onClick={() =>
                          previewOnly ? inspect(focused === slot ? undefined : slot) : review(slot)
                        }
                      >
                        <Icon size={14} aria-hidden />
                        <span>
                          <RuntimeText text={(team ? 'Team · ' : '') + title} />
                        </span>
                        <Action size={14} aria-hidden />
                      </button>
                    </ViewTransition>
                  );
                })}
              </div>
              <div className="team-collapse" hidden={focused === undefined} inert={focused === undefined}>
                <label className="draft-text">
                  Copy unsent text
                  <textarea
                    ref={preview}
                    readOnly
                    rows={3}
                    value={focused === undefined ? '' : read(focused)}
                    spellCheck={false}
                  />
                </label>
                {orphanedTeam && (
                  <button
                    type="button"
                    disabled={editor.sending}
                    onClick={() => {
                      if (focused && confirm('Clear this unsent team message?')) {
                        discard(focused);
                        inspect(undefined);
                      }
                    }}
                  >
                    Clear unsent team message
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="health-share">
            <small>
              <span role="status">
                <RuntimeText
                  text={
                    outcome === 'copied'
                      ? 'Diagnostics copied.'
                      : outcome === 'failed'
                        ? 'Clipboard unavailable. Check browser permissions.'
                        : 'Copies counts and machine status only. Excludes names, paths and messages.'
                  }
                />
              </span>
            </small>
            <button type="button" onClick={copy} disabled={outcome === 'copying'}>
              <Copy size={14} aria-hidden />
              Copy diagnostics
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

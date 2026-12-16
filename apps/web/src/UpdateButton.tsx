import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { RuntimeText } from './RuntimeCheck';
import type { UpdateAction, UpdateState } from '../../../packages/contracts/src/updates.ts';

export function UpdateButton({
  onVersion,
  onBuild,
  hold,
  waitingFor,
  active,
  readingPosition,
}: {
  onVersion?: (version: string) => void;
  onBuild?: (build: number) => void;
  hold: string;
  waitingFor?: string;
  active?: boolean;
  readingPosition?: () => number | undefined;
}) {
  const [state, set] = useState<UpdateState>(),
    [success, showSuccess] = useState<'updated' | 'current'>();
  const pending = useRef<{ action: UpdateAction } | undefined>(undefined);
  const checking = useRef(false);
  const act = async (action: UpdateAction, expectedBuild?: number) => {
    // A slow poll must never swallow a click or the automatic restart.
    if (pending.current && (pending.current.action !== 'status' || action === 'status')) return;
    if (action === 'download' && expectedBuild === undefined) return;
    const request = (pending.current = { action });
    if (action === 'download') set((current) => current && { ...current, phase: 'downloading' });
    let timer: number | undefined;
    try {
      const reply = window.hiveDesktop?.update?.(
        action,
        expectedBuild,
        action === 'install' ? readingPosition?.() : undefined,
      );
      const next = await Promise.race([
        reply,
        new Promise<undefined>((resolve) => {
          timer = window.setTimeout(resolve, 5000);
        }),
      ]);
      if (pending.current !== request) return;
      if (!next) throw Error('No update response');
      set(next);
      if (next.justUpdated) showSuccess('updated');
      if (next.version) onVersion?.(next.version);
      onBuild?.(next.build);
      if (action === 'check') checking.current = true;
      // Only follow a user-requested check, whether it finishes immediately or on a later poll.
      if (checking.current && next.phase !== 'checking') {
        checking.current = false;
        if (next.phase === 'current') showSuccess('current');
        if (next.phase === 'available') {
          pending.current = undefined;
          void act('download', next.next);
        }
      }
    } catch {
      if (pending.current !== request) return;
      if (action === 'download') set((current) => current && { ...current, phase: 'available' });
      if (action === 'status' && state?.phase === 'downloading') set({ ...state, phase: 'available' });
    } finally {
      clearTimeout(timer);
      if (pending.current === request) pending.current = undefined;
    }
  };
  const phase = state?.phase;
  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => showSuccess(undefined), 2000);
    return () => clearTimeout(timer);
  }, [success]);
  useEffect(() => {
    // Don't accept a new draft between the final readiness check and first paint.
    if (phase !== 'installing') return;
    const root = document.getElementById('root')!;
    root.inert = true;
    return () => {
      root.inert = false;
    };
  }, [phase]);
  useEffect(() => {
    if (!window.hiveDesktop?.update) return;
    if (!phase) void act('status');
    const fast = phase && ['checking', 'downloading', 'waiting', 'ready', 'installing'].includes(phase);
    const timer = setInterval(() => void act('status'), fast ? 600 : 15000);
    return () => clearInterval(timer);
  }, [phase]);
  useEffect(() => {
    if (phase !== 'ready' || hold) return;
    // The desktop may temporarily decline the handoff (e.g. a closing terminal).
    // Keep the verified patch and try again until a hold or phase change.
    const t = setInterval(() => void act('install'), 1500);
    return () => clearInterval(t);
  }, [phase, hold]);
  if (!state || !phase) return null;
  const busy = ['waiting', 'ready', 'downloading'].includes(phase);
  const progress = phase === 'downloading' ? (state.progress ?? 0) : 100;
  const showBars = !success && (busy || phase === 'installing');
  const showDot = !success && ['available', 'manual', 'error'].includes(phase);
  const label = {
    current: 'Check for updates',
    checking: 'Checking for updates…',
    error: 'Retry update check',
    available: 'Update available',
    downloading: 'Downloading · ' + progress + '%',
    waiting: 'Preparing update',
    ready: hold ? 'Update ready' : 'Updating Hive',
    installing: 'Updating Hive',
    manual: 'Download full installer',
  }[phase];
  const title = success === 'updated' ? 'Hive updated' : success ? 'Hive is up to date' : label;
  const current = state.version ? 'Version ' + state.version : 'Build ' + state.build;
  const target = state.nextVersion ? 'Version ' + state.nextVersion : 'Build ' + state.next;
  const upgrade =
    state.version && state.nextVersion
      ? state.version + ' → ' + state.nextVersion
      : state.version || state.nextVersion
        ? current + ' → ' + target
        : current + ' → ' + state.next;
  const detail =
    success || phase === 'current'
      ? current + (state.providers ? ' · ' + state.providers : '')
      : phase === 'available'
        ? upgrade + ' · Click to update'
        : phase === 'downloading'
          ? state.detail || upgrade
          : phase === 'ready' && hold
            ? hold
            : phase === 'waiting'
              ? waitingFor || 'Checking whether Hive can restart.'
              : phase === 'manual'
                ? 'Open the release page to download the full Windows installer.'
                : busy
                  ? state.detail || target
                  : state.detail;
  const click = () => {
    if (busy || phase === 'checking' || phase === 'installing') return;
    showSuccess(undefined);
    if (phase === 'manual') return void act('help');
    if (phase === 'available') return void act('download', state.next);
    void act('check');
  };
  return (
    <div className={'updater ' + phase + (success ? ' success' : '')}>
      <button
        className="utility"
        aria-disabled={busy || phase === 'checking' || phase === 'installing'}
        aria-label={title}
        aria-describedby="update-hint"
        onClick={click}
      >
        {/* Keep both sides of each transition mounted so a new action can reverse it. */}
        <span className="update-arrows" aria-hidden hidden={showBars}>
          <RefreshCw className={!success && phase === 'checking' ? 'spinning' : undefined} size={16} />
        </span>
        <span
          className="update-bars"
          aria-hidden
          hidden={!showBars}
          style={{ '--download': progress + '%' } as CSSProperties}
        >
          {[0, 1, 2, 3, 4].map((index) => (
            <i key={index} style={{ '--index': index } as CSSProperties} />
          ))}
        </span>
        <span className="update-dot" aria-hidden hidden={!showDot} />
        <span className="update-check" aria-hidden hidden={!success}>
          <Check size={10} strokeWidth={3.5} />
        </span>
      </button>
      <span id="update-hint" className="hive-tip" role="tooltip" aria-live="polite">
        <strong>
          <RuntimeText text={title} />
        </strong>
        <RuntimeText text={detail ?? ''} />
        <span className="team-collapse" hidden={phase !== 'available'}>
          Hive will also check installed Codex and Claude Code tools for updates.
          <span className="team-collapse" hidden={!active}>
            Hive will save and resume active threads. Pending approvals will need a new decision.
          </span>
        </span>
      </span>
    </div>
  );
}

import { apiPath } from '../api';
import { startTransition, useEffect, useRef, useState, ViewTransition } from 'react';
import { Check, Copy, Fingerprint, Smartphone } from 'lucide-react';
import './phone-settings.css';
import { OfferVoice } from './OfferVoice';

type Role = 'watch' | 'control';
type PhoneDevice = {
  id: string;
  name: string;
  fingerprint: string;
  role: Role;
  createdAt: number;
  alerts?: { enabled: boolean; subscribed: boolean };
};
type OwnerState = {
  project: string;
  machine: string;
  path: string;
  invite: { code: string; expiresAt: number; role: Role } | null;
  pending: PhoneDevice | null;
  devices: PhoneDevice[];
};
type Action =
  | { kind: 'invite'; role: Role }
  | { kind: 'cancel' }
  | { kind: 'approve' | 'reject'; id: string; role: Role; createdAt: number }
  | { kind: 'revoke'; id: string }
  | { kind: 'alerts'; id: string; enabled: boolean };
type Dispatch = (action: Action) => void;

const labels = { watch: 'Watch', control: 'Control' };
const scope = {
  watch: 'Read this project’s chats, approvals and diffs.',
  control:
    'Read this project’s chats, approvals and diffs. Send prompts with connected accounts, steer agents, stop swarms and approve commands.',
};
const group = (hex: string) => hex.replace(/(.{4})(?=.)/g, '$1 ');

function update(change: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) change();
  else startTransition(change);
}

// One request at a time. A click interrupts an outstanding poll, never another write.
function usePhones() {
  const [state, setState] = useState<OwnerState>();
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [failed, setFailed] = useState(false);
  const dispatch = useRef<Dispatch | null>(null);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let request: AbortController | undefined;
    let write: Action | undefined;
    let previous = '';
    async function refresh() {
      if (!active || request || (!write && document.hidden)) return;
      const action = write;
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch(apiPath('/api/phones'), {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          ...(action && {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(action),
          }),
        });
        if (!response.ok) throw Error();
        const next: OwnerState = await response.json();
        if (!active || controller.signal.aborted) return;
        const snapshot = JSON.stringify(next);
        const changed = previous !== snapshot;
        previous = snapshot;
        update(() => {
          setStale(false);
          if (changed) {
            setState(next);
            setFailed(false);
          }
        });
      } catch {
        if (active && !controller.signal.aborted) {
          update(() => {
            if (action) setFailed(true);
            setStale(true);
          });
        }
      } finally {
        request = undefined;
        if (!active) return;
        if (action) {
          write = undefined;
          update(() => setBusy(false));
        }
        if (write) void refresh();
        else if (!document.hidden) timer = window.setTimeout(refresh, 2000);
      }
    }
    dispatch.current = (action) => {
      if (write || document.hidden) return;
      write = action;
      setFailed(false);
      setBusy(true);
      window.clearTimeout(timer);
      if (request) request.abort();
      else void refresh();
    };
    function visibility() {
      window.clearTimeout(timer);
      if (!document.hidden) void refresh();
      else if (!write) request?.abort();
    }
    document.addEventListener('visibilitychange', visibility);
    void refresh();
    return () => {
      active = false;
      dispatch.current = null;
      window.clearTimeout(timer);
      request?.abort();
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  return { state, busy, stale, failed, send: (action: Action) => dispatch.current?.(action) };
}

function ChooseAccess({ send }: { send: Dispatch }) {
  const [role, select] = useState<Role>('watch');
  return (
    <>
      <div className="phone-access-row">
        <div className="segments" role="group" aria-label="Phone access level">
          {(['watch', 'control'] as const).map((level) => (
            <button key={level} aria-pressed={role === level} onClick={() => update(() => select(level))}>
              {labels[level]}
            </button>
          ))}
        </div>
        <button className="gold" onClick={() => send({ kind: 'invite', role })}>
          Pair phone
        </button>
      </div>
      <p aria-live="polite">{scope[role]}</p>
    </>
  );
}

function Invitation({
  invite,
  path,
  send,
}: {
  invite: NonNullable<OwnerState['invite']>;
  path: string;
  send: Dispatch;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState<'copied' | 'manual'>();
  const [expired, setExpired] = useState(() => Date.now() >= invite.expiresAt);
  useEffect(() => {
    const timer = window.setTimeout(() => update(() => setExpired(true)), invite.expiresAt - Date.now());
    return () => window.clearTimeout(timer);
  }, [invite.expiresAt]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.code);
      update(() => setCopied('copied'));
    } catch {
      input.current?.select();
      update(() => setCopied('manual'));
    }
  }
  if (expired) return <small role="status">Invitation expired.</small>;
  return (
    <>
      <div className="phone-access-row">
        <b>{labels[invite.role]} invitation</b>
        <small>Expires at {new Date(invite.expiresAt).toLocaleTimeString()}</small>
      </div>
      <p>
        On your phone, open <code>{path}</code> through a private SSH tunnel using the phone’s local port.
        Enter this one-time code.
      </p>
      <textarea
        ref={input}
        rows={1}
        aria-label="Phone pairing code"
        autoComplete="off"
        translate="no"
        readOnly
        spellCheck={false}
        value={group(invite.code)}
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className="phone-access-row">
        <button className="phone-access-secondary" aria-label="Copy pairing code" onClick={copy}>
          {copied === 'copied' ? <Check size={14} /> : <Copy size={14} />}
          {copied === 'copied' ? 'Copied' : 'Copy code'}
        </button>
        <button onClick={() => send({ kind: 'cancel' })}>Cancel invitation</button>
      </div>
      {copied === 'manual' && <small role="status">Code selected. Copy it with your keyboard.</small>}
    </>
  );
}

function Identity({ phone }: { phone: PhoneDevice }) {
  return (
    <div className="phone-access-identity">
      <bdi>{phone.name}</bdi>
      <span>{labels[phone.role]}</span>
      <code aria-label={'Phone fingerprint ' + group(phone.fingerprint)}>
        <Fingerprint size={14} aria-hidden />
        {group(phone.fingerprint)}
      </code>
    </div>
  );
}

function ConfirmPhone({ phone, send }: { phone: PhoneDevice; send: Dispatch }) {
  const [matched, confirm] = useState(false);
  const { id, role, createdAt } = phone;
  const decide = (kind: 'approve' | 'reject') => send({ kind, id, role, createdAt });
  return (
    <>
      <b role="status">Check that the fingerprints match on both devices.</b>
      <Identity phone={phone} />
      <p>{scope[phone.role]}</p>
      <label>
        <input type="checkbox" checked={matched} onChange={(event) => confirm(event.target.checked)} />
        Fingerprints match
      </label>
      <div className="phone-access-row">
        <button className="gold" disabled={!matched} onClick={() => decide('approve')}>
          Approve phone
        </button>
        <button onClick={() => decide('reject')}>Reject phone</button>
      </div>
    </>
  );
}

function PairedPhone({ phone, send }: { phone: PhoneDevice; send: Dispatch }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <ViewTransition default="thread-move">
      <div className="phone-access-row phone-access-device">
        <Identity phone={phone} />
        {confirm ? (
          <div className="phone-access-row">
            <button className="danger" onClick={() => send({ kind: 'revoke', id: phone.id })}>
              Confirm revocation
            </button>
            <button onClick={() => update(() => setConfirm(false))}>Cancel</button>
          </div>
        ) : (
          <button
            className="danger"
            aria-label={'Revoke access for ' + phone.name}
            onClick={() => update(() => setConfirm(true))}
          >
            Revoke access
          </button>
        )}
        <div className="alert-access">
          <label>
            <input
              type="checkbox"
              checked={!!phone.alerts?.enabled}
              onChange={(event) => send({ kind: 'alerts', id: phone.id, enabled: event.target.checked })}
            />
            Allow approval alerts for {phone.name}
          </label>
          {phone.alerts?.enabled && (
            <small>
              {phone.alerts.subscribed ? 'Enabled on phone.' : 'Enable alerts in the Hive mobile app too.'}{' '}
              Expo receives only a notification token and a generic alert.
            </small>
          )}
        </div>
      </div>
    </ViewTransition>
  );
}

function Owner() {
  const { state, send, busy, stale, failed } = usePhones();
  const pending = state?.pending;
  const controls = state?.devices.filter((p) => p.role === 'control') ?? [];
  return (
    <ViewTransition default="thread-move">
      <fieldset disabled={busy || stale} aria-busy={busy}>
        {!state && !stale && <small role="status">Checking paired phones…</small>}
        {state && !stale && (
          <>
            <p>
              <bdi>{state.project}</bdi> on <bdi>{state.machine}</bdi>
            </p>
            {pending ? (
              <ConfirmPhone key={pending.id + pending.role + pending.createdAt} phone={pending} send={send} />
            ) : state.invite ? (
              <Invitation key={state.invite.expiresAt} invite={state.invite} path={state.path} send={send} />
            ) : state.devices.length >= 12 ? (
              <p>Revoke a phone’s access to pair another.</p>
            ) : (
              <ChooseAccess send={send} />
            )}
          </>
        )}
        {stale ? (
          <small role="alert">Couldn’t refresh phone access. Reconnecting…</small>
        ) : failed ? (
          <small role="alert">Couldn’t update phone access. Check the current pairing and try again.</small>
        ) : null}
        {state?.devices.map((phone) => (
          <PairedPhone key={phone.id} phone={phone} send={send} />
        ))}
        {!!controls.length && !stale && <OfferVoice phones={controls} />}
      </fieldset>
    </ViewTransition>
  );
}

export function PhoneSettings({ online, visible }: { online: boolean; visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="phone-access" role="group" aria-label="Phone access">
      <div className="phone-access-heading">
        <Smartphone size={16} aria-hidden />
        Phone access
      </div>
      {online ? <Owner /> : <small>Reconnect to Hive to manage paired phones.</small>}
    </div>
  );
}

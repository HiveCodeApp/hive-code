import { apiPath } from '../api';
import { startTransition, useEffect, useRef, useState, ViewTransition } from 'react';
import { Check, Copy, Fingerprint, Smartphone } from 'lucide-react';
import './phone-settings.css';
import { OfferVoice } from './OfferVoice';
import {
  phoneAddress,
  type PhoneOwnerDevice,
  type PhoneOwnerState,
} from '../../../../packages/contracts/src/phone.ts';

type Role = PhoneOwnerDevice['role'];
type Action =
  | { kind: 'invite'; role: Role }
  | { kind: 'address'; address: string | null }
  | { kind: 'cancel' }
  | { kind: 'approve' | 'reject'; id: string; role: Role; createdAt: number; scope: PhoneOwnerState['scope'] }
  | { kind: 'revoke'; id: string }
  | { kind: 'alerts'; id: string; enabled: boolean };
type Dispatch = (action: Action) => void;

const labels = { watch: 'Watch', control: 'Control' };
function permissions(role: Role, scope: PhoneOwnerState['scope']) {
  if (scope === 'computer')
    return role === 'watch'
      ? 'Read chats, questions and diffs in every project on this computer. Only open projects appear on the phone.'
      : 'Open and work in every project on this computer. Read chats and diffs, send prompts with connected accounts, steer or stop agents and approve commands.';
  return role === 'watch'
    ? 'Read this project’s chats, approvals and diffs.'
    : 'Read this project’s chats, approvals and diffs. Send prompts with connected accounts, steer agents, stop swarms and approve commands.';
}
const group = (hex: string) => hex.replace(/(.{4})(?=.)/g, '$1 ');

function update(change: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) change();
  else startTransition(change);
}

// One request at a time. A click interrupts an outstanding poll, never another write.
function usePhones() {
  const [state, setState] = useState<PhoneOwnerState>();
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rejectedAddress, rejectAddress] = useState<string>();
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
        if (action?.kind === 'address' && response.status === 400) {
          update(() => rejectAddress(action.address ?? undefined));
          return;
        }
        if (!response.ok) throw Error();
        const next: PhoneOwnerState = await response.json();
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
      rejectAddress(undefined);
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
  return {
    state,
    busy,
    stale,
    failed,
    rejectedAddress,
    send: (action: Action) => dispatch.current?.(action),
  };
}

function ChooseAccess({ send, scope }: { send: Dispatch; scope: PhoneOwnerState['scope'] }) {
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
      <ViewTransition>
        <p aria-live="polite">{permissions(role, scope)}</p>
      </ViewTransition>
    </>
  );
}

function Invitation({ invite, send }: { invite: NonNullable<PhoneOwnerState['invite']>; send: Dispatch }) {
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
      <p>Enter this one-time code on your phone.</p>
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

function Identity({ phone }: { phone: PhoneOwnerDevice }) {
  return (
    <div className="phone-access-identity">
      <bdi>{phone.name}</bdi>
      <span>{labels[phone.role]}</span>
      {phone.project && (
        <span>
          Only <bdi>{phone.project}</bdi>
        </span>
      )}
      <code aria-label={'Phone fingerprint ' + group(phone.fingerprint)}>
        <Fingerprint size={14} aria-hidden />
        {group(phone.fingerprint)}
      </code>
    </div>
  );
}

function ConfirmPhone({
  phone,
  send,
  scope,
}: {
  phone: PhoneOwnerDevice;
  send: Dispatch;
  scope: PhoneOwnerState['scope'];
}) {
  const [matched, confirm] = useState(false);
  const { id, role, createdAt } = phone;
  const decide = (kind: 'approve' | 'reject') => send({ kind, id, role, createdAt, scope });
  return (
    <>
      <b role="status">Check that the fingerprints match on both devices.</b>
      <Identity phone={phone} />
      <p>{permissions(phone.role, scope)}</p>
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

function PairedPhone({ phone, send }: { phone: PhoneOwnerDevice; send: Dispatch }) {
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

function PhoneAddress({
  state,
  send,
  rejected,
}: {
  state: PhoneOwnerState;
  send: Dispatch;
  rejected?: string;
}) {
  const { address, path } = state;
  const [editing, edit] = useState(false);
  const [draft, setDraft] = useState(address ?? '');
  const [invalid, warn] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const problem = invalid || (!!rejected && phoneAddress(draft) === rejected);
  function toggle() {
    setDraft(address ?? '');
    warn(false);
    edit(!editing);
    if (editing) trigger.current?.focus();
  }
  useEffect(() => {
    if (editing) input.current?.focus({ preventScroll: true });
  }, [editing]);
  return (
    <section className="phone-address">
      <div className="phone-access-row">
        <b>Open on your phone</b>
        <button
          ref={trigger}
          type="button"
          className="phone-access-secondary"
          aria-expanded={editing}
          onClick={toggle}
        >
          {address ? 'Change private address' : 'Set private address'}
        </button>
      </div>
      <code dir="ltr">{path}</code>
      <p>
        {address
          ? 'This private address opens only the phone companion. Changing or removing it disconnects phones using it.'
          : 'Use a private SSH tunnel and replace the port with the local port on your phone.'}
      </p>
      <div className="phone-address-editor" inert={!editing}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const origin = phoneAddress(draft);
            if (!origin) return update(() => warn(true));
            if (origin === address) return toggle();
            send({ kind: 'address', address: origin });
          }}
        >
          <label htmlFor="private-phone-address">Private HTTPS address</label>
          <input
            id="private-phone-address"
            ref={input}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            dir="ltr"
            maxLength={300}
            value={draft}
            placeholder="https://studio.example.test:8443"
            aria-invalid={problem}
            aria-describedby={problem ? 'phone-address-error' : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              if (invalid) update(() => warn(false));
            }}
          />
          {problem && (
            <p id="phone-address-error" role="alert">
              Enter a private HTTPS address with a host name and optional port. Leave off any path except
              /phone.
            </p>
          )}
          {!address && (
            <>
              <p>
                For Tailscale, run this on <bdi>{state.machine}</bdi> and enter the address it prints.
              </p>
              <code dir="ltr">tailscale serve --bg --https=8443 http://127.0.0.1:{new URL(path).port}</code>
            </>
          )}
          <p>Use Tailscale Serve. Never use Funnel because it makes the address public.</p>
          <div className="phone-access-row">
            <button type="submit" className="gold">
              Save address
            </button>
            <button type="button" onClick={toggle}>
              Cancel
            </button>
            {address && (
              <button
                type="button"
                className="danger"
                onClick={() => send({ kind: 'address', address: null })}
              >
                Remove address
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}

function Owner({ canOfferVoice }: { canOfferVoice: boolean }) {
  const { state, send, busy, stale, failed, rejectedAddress } = usePhones();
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
            <PhoneAddress key={state.address ?? ''} state={state} send={send} rejected={rejectedAddress} />
            {pending ? (
              <ConfirmPhone
                key={state.scope + pending.id + pending.role + pending.createdAt}
                phone={pending}
                scope={state.scope}
                send={send}
              />
            ) : state.invite ? (
              <Invitation key={state.invite.expiresAt} invite={state.invite} send={send} />
            ) : state.devices.filter((phone) => !phone.project).length >= 12 ? (
              <p>Revoke a phone’s access to pair another.</p>
            ) : (
              <ChooseAccess scope={state.scope} send={send} />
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
        {!!controls.length &&
          !stale &&
          (canOfferVoice ? (
            <OfferVoice phones={controls} />
          ) : (
            <small>Offer phone transcription from the project Hive started with.</small>
          ))}
      </fieldset>
    </ViewTransition>
  );
}

export function PhoneSettings({
  online,
  visible,
  canOfferVoice,
}: {
  online: boolean;
  visible: boolean;
  canOfferVoice: boolean;
}) {
  if (!visible) return null;
  return (
    <div className="phone-access" role="group" aria-label="Phone access">
      <div className="phone-access-heading">
        <Smartphone size={16} aria-hidden />
        Phone access
      </div>
      {online ? (
        <Owner canOfferVoice={canOfferVoice} />
      ) : (
        <small>Reconnect to Hive to manage paired phones.</small>
      )}
    </div>
  );
}

import { apiPath } from './api';
import { SnippetCheck } from './SnippetCheck';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, FolderSync, Link2, RefreshCw, ShieldCheck } from 'lucide-react';
import type { DeviceAction, DeviceState } from '../../../packages/contracts/src/device-link.ts';
import './device-link.css';

type State = DeviceState & { sync: { folder: string; error?: string; lastSync: number | null } };
type Action = DeviceAction | { kind: 'sync'; folder: string };
type Step = 'home' | 'invite' | 'join' | 'response';

function PrivateCode({ code, label }: { code: string; label: 'Invitation' | 'Response' }) {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'copied' | 'manual'>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setStatus('copied');
    } catch {
      input.current?.select();
      setStatus('manual');
    }
  };
  return (
    <>
      <div className="link-row">
        <input
          ref={input}
          className="link-code"
          aria-label={label + ' code'}
          value={code}
          readOnly
          onFocus={(e) => e.currentTarget.select()}
        />
        <button className="link-secondary" aria-label={'Copy ' + label.toLowerCase()} onClick={copy}>
          {status === 'copied' ? <Check size={14} /> : <Copy size={14} />}
          {status === 'copied' ? 'Copied' : 'Copy'}
        </button>
      </div>
      {status === 'manual' && <small role="status">Code selected. Use your keyboard to copy it.</small>}
    </>
  );
}

function Pairing() {
  const [state, setState] = useState<State>();
  const [step, setStep] = useState<Step>('home');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [verified, verify] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function go(next: Step) {
    setStep(next);
    setCode('');
    setName('');
    verify('');
    setConfirm('');
    setError('');
    // Generated codes belong only to the step that produced them.
    setState((old) => old && { ...old, code: undefined, expiresAt: undefined });
  }
  async function run(action: Action, signal?: AbortSignal) {
    setBusy(true);
    setError('');
    try {
      const result = await fetch(apiPath('/api/pairing'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(action),
        signal,
      });
      if (!result.ok) throw Error();
      const next: State = await result.json();
      if (signal?.aborted) return;
      if (action.kind === 'sync' || action.kind === 'state') setFolder(next.sync.folder);
      go(action.kind === 'invite' ? 'invite' : action.kind === 'join' ? 'response' : 'home');
      setState(next);
    } catch {
      if (!signal?.aborted)
        setError(
          action.kind === 'join' || action.kind === 'submit'
            ? 'Check that you pasted the complete code and the invitation is still valid.'
            : action.kind === 'sync'
              ? 'Check that the folder exists and Hive can read and write to it.'
              : 'Couldn’t update pairing. Check your connection and try again.',
        );
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void run({ kind: 'state' }, controller.signal);
    return () => controller.abort();
  }, []);
  const expires = state?.expiresAt;
  useEffect(() => {
    if (!expires || (step !== 'invite' && step !== 'response')) return;
    const timer = setTimeout(
      () => {
        go('home');
        setError(
          step === 'response'
            ? 'The code expired. If you haven’t sent the response yet, ask for a new invitation.'
            : 'Invitation expired. Create a new invitation to continue.',
        );
      },
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expires, step]);

  const join = step === 'join';
  const codeLabel = join ? 'Invitation code' : 'Response code';
  const sync = state?.sync;
  return (
    <fieldset disabled={busy} className="link-body" aria-label="Pairing controls">
      {!state &&
        (error ? (
          <button className="link-secondary" onClick={() => void run({ kind: 'state' })}>
            Retry
          </button>
        ) : (
          <small role="status">Checking paired machines…</small>
        ))}
      {state && (
        <>
          {step === 'home' ? (
            <>
              <div className="link-row">
                <p>Pairing shares signed hardware and activity reports without granting remote control.</p>
                <button
                  data-tip="Refresh pairing"
                  aria-label="Refresh pairing"
                  onClick={() => void run({ kind: 'state' })}
                >
                  <RefreshCw size={14} className={busy ? 'spinning' : ''} />
                </button>
              </div>
              {state.devices.map((device) => (
                <div key={device.id} className="link-item">
                  <div className="link-row">
                    <b>{device.name}</b>
                    <small>{device.status === 'pending' ? 'Awaiting approval' : 'Trusted'}</small>
                  </div>
                  <code>{device.fingerprint}</code>
                  {device.status === 'pending' ? (
                    <>
                      <p>Check that both computers show the same fingerprint.</p>
                      <label className="link-verify">
                        <input
                          type="checkbox"
                          checked={verified === device.id}
                          onChange={(e) => verify(e.target.checked ? device.id : '')}
                        />
                        Fingerprints match
                      </label>
                      <div className="link-row">
                        <button
                          className="gold"
                          disabled={verified !== device.id}
                          onClick={() => void run({ kind: 'approve', id: device.id })}
                        >
                          Approve
                        </button>
                        <button onClick={() => void run({ kind: 'reject', id: device.id })}>Reject</button>
                      </div>
                    </>
                  ) : confirm === device.id ? (
                    <>
                      <p>Revoking permanently blocks this machine’s current key.</p>
                      <div className="link-row">
                        <button
                          className="link-remove"
                          onClick={() => void run({ kind: 'revoke', id: device.id })}
                        >
                          Confirm revocation
                        </button>
                        <button onClick={() => setConfirm('')}>Cancel</button>
                      </div>
                    </>
                  ) : (
                    <button className="link-remove" onClick={() => setConfirm(device.id)}>
                      Revoke
                    </button>
                  )}
                </div>
              ))}
              {state.targets.map((id) => (
                <div key={id} className="link-item">
                  <b>Report destination</b>
                  <code>{id}</code>
                  {confirm === id ? (
                    <div className="link-row">
                      <button className="link-remove" onClick={() => void run({ kind: 'leave', id })}>
                        Confirm disconnect
                      </button>
                      <button onClick={() => setConfirm('')}>Cancel</button>
                    </div>
                  ) : (
                    <button className="link-remove" onClick={() => setConfirm(id)}>
                      Disconnect
                    </button>
                  )}
                </div>
              ))}
              <div className="link-row link-actions">
                <button className="gold" onClick={() => void run({ kind: 'invite' })}>
                  Create invitation
                </button>
                <button className="link-secondary" onClick={() => go('join')}>
                  Join with code
                </button>
              </div>
              <button className="link-resume" onClick={() => go('invite')}>
                I have a response code
              </button>
            </>
          ) : (
            <>
              <div className="link-row">
                <b>
                  {step === 'response' ? 'Return the response' : join ? 'Join with code' : 'Invite a machine'}
                </b>
                <button onClick={() => go('home')}>{step === 'response' ? 'Done' : 'Back'}</button>
              </div>
              {step === 'invite' && state.code && (
                <>
                  <p>
                    Share this one-time code privately. On the other computer, choose <b>Join with code</b> in
                    Machine pairing.
                  </p>
                  <PrivateCode code={state.code} label="Invitation" />
                  {expires && <small>Expires at {new Date(expires).toLocaleTimeString()}</small>}
                </>
              )}
              {step === 'response' && state.code ? (
                <>
                  <p>
                    Paste this response on the inviting computer. Verify the fingerprint below before
                    approving.
                  </p>
                  <PrivateCode code={state.code} label="Response" />
                  <div className="link-fingerprint">
                    <ShieldCheck size={15} />
                    This computer<code>{state.fingerprint}</code>
                  </div>
                </>
              ) : (
                <form
                  autoComplete="off"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      join
                        ? { kind: 'join', name: name.trim(), code: code.trim() }
                        : { kind: 'submit', code: code.trim() },
                    );
                  }}
                >
                  {join && (
                    <>
                      <p>
                        Only use codes from trusted computers. With sync on, creating a response starts
                        sharing this machine’s reports.
                      </p>
                      <label>
                        Machine name
                        <input
                          maxLength={64}
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Office PC"
                        />
                      </label>
                    </>
                  )}
                  <label>
                    {codeLabel}
                    <input
                      className="link-code"
                      maxLength={4096}
                      value={code}
                      required
                      spellCheck={false}
                      autoCapitalize="none"
                      onChange={(e) => setCode(e.target.value)}
                      placeholder={'Paste the ' + codeLabel.toLowerCase()}
                    />
                  </label>
                  <button className="gold" disabled={!code.trim() || (join && !name.trim())}>
                    {join ? 'Create response' : 'Review response'}
                  </button>
                </form>
              )}
            </>
          )}
          {step === 'home' && sync && (
            <>
              <div className="link-sync">
                <b>
                  <FolderSync size={15} />
                  Automatic reports <small>Optional</small>
                </b>
                <p>
                  On each computer, enter the local path to the same private synced folder. Anyone with access
                  can read the reports.
                </p>
                <label>
                  Shared folder
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    value={folder}
                    onChange={(e) => setFolder(e.target.value)}
                    placeholder="Existing folder path"
                  />
                </label>
                <div className="link-row">
                  <button
                    className="link-secondary"
                    disabled={folder.trim() === sync.folder}
                    onClick={() => void run({ kind: 'sync', folder: folder.trim() })}
                  >
                    Save folder
                  </button>
                  {sync.folder && (
                    <button onClick={() => void run({ kind: 'sync', folder: '' })}>Disable sync</button>
                  )}
                </div>
                {sync.error ? (
                  <small role="alert">{sync.error}</small>
                ) : (
                  sync.folder && (
                    <small role="status">
                      {sync.lastSync
                        ? 'Last sync ' + new Date(sync.lastSync).toLocaleString()
                        : 'Waiting for the first sync'}
                    </small>
                  )
                )}
              </div>
              {sync.folder && state.devices.some((d) => d.status === 'trusted') && (
                <SnippetCheck
                  key={JSON.stringify([sync.folder, state.devices.map((d) => d.id), state.targets])}
                  devices={state.devices}
                />
              )}
              <div className="link-fingerprint">
                <ShieldCheck size={15} />
                This computer<code>{state.fingerprint}</code>
              </div>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}

export function DeviceLink() {
  const [open, setOpen] = useState(false);
  return (
    <div className="device-link">
      <button className="link-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Link2 size={16} />
        Machine pairing
        <ChevronDown size={14} />
      </button>
      {open && <Pairing />}
    </div>
  );
}

import { apiPath } from './api';
import { Dropdown } from './Dropdown';
import { useEffect, useState } from 'react';
import { BadgeCheck, Copy, LockKeyhole } from 'lucide-react';
import type { DeviceState } from '../../../packages/contracts/src/device-link.ts';
import type { SnippetState, SnippetAction } from '../../../packages/contracts/src/snippet.ts';

const example = '// TODO: format the total\nconsole.log(total)';
async function request(body: SnippetAction, signal?: AbortSignal): Promise<SnippetState> {
  const response = await fetch(apiPath('/api/snippet'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw Error();
  return response.json();
}

export function SnippetCheck({ devices }: Pick<DeviceState, 'devices'>) {
  const machines = devices.filter((d) => d.status === 'trusted');
  const [selected, select] = useState('');
  const [receive, receiving] = useState(false);
  const [text, edit] = useState(example);
  const [code, enter] = useState('');
  const [state, set] = useState<SnippetState>();
  const [error, warn] = useState('');
  const [busy, wait] = useState(false);
  const [copied, copy] = useState(false);
  const peer = machines.find((d) => d.id === selected) ?? machines[0];
  const current = state && state.phase !== 'idle' ? state : null;
  const active = current?.phase === 'waiting' || current?.phase === 'checking';
  const clean = code.toLowerCase().replace(/[\s-]/g, '');
  const bytes = new TextEncoder().encode(text).length;
  const invalid = receive
    ? !/^[0-9a-f]{12}$/.test(clean)
    : !text.trim() || bytes > 8192 || /[\x00-\x08\x0b-\x1f\x7f]/.test(text);
  useEffect(() => {
    if (state && !active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function refresh() {
      try {
        const result = await request({ kind: 'status' }, signal);
        if (!signal.aborted) {
          set(result);
          warn('');
        }
      } catch {
        if (!signal.aborted) warn('Couldn’t reach this machine. Retrying…');
      }
      if (!signal.aborted) timer = window.setTimeout(refresh, 1000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [!!state, active]);
  async function run(action: SnippetAction) {
    warn('');
    wait(true);
    try {
      const next = await request(action);
      set(next);
      enter('');
      copy(false);
      edit(example);
    } catch {
      warn(
        'Check both machines are paired, have spare capacity and share the same sync folder. Refresh pairing to retry.',
      );
    } finally {
      wait(false);
    }
  }
  if (!peer) return null;
  return (
    <section className="link-sync snippet" aria-label="Encrypted snippet check">
      <b>
        <LockKeyhole size={15} />
        Encrypted snippet check
      </b>
      {current ? (
        <>
          <div className="link-row">
            {current.phase === 'done' && <BadgeCheck size={16} />}
            <b>{machines.find((m) => m.id === current.peer)?.name ?? 'Other machine'}</b>
            <small>{current.role === 'sender' ? 'Sender view' : 'Receiver view'}</small>
          </div>
          <p role="status">{current.message}</p>
          {current.code && (
            <div className="link-row">
              <code aria-label="Check code">{current.code.match(/.{4}/g)?.join('-')}</code>
              <button
                className="link-secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(current.code!);
                    copy(true);
                  } catch {
                    warn('Select the code and copy it manually.');
                  }
                }}
              >
                <Copy size={13} />
                {copied ? 'Copied' : 'Copy code'}
              </button>
            </div>
          )}
          {current.findings && (
            <div className="snippet-results">
              {current.findings.length === 0 && <p>No matches for the four rules.</p>}
              {current.findings.map((f, i) => (
                <div key={i}>
                  <code>Line {f.line}</code> {f.message}
                </div>
              ))}
              {current.findings.length === 64 && <small>Showing the first 64 matches.</small>}
            </div>
          )}
          <button
            disabled={busy}
            className="link-secondary"
            onClick={() => void run({ kind: 'stop', run: current.run })}
          >
            {active ? 'Cancel check' : 'Done'}
          </button>
        </>
      ) : (
        <>
          <p>
            Pair both ways first. The receiving computer checks for TODOs, debug logs, eval and long lines
            without using AI or accessing your project.
          </p>
          <div className="link-row snippet-tabs">
            <button aria-pressed={!receive} onClick={() => receiving(false)}>
              Send snippet
            </button>
            <button aria-pressed={receive} onClick={() => receiving(true)}>
              Receive snippet
            </button>
          </div>
          {machines.length > 1 ? (
            <label>
              Paired machine
              <Dropdown
                value={peer.id}
                onChange={select}
                aria-label="Paired machine"
                options={machines.map((m) => ({
                  value: m.id,
                  label: m.name + ' · ' + m.fingerprint.slice(0, 9),
                }))}
              />
            </label>
          ) : (
            <small>
              {receive ? 'From' : 'To'} {peer.name} · {peer.fingerprint.slice(0, 9)}
            </small>
          )}
          {receive ? (
            <label>
              Check code
              <input
                autoComplete="off"
                spellCheck={false}
                value={code}
                maxLength={20}
                placeholder="abcd-1234-ef56"
                onChange={(e) => enter(e.target.value)}
              />
            </label>
          ) : (
            <>
              <label>
                Snippet
                <textarea
                  rows={3}
                  autoComplete="off"
                  spellCheck={false}
                  value={text}
                  maxLength={8192}
                  onChange={(e) => edit(e.target.value.replace(/\r\n?/g, '\n'))}
                />
              </label>
              <small>
                The other machine can read this text. Omit secrets. {bytes.toLocaleString()} / 8,192 bytes
              </small>
            </>
          )}
          <button
            className="link-secondary"
            disabled={invalid || busy || !state}
            onClick={() =>
              void run(
                receive
                  ? { kind: 'receive', peer: peer.id, code: clean }
                  : { kind: 'send', peer: peer.id, text },
              )
            }
          >
            {receive ? 'Accept one check' : 'Create check code'}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

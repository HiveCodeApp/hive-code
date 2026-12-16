import { apiPath } from './api';
import { Dropdown } from './Dropdown';
import { useState } from 'react';
import { Check, Copy, Download, Film, ShieldCheck, Square } from 'lucide-react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import type { TrialAction, TrialState, TrialTiming } from '../../../packages/contracts/src/render-trial.ts';
import { RenderBatch } from './RenderBatch';
import './render-trial.css';

const seconds = (ms: number) => (ms / 1000).toFixed(2) + 's';
const size = (bytes: number) => (bytes / 1048576).toFixed(2) + ' MiB';
const codec: Record<string, string> = {
  libx264: 'CPU',
  h264_nvenc: 'NVIDIA',
  h264_amf: 'AMD',
  h264_qsv: 'Intel',
  h264_videotoolbox: 'Apple',
};
function Results({ trial, peer }: { trial: TrialState; peer: string }) {
  const { local, remote } = trial;
  const [receipt, setReceipt] = useState('Copy trial report');
  if (!local) return null;
  const scale = Math.max(1, local.wallMs, remote?.wallMs ?? 0);
  function row(which: 'local' | 'remote', timing: TrialTiming, name: string) {
    return (
      <div className="trial-result">
        <div className="encode-row">
          <strong>{name}</strong>
          <b>{seconds(timing.wallMs)}</b>
        </div>
        <div className="encode-track">
          <i style={{ width: (timing.wallMs / scale) * 100 + '%' }} />
        </div>
        <div className="encode-row">
          <small>
            {codec[timing.codec]} · {seconds(timing.encodeMs)} encode · {seconds(timing.verifyMs)} check
          </small>
          <a
            href={apiPath('/api/render-trial/') + trial.run + '/' + which + '.mp4'}
            download
            aria-label={'Save ' + which + ' video'}
          >
            <Download size={13} />
            {size(timing.bytes)}
          </a>
        </div>
      </div>
    );
  }
  return (
    <div className="trial-results">
      {remote && (
        <p>
          {Math.abs(remote.wallMs - local.wallMs) < 10
            ? 'Both runs took about the same time.'
            : (remote.wallMs < local.wallMs ? peer : 'This computer') +
              ' finished ' +
              seconds(Math.abs(remote.wallMs - local.wallMs)) +
              ' sooner.'}
        </p>
      )}
      {row('local', local, 'This computer')}
      {remote && row('remote', remote, peer)}
      {remote && (
        <small>
          Remote time includes both transfers and final verification. {local.frames} frames ·{' '}
          {size(trial.wireBytes!)} encrypted payload.
        </small>
      )}
      {remote && (
        <details>
          <summary>Timing details</summary>
          <small>Source and acknowledgment · {seconds(trial.uploadMs!)}</small>
          <small>Collect returned chunks · {seconds(trial.returnMs!)}</small>
          <small>Largest frame difference · {trial.maxFrameDifference} / 255 at 32 × 18</small>
          <small>Final decode check · {seconds(trial.checkMs!)}</small>
          {[local, remote].map(
            (timing, i) =>
              timing.predictedEncodeMs !== undefined && (
                <small key={i}>
                  {i ? peer : 'Local'} encode · {seconds(timing.predictedEncodeMs)} estimated,{' '}
                  {seconds(timing.encodeMs)} measured
                </small>
              ),
          )}
          <button
            onClick={async () => {
              const { inputHash, inputBytes, wireBytes, uploadMs, returnMs, checkMs } = trial;
              try {
                await navigator.clipboard.writeText(
                  JSON.stringify(
                    {
                      format: 'Hive H.264 trial v1',
                      inputHash,
                      inputBytes,
                      local,
                      remote,
                      wireBytes,
                      uploadMs,
                      returnMs,
                      checkMs,
                      maxFrameDifference: trial.maxFrameDifference,
                    },
                    null,
                    2,
                  ),
                );
                setReceipt('Report copied');
              } catch {
                setReceipt('Clipboard unavailable');
              }
            }}
          >
            <Copy size={13} />
            {receipt}
          </button>
        </details>
      )}
      <small>Save videos before clearing, closing Hive or updating. Results expire in 15 minutes.</small>
    </div>
  );
}

export function RenderTrial({ state, online }: { state: Snapshot; online: boolean }) {
  const trial = state.trial;
  const [receive, setReceive] = useState(false);
  const [batchMode, setBatch] = useState(!!state.batch?.record || !!state.batch?.active);
  const batch = state.batch && (state.batch.active || batchMode);
  const [selected, select] = useState('');
  const [file, pick] = useState<File>();
  const [code, enter] = useState('');
  const [error, fail] = useState('');
  const [pending, setPending] = useState(false);
  const [copied, copy] = useState(false);
  const clean = code.toLowerCase().replace(/[\s-]/g, '');
  const count = /^[1-5][0-9a-f]{12}$/.test(clean) ? Number(clean[0]) : 0;
  const peer =
    state.machines.find((m) => m.id === (trial?.peer || selected)) ??
    (!trial && !selected ? state.machines[0] : undefined);
  const done = trial?.phase === 'done' || trial?.phase === 'stopped';
  const disabled = !online || pending;
  const blocked = state.render?.blocked;
  async function request(action: TrialAction) {
    setPending(true);
    fail('');
    copy(false);
    try {
      const response =
        action.kind === 'send' && file
          ? await fetch(apiPath('/api/render-trial/source'), {
              method: 'POST',
              headers: { 'content-type': 'video/mp4', 'x-hive-peer': action.peer },
              body: file,
            })
          : action.kind === 'receive' && count
            ? await fetch(apiPath('/api/render-batch'), {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ...action, count, code: clean.slice(1) }),
              })
            : await fetch(apiPath('/api/render-trial'), {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(action),
              });
      if (!response.ok) {
        fail(await response.json());
        return;
      }
      if (action.kind === 'receive' && count) setBatch(true);
      pick(undefined);
      enter('');
    } catch {
      fail('Could not reach Hive. Check this machine and try again.');
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="render-planner trial">
      <div className="encode-row">
        <strong>
          <Film size={16} />
          H.264 video trial
        </strong>
        <small>720p · 30 fps · Silent</small>
      </div>
      {!trial && !state.batch?.active && (
        <div className="machine-switch">
          <button
            aria-pressed={!batch && !receive}
            onClick={() => {
              setBatch(false);
              setReceive(false);
              fail('');
            }}
          >
            Send clip
          </button>
          <button
            aria-pressed={!batch && receive}
            onClick={() => {
              setBatch(false);
              setReceive(true);
              fail('');
            }}
          >
            Receive clip
          </button>
          {state.batch && (
            <button
              aria-pressed={!!batch}
              onClick={() => {
                setBatch(true);
                fail('');
              }}
            >
              Batch{state.batch.record ? ' · ' + state.batch.record.items.length : ''}
            </button>
          )}
        </div>
      )}
      {trial ? (
        <>
          <div className="trial-status">
            <strong>
              {trial.role === 'sender' ? 'To ' : 'From '}
              {peer?.name ?? 'Paired computer'}
            </strong>
            <div role="status">{trial.message}</div>
            {trial.progress !== undefined && (
              <progress max={1} value={trial.progress} aria-label="Transfer progress" />
            )}
            {trial.code && (
              <div className="trial-code">
                <code aria-label="Video trial code">{trial.code}</code>
                <button
                  aria-label="Copy video trial code"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(trial.code!);
                      copy(true);
                    } catch {
                      fail('Select the code to copy it manually.');
                    }
                  }}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
            )}
          </div>
          <Results trial={trial} peer={peer?.name ?? 'Worker'} />
          <button
            disabled={disabled}
            className="trial-action"
            onClick={() => void request({ kind: done ? 'dismiss' : 'stop', run: trial.run })}
          >
            {done ? (
              'Clear trial'
            ) : (
              <>
                <Square size={12} />
                Stop trial
              </>
            )}
          </button>
        </>
      ) : batch ? (
        <RenderBatch state={state} online={online} />
      ) : !state.trialReady || !state.machines.length ? (
        <p>
          In Settings → Machines, pair both computers in both directions and set up a shared folder. Install
          FFmpeg on both computers.
        </p>
      ) : (
        <>
          <p>
            Compare a local encode with a run on a paired machine. Both computers need FFmpeg and the same
            private sync folder.
          </p>
          <label>
            {receive ? 'Sender' : 'Worker'}
            <Dropdown
              aria-label="Trial machine"
              disabled={pending}
              value={peer?.id ?? ''}
              onChange={select}
              options={[
                ...(!peer ? [{ value: '', label: 'Select a machine' }] : []),
                ...state.machines.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          </label>
          {receive ? (
            <>
              <label>
                One-time code
                <input
                  aria-label="Video trial code"
                  value={code}
                  onChange={(e) => enter(e.target.value)}
                  maxLength={24}
                  autoComplete="off"
                  placeholder="Clip or batch code"
                />
              </label>
              <small>
                {count
                  ? 'Accept up to ' + count + ' encrypted MP4s from this sender.'
                  : 'Accept one encrypted MP4 from this sender.'}{' '}
                Hive runs FFmpeg locally and returns each result. Only accept clips you trust.
              </small>
            </>
          ) : (
            <>
              <div className="trial-source">
                <div>
                  <b>{file ? file.name : 'Generated test clip'}</b>
                  <small>{file ? size(file.size) : '3 seconds · No project files'}</small>
                </div>
                {file ? (
                  <button onClick={() => pick(undefined)}>Remove</button>
                ) : (
                  <label>
                    Choose MP4
                    <input
                      type="file"
                      aria-label="Choose MP4"
                      accept="video/mp4,.mp4"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        if (!f.size || f.size > 10 * 1024 * 1024) {
                          fail('Choose a nonempty MP4 up to 10 MiB.');
                          e.target.value = '';
                          return;
                        }
                        pick(f);
                        fail('');
                      }}
                    />
                  </label>
                )}
              </div>
              <small>
                MP4 up to 10 seconds and 10 MiB. The worker receives the entire original file, including any
                audio and metadata, after accepting the code.
              </small>
            </>
          )}
          <button
            className="trial-action primary"
            disabled={disabled || !peer || !!blocked || (receive && !count && !/^[a-f0-9]{12}$/.test(clean))}
            onClick={() =>
              peer &&
              void request(
                receive ? { kind: 'receive', peer: peer.id, code: clean } : { kind: 'send', peer: peer.id },
              )
            }
          >
            <ShieldCheck size={15} />
            {receive
              ? count
                ? 'Accept up to ' + count + (count === 1 ? ' clip' : ' clips')
                : 'Accept one trial'
              : 'Measure locally and create code'}
          </button>
          {blocked && <small>{blocked}</small>}
        </>
      )}
      {!batch && (!online || error) && <div role="alert">{!online ? 'Offline' : error}</div>}
    </section>
  );
}

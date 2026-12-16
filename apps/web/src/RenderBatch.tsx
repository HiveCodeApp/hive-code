import { apiPath } from './api';
import { Dropdown } from './Dropdown';
import { useState } from 'react';
import { Check, Copy, Download, FileVideo, Square } from 'lucide-react';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import type { BatchAction, BatchState } from '../../../packages/contracts/src/render-trial.ts';

const size = (bytes: number) => (bytes / 1048576).toFixed(2) + ' MiB';
const time = (ms: number) => (ms / 1000).toFixed(2) + 's';

function Outputs({ record }: { record: NonNullable<BatchState['record']> }) {
  const done = record.items.filter((item) => item.result).length;
  const compared = record.items.flatMap(({ result }) =>
    result?.remote ? [{ remote: result.remote.wallMs, local: result.local.wallMs }] : [],
  );
  const delta = compared.reduce((sum, t) => sum + t.remote - t.local, 0);
  return (
    <div className="batch-items">
      <div className="encode-row">
        <strong>
          {done} of {record.items.length} verified
        </strong>
        {done > 0 && (
          <a
            download
            className="batch-report"
            href={apiPath('/api/render-batch/') + record.id + '/report.json'}
            data-tip="Includes file fingerprints, machine IDs and timings"
          >
            <Download size={13} /> Save report
          </a>
        )}
      </div>
      {record.items.map(({ bytes, result, sha256 }, i) => (
        <div className="encode-row batch-item" key={i}>
          <span>
            {result ? <Check size={15} /> : <FileVideo size={15} />}Clip {i + 1}
          </span>
          {result ? (
            <small>
              {result.remote ? 'Worker ' + time(result.remote.wallMs) + ' · ' : ''}Local{' '}
              {time(result.local.wallMs)}
            </small>
          ) : (
            <small data-tip={sha256}>{size(bytes)} · Pending</small>
          )}
          {result && (
            <a
              href={apiPath('/api/render-batch/') + record.id + '/' + i + '.mp4'}
              download
              aria-label={'Save clip ' + (i + 1)}
              data-tip={size((result.remote ?? result.local).bytes)}
            >
              <Download size={15} />
            </a>
          )}
        </div>
      ))}
      {compared.length > 0 && (
        <small>
          {delta === 0
            ? 'Equal times'
            : (delta > 0 ? 'Local' : 'Worker') + ' was ' + time(Math.abs(delta)) + ' faster'}{' '}
          across {compared.length} paired {compared.length === 1 ? 'comparison' : 'comparisons'}, including
          transfers and checks.
        </small>
      )}
      <small>
        Save before{' '}
        {new Date(record.expiresAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}.
        Hive deletes this batch after 24 hours.
      </small>
    </div>
  );
}

export function RenderBatch({ state, online }: { state: Snapshot; online: boolean }) {
  const { active, record, message, unavailable } = state.batch!;
  const [files, pick] = useState<File[]>([]);
  const [selected, select] = useState('');
  const [adaptive, adapt] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, fail] = useState('');
  const [copied, copy] = useState(false);
  const [confirm, ask] = useState(false);
  const disabled = !online || pending;
  const blocked = state.render?.blocked;
  const remaining = record?.items.filter((item) => !item.result).length ?? 0;
  const peer = state.trialReady ? state.machines.find((m) => m.id === selected) : undefined;
  const code = active?.code && active.count + '-' + active.code;
  async function submit(action?: BatchAction) {
    setPending(true);
    fail('');
    copy(false);
    ask(false);
    try {
      const response = action
        ? await fetch(apiPath('/api/render-batch'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(action),
          })
        : await fetch(apiPath('/api/render-batch/source'), {
            method: 'POST',
            headers: { 'content-type': 'video/mp4', 'x-hive-sizes': files.map((f) => f.size).join(',') },
            body: new Blob(files),
          });
      if (!response.ok) {
        fail(await response.json());
        return;
      }
      pick([]);
      if (action?.kind === 'clear') select('');
    } catch {
      fail('Could not reach Hive. Check the connection.');
    } finally {
      setPending(false);
    }
  }
  if (unavailable && !active) return <p role="alert">{message}</p>;
  return (
    <>
      {active ? (
        <div className="trial-status">
          <strong>
            {active.role === 'worker' ? 'Receiving' : active.role === 'local' ? 'Local' : 'Paired'} · Clip{' '}
            {active.index + 1} of {active.count}
          </strong>
          <div role="status">{message}</div>
          {active.progress !== undefined && (
            <progress max={1} value={active.progress} aria-label="Batch transfer progress" />
          )}
          {code && (
            <>
              <small>On the worker, choose Receive clip and paste this batch code.</small>
              <div className="trial-code">
                <code aria-label="Batch code">{code}</code>
                <button
                  aria-label="Copy batch code"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(code);
                      copy(true);
                    } catch {
                      fail('Select the code to copy it manually.');
                    }
                  }}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        message && <div role="status">{message}</div>
      )}
      {record && active?.role !== 'worker' && <Outputs record={record} />}
      {active ? (
        <button
          disabled={disabled}
          className="trial-action"
          onClick={() => void submit({ kind: 'stop', run: active.run })}
        >
          <Square size={12} />
          Stop batch
        </button>
      ) : !record ? (
        <>
          <p>
            Queue up to five MP4s. Run here or compare with a paired worker. Each clip can be up to 10 seconds
            and 10 MiB.
          </p>
          <div className="trial-source">
            <div>
              <b>{files.length ? files.length + ' selected' : 'No clips selected'}</b>
              <small>{files.length ? size(files.reduce((n, f) => n + f.size, 0)) : 'FFmpeg required'}</small>
            </div>
            <label>
              Choose clips
              <input
                type="file"
                multiple
                aria-label="Choose clips"
                disabled={disabled}
                accept="video/mp4,.mp4"
                onChange={(e) => {
                  const next = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (!next.length) return;
                  if (next.length > 5 || next.some((f) => !f.size || f.size > 10 * 1024 * 1024)) {
                    fail('Choose up to five nonempty MP4s, each up to 10 MiB.');
                    pick([]);
                    return;
                  }
                  fail('');
                  pick(next);
                }}
              />
            </label>
          </div>
          {files.map((f, i) => (
            <small key={i}>
              Clip {i + 1} · {f.name}
            </small>
          ))}
          <small>
            Hive saves pending clips and finished videos on this machine for up to 24 hours so you can resume
            after a restart. Nothing leaves this machine until you choose a worker and it accepts.
          </small>
          <button
            className="trial-action primary"
            disabled={disabled || !files.length || !!blocked}
            onClick={() => void submit()}
          >
            Queue on this computer
          </button>
        </>
      ) : (
        <>
          {!!remaining && (
            <>
              <label>
                {remaining === record.items.length ? 'Run batch on' : 'Run remaining clips on'}
                <Dropdown
                  aria-label="Batch machine"
                  value={peer?.id ?? ''}
                  onChange={select}
                  disabled={disabled}
                  options={[
                    { value: '', label: 'This computer' },
                    ...(state.trialReady
                      ? state.machines.map((m) => ({ value: m.id, label: 'Compare with ' + m.name }))
                      : []),
                  ]}
                />
              </label>
              {peer ? (
                <>
                  <small>
                    The worker receives complete originals, including audio and metadata. Hive also runs a
                    local baseline for each paired clip.
                  </small>
                  {remaining > 1 && (
                    <label className="batch-adapt">
                      <input type="checkbox" checked={adaptive} onChange={(e) => adapt(e.target.checked)} />
                      Finish locally if the worker takes as long or longer
                    </label>
                  )}
                </>
              ) : (
                <small>Only unfinished clips will run. Completed videos stay available.</small>
              )}
              <button
                className="trial-action primary"
                disabled={disabled || !!blocked}
                onClick={() =>
                  void submit({
                    kind: 'run',
                    id: record.id,
                    peer: peer?.id ?? null,
                    adaptive: !!peer && adaptive,
                  })
                }
              >
                {peer
                  ? 'Create batch code'
                  : remaining === record.items.length
                    ? 'Run locally'
                    : 'Finish locally'}
              </button>
            </>
          )}
          <div className="batch-clear">
            {confirm && <button onClick={() => ask(false)}>Cancel</button>}
            <button
              disabled={disabled}
              onClick={() => (confirm ? void submit({ kind: 'clear', id: record.id }) : ask(true))}
            >
              {confirm ? 'Delete clips and results' : 'Clear batch'}
            </button>
          </div>
        </>
      )}
      {!active && blocked && <small>{blocked}</small>}
      {(error || !online) && <div role="alert">{online ? error : 'Offline'}</div>}
    </>
  );
}

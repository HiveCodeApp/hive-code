import { apiPath } from './api';
import { useState } from 'react';
import { Check, Gauge, Square, Trash2 } from 'lucide-react';
import type { RenderState, Snapshot } from '../../../packages/contracts/src/index.ts';
import {
  planRender,
  type RenderHost,
  type RenderPlanInput,
} from '../../../packages/worker/src/render-plan.ts';
import './render-planner.css';

const codecNames: Record<string, string> = {
  libx264: 'CPU · x264',
  h264_nvenc: 'NVIDIA · NVENC',
  h264_qsv: 'Intel · Quick Sync',
  h264_amf: 'AMD · AMF',
  h264_videotoolbox: 'Apple · VideoToolbox',
};
const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  if (ms < 10_000) return (ms / 1000).toFixed(2) + 's';
  if (seconds < 60) return seconds + 's';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
  return Math.floor(seconds / 3600) + 'h ' + (Math.floor(seconds / 60) % 60) + 'm';
};
export function Timings({ record }: { record: NonNullable<RenderState['latest']> }) {
  return (
    <div className="encode-times">
      {record.samples.map(({ codec, ms }) => (
        <div key={codec}>
          <span>{codecNames[codec]}</span>
          <b>{duration([...ms].sort((a, b) => a - b)[1])}</b>
        </div>
      ))}
      <small>
        Median of 3 runs ·{' '}
        {new Date(record.measuredAt).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })}
      </small>
    </div>
  );
}

const statusText = {
  idle: '',
  ok: '',
  probing: 'Checking available encoders…',
  encoding: 'Encoding and checking generated frames…',
  stopping: 'Stopping the benchmark…',
  cancelled: 'Benchmark cancelled.',
  missing: 'FFmpeg is missing. Add it to PATH and restart Hive.',
  unavailable: 'No new result. Check FFmpeg and encoder support, then try again.',
};
export const isMeasuring = (render?: RenderState) =>
  !!render && ['probing', 'encoding', 'stopping'].includes(render.status);

function preview(state: Snapshot, render: RenderState, input: RenderPlanInput) {
  const { now, latest } = render;
  const hosts: RenderHost[] = [
    {
      id: 'local',
      local: true,
      trusted: true,
      ageMs: now - state.host.sampledAt,
      blocked: render.blocked,
      ...state.host,
      agents: state.threads.filter((t) => t.active).length,
      samples: latest?.samples ?? [],
      measuredAt: latest?.measuredAt ?? null,
    },
  ];
  return planRender(input, hosts, now);
}

function Estimate({ state, render }: { state: Snapshot; render: RenderState }) {
  const [values, set] = useState({ seconds: '60', inputMB: '100', outputMB: '30' });
  const [gpu, requireGpu] = useState(false);
  const fields = [
    ['seconds', 'Length', 'sec', 86400],
    ['inputMB', 'Source', 'MB', 1e6],
    ['outputMB', 'Output', 'MB', 1e6],
  ] as const;
  const valid = fields.every(
    ([key, , , max]) =>
      values[key] !== '' && +values[key] >= (key === 'seconds' ? 0.01 : 0) && +values[key] <= max,
  );
  const result =
    valid &&
    preview(state, render, {
      seconds: +values.seconds,
      inputMB: +values.inputMB,
      outputMB: +values.outputMB,
      uploadMbps: 0,
      downloadMbps: 0,
      profile: 'local-only',
      needsGpu: gpu,
    });
  const scale = result ? Math.max(1, ...result.estimates.map((e) => e.predictedMs)) : 1;
  const field = (index: number) => {
    const [key, label, unit, max] = fields[index];
    return (
      <label key={key}>
        {label}
        <span>
          <input
            aria-label={label + ' (' + unit + ')'}
            type="number"
            min={key === 'seconds' ? 0.01 : 0}
            max={max}
            step="any"
            inputMode="decimal"
            placeholder="—"
            value={values[key]}
            onChange={(e) => set({ ...values, [key]: e.target.value })}
          />
          {unit}
        </span>
      </label>
    );
  };
  return (
    <section className="estimate">
      <div className="encode-row">
        <strong>Render estimate</strong>
        <label>
          <input type="checkbox" checked={gpu} onChange={(e) => requireGpu(e.target.checked)} /> Require GPU
        </label>
      </div>
      <div className="encode-fields">
        {field(0)}
        {field(1)}
        {field(2)}
      </div>
      {!result ? (
        <p>Enter a duration up to 24 hours and nonnegative sizes within the field limits.</p>
      ) : (
        <div className="encode-results">
          {result.estimates.map((e) => (
            <div key={e.hostId} className="encode-result">
              <div className="encode-row">
                <strong>
                  {e.hostId === result.chosen && <Check size={14} aria-label="Recommended" />}
                  This computer
                </strong>
                <b>≈ {duration(e.predictedMs)}</b>
              </div>
              <div className="encode-track" aria-hidden="true">
                <i style={{ width: (e.processingMs / scale) * 100 + '%' }} />
              </div>
              <small>
                {codecNames[result.codecs[e.hostId]]} · {duration(e.processingMs)} encode
                {e.uncertaintyMs > 0 && ' · ±' + duration(e.uncertaintyMs)}
              </small>
            </div>
          ))}
          {result.rejected.map(({ hostId, reasons }) => {
            if (hostId !== 'local') return null;
            const why = reasons.join(' ');
            const message =
              hostId === 'local' && render.blocked
                ? render.blocked
                : why.includes('7 days')
                  ? 'Run a fresh benchmark. Results expire after 7 days.'
                  : why.includes('measurement date')
                    ? 'Run the benchmark on this machine.'
                    : why.includes('active agent')
                      ? 'Waiting for active agents to finish.'
                      : why.includes('no GPU') || why.includes('unverified')
                        ? 'No verified GPU timing.'
                        : reasons[0];
            return (
              <small key={hostId}>
                <b>This computer</b> · {message}
              </small>
            );
          })}
        </div>
      )}
      <small>Preview only. Estimates scale a 720p test clip. No job starts.</small>
    </section>
  );
}

export function RenderPlanner({
  state,
  online,
  render,
}: {
  state: Snapshot;
  online: boolean;
  render: RenderState;
}) {
  const [error, fail] = useState('');
  const [sending, send] = useState(false);
  const busy = isMeasuring(render);
  const action = async (kind: 'start' | 'cancel' | 'clear') => {
    fail('');
    send(true);
    try {
      const response = await fetch(apiPath('/api/render'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(kind),
      });
      if (!response.ok) fail(await response.json());
    } catch {
      fail('Could not reach Hive. Try again.');
    } finally {
      send(false);
    }
  };
  return (
    <section className="render-planner">
      <div className="encode-row">
        <strong>
          <Gauge size={16} />
          H.264 benchmark
        </strong>
        <button
          className="lit"
          disabled={!online || sending || render.status === 'stopping' || (!busy && !!render.blocked)}
          onClick={() => void action(busy ? 'cancel' : 'start')}
        >
          {busy ? (
            <>
              <Square size={12} /> Stop
            </>
          ) : render.latest ? (
            'Run again'
          ) : (
            'Run benchmark'
          )}
        </button>
      </div>
      <small>FFmpeg tests a generated 3-second clip on this computer.</small>
      <div role="status">
        {error ||
          (!online
            ? 'Offline'
            : busy
              ? statusText[render.status]
              : render.blocked || statusText[render.status])}
      </div>
      {render.latest && <Timings record={render.latest} />}
      {online && !busy && render.latest && <Estimate state={state} render={render} />}
      {render.latest && (
        <button
          className="clear-timings"
          disabled={busy || sending || !online}
          onClick={() => void action('clear')}
        >
          <Trash2 size={13} />
          Clear benchmark history
        </button>
      )}
    </section>
  );
}

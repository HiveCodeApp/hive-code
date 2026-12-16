import { join } from 'node:path';
import { probeEncoders, type EncodeResult } from '../../../packages/worker/src/encoder.ts';
import { benchmarkRender } from '../../../packages/worker/src/render-benchmark.ts';
import { openRenderHistory } from '../../../packages/worker/src/render-history.ts';

import type { RenderState } from '../../../packages/contracts/src/index.ts';

export function renderService(
  root: string | undefined,
  notify: () => void,
  onProbe: (result: EncodeResult) => void,
  probe = probeEncoders,
  measure = benchmarkRender,
) {
  const history = openRenderHistory(root ? join(root, 'render-history.sqlite') : ':memory:');
  let latest = history.latest();
  let status: RenderState['status'] = 'idle';
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let closed = false;

  async function run(signal: AbortSignal) {
    try {
      const check = await probe(signal);
      if (signal.aborted) return;
      onProbe(check);
      if (check.status === 'missing') {
        status = 'missing';
        return;
      }
      status = 'encoding';
      notify();
      const result = await measure(signal, check.verified);
      if (signal.aborted) return;
      if (result.status === 'ok') {
        const record = { v: 1 as const, measuredAt: Date.now(), samples: result.samples };
        history.save(record);
        latest = record;
      }
      status = result.status;
    } catch {
      status = 'unavailable';
    } finally {
      if (signal.aborted) status = 'cancelled';
      controller = undefined;
      if (!closed) notify();
    }
  }
  function cancel() {
    if (!controller || controller.signal.aborted) return;
    status = 'stopping';
    controller.abort();
    if (!closed) notify();
  }
  return {
    busy: () => !!controller,
    // Use a recent, locally verified encoder with the lowest median plus spread.
    codec() {
      const age = latest ? Date.now() - latest.measuredAt : Infinity;
      if (!latest || age < 0 || age > 7 * 86_400_000) return 'libx264';
      const rank = ({ ms }: { ms: number[] }) => {
        const [low, median, high] = [...ms].sort((a, b) => a - b);
        return median + high - low;
      };
      return [...latest.samples].sort((a, b) => rank(a) - rank(b))[0].codec;
    },
    predict(codec: string, frames: number) {
      if (!latest || Date.now() < latest.measuredAt || Date.now() - latest.measuredAt > 7 * 86_400_000)
        return;
      const sample = latest.samples.find((s) => s.codec === codec);
      if (sample) return Math.ceil(([...sample.ms].sort((a, b) => a - b)[1] * frames) / 90);
    },
    state: (blocked: string | null): RenderState => ({ status, latest, now: Date.now(), blocked }),
    // Reports carry only the latest successful test. Omit future dates after clock changes.
    report: () => (latest && latest.measuredAt <= Date.now() && !controller ? { render: latest } : {}),
    start() {
      if (controller || closed) return false;
      controller = new AbortController();
      status = 'probing';
      pending = run(controller.signal);
      notify();
      return true;
    },
    cancel,
    clear() {
      if (controller || closed) return false;
      history.clear();
      latest = null;
      status = 'idle';
      notify();
      return true;
    },
    async close() {
      closed = true;
      cancel();
      await pending;
      history.close();
    },
  };
}

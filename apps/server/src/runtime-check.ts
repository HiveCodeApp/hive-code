import {
  currentEvidence,
  gpuBackend,
  type RuntimeEvidence,
  type RuntimePhase,
} from '../../../packages/worker/src/runtime-evidence.ts';
import { probeRuntimes } from '../../../packages/worker/src/runtime-probe.ts';
import type { Inventory } from '../../../packages/worker/src/inventory.ts';

// Evidence is scoped to this inventory and process. An update, project change,
// or inventory refresh drops it. Cancellation waits for subprocess cleanup.
export function runtimeCheck(project: string, notify: () => void, probe = probeRuntimes, now = Date.now) {
  let evidence: RuntimeEvidence | undefined;
  let phase: RuntimePhase = 'idle';
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  function state() {
    if (evidence && !currentEvidence(evidence, now())) {
      evidence = undefined;
      phase = 'expired';
    }
    return { phase, runtime: evidence };
  }
  function cancel() {
    controller?.abort();
  }
  function reset() {
    cancel();
    phase = 'idle';
    evidence = undefined;
  }
  function start(specs: Inventory | null) {
    if (pending || !specs || specs.gpus.length > 16) return false;
    const names = specs.gpus.map((g) => g.name);
    if (!names.some(gpuBackend)) return false;
    evidence = undefined;
    phase = 'checking';
    controller = new AbortController();
    const { signal } = controller;
    const deadline = setTimeout(cancel, 30000);
    pending = Promise.resolve()
      .then(() => probe(project, names, signal))
      .then((cards) => {
        if (signal.aborted) return;
        if (!cards) phase = 'missing';
        else if (cards.length !== names.length || !cards.some(Boolean)) phase = 'unknown';
        else {
          evidence = { checkedAt: now(), cards };
          phase = 'complete';
        }
      })
      .catch(() => {
        phase = 'unknown';
      })
      .finally(() => {
        clearTimeout(deadline);
        if (signal.aborted) phase = 'cancelled';
        controller = undefined;
        pending = undefined;
        notify();
      });
    notify();
    return true;
  }
  return {
    state,
    start,
    cancel,
    reset,
    busy: () => !!pending,
    async close() {
      cancel();
      await pending;
    },
  };
}

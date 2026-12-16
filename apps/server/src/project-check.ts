import { projectEvidenceSchema } from '../../../packages/worker/src/runtime-schema.ts';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import {
  currentEvidence,
  gpuBackend,
  type RuntimePhase,
  type RuntimeEvidence,
} from '../../../packages/worker/src/runtime-evidence.ts';
import { probeProjectRuntime, projectRuntimeStamp } from '../../../packages/worker/src/project-runtime.ts';
import type { Inventory } from '../../../packages/worker/src/inventory.ts';

// One local, explicit check for the project open in this service. No interpreter,
// package path or stamp travels in a task, a report, or the project database.
export function projectCheck(
  project: string,
  notify: () => void,
  probe = probeProjectRuntime,
  stamp = projectRuntimeStamp,
  now = Date.now,
) {
  let current: { stamp: string; evidence: RuntimeEvidence } | undefined;
  let phase: RuntimePhase = 'idle';
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let checked = 0;
  let closed = false;
  function supported() {
    try {
      return lstatSync(join(project, '.venv'), { throwIfNoEntry: false })?.isDirectory() === true;
    } catch {
      return false;
    }
  }
  function state(force = false) {
    const at = now();
    if (
      current &&
      (!currentEvidence(current.evidence, at) ||
        ((force || at < checked || at - checked >= 3000) && stamp(project) !== current.stamp))
    ) {
      current = undefined;
      phase = 'expired';
    } else if (current && (force || at < checked || at - checked >= 3000)) checked = at;
    return phase === 'idle' && !supported() ? undefined : { phase, runtime: current?.evidence };
  }
  function cancel() {
    controller?.abort();
  }
  function reset() {
    cancel();
    phase = 'idle';
    current = undefined;
  }
  function start(specs: Inventory | null) {
    const cards = specs?.gpus;
    if (
      closed ||
      pending ||
      !cards ||
      !cards.some((c) => gpuBackend(c.name)) ||
      cards.length > 16 ||
      !supported()
    )
      return false;
    const original = stamp(project);
    current = undefined;
    if (!original) {
      phase = 'missing';
      notify();
      return true;
    }
    phase = 'checking';
    controller = new AbortController();
    const { signal } = controller;
    const limit = setTimeout(cancel, 30000);
    pending = Promise.resolve()
      .then(() => probe(project, cards, signal))
      .then((result) => {
        if (signal.aborted) return;
        const proof = projectEvidenceSchema.safeParse(result?.evidence).data;
        if (
          !proof ||
          result?.stamp !== original ||
          stamp(project) !== original ||
          !currentEvidence(proof, now()) ||
          proof.cards.length !== cards.length ||
          proof.cards.some((card, i) => card && gpuBackend(cards[i].name) !== card.backend)
        ) {
          phase = 'unknown';
          return;
        }
        current = { stamp: original, evidence: proof };
        checked = now();
        phase = 'complete';
      })
      .catch(() => {
        phase = 'unknown';
      })
      .finally(() => {
        clearTimeout(limit);
        if (signal.aborted) {
          phase = 'cancelled';
          current = undefined;
        }
        controller = undefined;
        pending = undefined;
        if (!closed) notify();
      });
    notify();
    return true;
  }
  function interpreter(checkedAt: number) {
    const value = state(true)?.runtime;
    if (!value || value.checkedAt !== checkedAt || !value.cards.some((c) => c?.torch))
      throw Error('Project GPU runtime changed. Run the project check again.');
    return process.platform === 'win32'
      ? join(project, '.venv', 'Scripts', 'python.exe')
      : join(project, '.venv', 'bin', 'python');
  }
  return {
    state,
    interpreter,
    start,
    cancel,
    reset,
    busy: () => !!pending,
    async close() {
      closed = true;
      reset();
      await pending;
    },
  };
}

import { setTimeout as delay } from 'node:timers/promises';
import type { runProvider } from '../../providers/src/index.ts';
export type AdapterInput = Omit<Parameters<typeof runProvider>[0], 'provider'> & {
  projectCheckedAt?: number;
  confirmHardware?: () => void;
  accountId?: string;
  provider: 'demo' | 'claude' | 'codex';
  previousOutput?: string;
  demoWorkerApproval?: boolean;
  demoDelegation?: { nonce: string; count: number };
  /** Raises a key request that runs nothing and changes no file. */
  demoKey?: (kind: 'command' | 'file') => Promise<boolean>;
};
export type Adapter = (input: AdapterInput) => Promise<void>;

function summary(prompt: string, workers = false) {
  try {
    const data = JSON.parse(prompt.split('\n').at(-1)!);
    if (
      Array.isArray(data.reports) &&
      Array.isArray(data.missing) &&
      data.reports.length + data.missing.length > 1
    )
      return (
        data.reports.length +
        ' of ' +
        (data.reports.length + data.missing.length) +
        (workers
          ? ' agents finished. The lead checked the simulated work.'
          : ' reviews completed. Read the findings together in the parent chat.')
      );
  } catch {
    /* Older queued summaries contain plain text. */
  }
  if (workers) return 'The agent finished. The lead checked the simulated work.';
  return 'The reviewer finished. The findings are in the parent chat.';
}

function simulation(prompt: string) {
  if (prompt.startsWith('HIVE_GOAL iteration 1\n'))
    return 'Checking the simulated result.\nHIVE_GOAL: CONTINUE Verify the result.';
  if (prompt.startsWith('HIVE_GOAL'))
    return 'Simulation finished.\nHIVE_GOAL: COMPLETE The simulated check passed.';
  if (prompt.includes('Lead result: ') && prompt.startsWith('HIVE_REVIEW'))
    return 'Pass · Simulated review only. No real files were checked.';
  if (prompt.startsWith('HIVE_WORKER')) return 'Simulated assignment completed. No files changed.';
  if (prompt.startsWith('Complete the original request and verify the result.'))
    return summary(prompt.split('\nOriginal request\n')[0], true);
  if (prompt.startsWith('HIVE_PLAN')) return 'REVIEW: Check the proposed work for regressions and test gaps.';
  if (prompt.startsWith('HIVE_REVIEW'))
    return 'Review complete. Test error handling and verify the rollback path.';
  if (prompt.startsWith('HIVE_SUMMARY')) return summary(prompt);
  return 'This is a simulated run. Try **/approval** for a decision, **/key** for a private key request, **/quota** to pause, or start a Swarm to see agents work together. Choose an installed provider in a new thread for real work.';
}

// A local scripted provider. Deliberately never evaluates a prompt as code.
export function demo(
  ms = 100,
  edit?: () => void,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = (ms, signal) => delay(ms, undefined, { signal }),
): Adapter {
  return async ({
    prompt,
    signal,
    emit,
    approve,
    onSteer,
    demoDelegation,
    demoWorkerApproval,
    demoKey,
    previousOutput = '',
  }) => {
    const notes: string[] = [];
    onSteer(async (message) => {
      notes.push(message);
    });
    const text = (text: string) => emit({ type: 'text', text });
    emit({ type: 'status', text: 'Local simulation · no model usage' });
    if (demoDelegation) {
      const picks = [{ slot: 1, brief: 'Check the simulated request against the assignment.' }];
      if (demoDelegation.count > 1) picks.push({ slot: 2, brief: 'Verify the simulated result.' });
      await wait(ms, signal);
      text(
        'I’ll delegate this demo to ' +
          picks.length +
          (picks.length === 1 ? ' agent.' : ' agents.') +
          '\nHIVE_DELEGATE ' +
          demoDelegation.nonce +
          ' ' +
          JSON.stringify(picks),
      );
      return;
    }
    if (prompt.startsWith('/quota')) throw new Error('Usage limit reached. No automatic fallback.');
    if (/^\/key(?:\s|$)/.test(prompt)) {
      const file = /^\/key\s+file\b/.test(prompt);
      if (!demoKey) return text('Key requests are not available on this host.');
      if (!(await demoKey(file ? 'file' : 'command'))) return text('Key request declined.');
      signal.throwIfAborted();
      return text(
        file
          ? 'Key received. This was a simulation, so no file changed.'
          : 'Key received. This was a simulation, so nothing ran.',
      );
    }
    const confirmation = 'Simulated edit confirmed. ';
    if (previousOutput.startsWith(confirmation)) {
      previousOutput = previousOutput.slice(confirmation.length);
    } else if (demoWorkerApproval || prompt.startsWith('/approval') || prompt.startsWith('/crash')) {
      if (!(await approve('Allow a simulated edit in the demo workspace?'))) {
        text('Edit declined.');
        return;
      }
      signal.throwIfAborted();
      edit?.();
      text(confirmation);
      if (prompt.startsWith('/crash'))
        throw new Error('Simulated process exit after an edit. Inspect before retrying.');
    }
    const response = simulation(prompt);
    const remaining = (response + ' ').slice(previousOutput.length).trimEnd();
    for (const word of remaining ? remaining.split(' ') : []) {
      await wait(ms, signal);
      text(word + ' ');
    }
    if (notes.length) text('\n\nSteering received: ' + notes.join(', '));
  };
}

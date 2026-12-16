import { RuntimeText } from './RuntimeCheck';
import { useEffect, useState } from 'react';
import type { DeviceCheckResult } from './deviceCheck.worker';
const results: Record<DeviceCheckResult | 'timeout', string> = {
  matched: 'WebGPU matched all 81,920 CPU results on a non-fallback adapter.',
  software: 'All 81,920 values matched using software WebGPU. Hardware acceleration remains unverified.',
  unidentified: 'All 81,920 WebGPU values matched. The adapter type is unknown.',
  unavailable: 'WebGPU is unavailable in this window. CPU work is still available.',
  matrix: 'Matrix multiplication differed from the CPU result.',
  stencil: 'The grid calculation differed from the CPU result.',
  failed: 'The WebGPU check could not finish. Check device support and try again.',
  timeout: 'WebGPU did not respond within 15 seconds.',
};
export function DeviceCheck({ busy, onRunning }: { busy: boolean; onRunning: (running: boolean) => void }) {
  const [phase, setPhase] = useState<'idle' | 'running' | keyof typeof results>('idle');
  useEffect(() => {
    if (phase !== 'running') return;
    if (busy) {
      setPhase('idle');
      return;
    }
    let worker: Worker;
    try {
      worker = new Worker(new URL('./deviceCheck.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      setPhase('failed');
      return;
    }
    onRunning(true);
    const timeout = setTimeout(() => setPhase('timeout'), 15000);
    worker.onmessage = (e: MessageEvent<DeviceCheckResult>) =>
      setPhase(Object.hasOwn(results, e.data) ? e.data : 'failed');
    worker.onerror = () => setPhase('failed');
    return () => {
      worker.onmessage = null;
      worker.onerror = null;
      clearTimeout(timeout);
      worker.terminate();
      onRunning(false);
    };
  }, [phase, busy, onRunning]);
  const running = phase === 'running';
  const message = running
    ? 'Comparing matrix and grid calculations with the CPU…'
    : phase === 'idle'
      ? busy
        ? 'Available once this machine is idle.'
        : 'Compare WebGPU and CPU results in this window only.'
      : results[phase];
  return (
    <div className="setting device-check">
      <div className="setting-line">
        <b>This window</b>
        <button type="button" disabled={busy} onClick={() => setPhase(running ? 'idle' : 'running')}>
          <RuntimeText text={running ? 'Cancel check' : 'Check WebGPU'} />
        </button>
      </div>
      <p role="status">
        <RuntimeText text={message} />
      </p>
    </div>
  );
}

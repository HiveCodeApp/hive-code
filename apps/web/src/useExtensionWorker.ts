import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { output, type Operation, type Result } from '../../../packages/extensions/src/runtime.ts';

// Only this static, host-shipped module runs. Never interpret a package as a
// URL or executable source. A hung or invalid instance cannot stall a thread.
export function useExtensionWorker(
  kind: 'game' | 'workload',
  accept: (result: Result, request: Operation) => void,
) {
  const [failed, fail] = useState(false);
  const receive = useEffectEvent(accept);
  const dispatch = useRef<((op: Operation) => void) | undefined>(undefined);
  useLayoutEffect(() => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./extensions.worker.ts', import.meta.url), {
        type: 'module',
        name: 'hive-extension-v1',
      });
    } catch {
      fail(true);
      return;
    }
    let sent = 0,
      received = 0;
    let alive = true;
    const inFlight = new Map<number, { timer: number; request: Operation }>();
    function stop() {
      alive = false;
      dispatch.current = undefined;
      for (const { timer } of inFlight.values()) clearTimeout(timer);
      inFlight.clear();
      worker.terminate();
    }
    function refuse() {
      if (!alive) return;
      stop();
      fail(true);
    }
    worker.onerror = (e) => {
      e.preventDefault();
      refuse();
    };
    worker.onmessageerror = refuse;
    worker.onmessage = ({ data }) => {
      if (!alive) return;
      const parsed = output.safeParse(data);
      const sent = inFlight.get(received + 1);
      if (
        !sent ||
        !parsed.success ||
        parsed.data.number !== received + 1 ||
        (kind === 'game') !== 'deck' in parsed.data.result
      )
        return refuse();
      clearTimeout(sent.timer);
      inFlight.delete(++received);
      receive(parsed.data.result, sent.request);
    };
    dispatch.current = (request) => {
      if (!alive || inFlight.size >= 16) return refuse();
      const number = ++sent;
      inFlight.set(number, { timer: window.setTimeout(refuse, 4000), request });
      try {
        worker.postMessage({ api: 1, number, request });
      } catch {
        refuse();
      }
    };
    return stop;
  }, [kind]);
  return { failed, dispatch };
}

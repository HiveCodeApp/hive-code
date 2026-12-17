import { apiPath } from './api';
import { mergeHistory, type HistorySnapshot } from '../../../packages/contracts/src/thread-history.ts';

// Events invalidate the snapshot. They never carry a partial update or a command.
// The host broadcasts even when idle, once every three seconds.
const retryMs = 3000;
const silenceMs = 4 * retryMs;

export function watchSnapshots(
  read: (signal: AbortSignal, cursor?: string) => Promise<HistorySnapshot>,
  apply: (snapshot: HistorySnapshot) => void,
  online: (connected: boolean) => void,
  lock: () => void,
) {
  let stream: EventSource | undefined;
  let previous: HistorySnapshot | undefined;
  let pending: AbortController | undefined;
  let timer: number | undefined;
  let dirty = false;
  let stopped = false;

  function resetRead() {
    pending?.abort();
    pending = undefined;
    previous = undefined;
    dirty = false;
  }

  function disconnect() {
    clearTimeout(timer);
    stream?.close();
    stream = undefined;
    resetRead();
  }

  function recover(delay = 0) {
    if (stopped) return;
    disconnect();
    online(false);
    if (delay) timer = window.setTimeout(refresh, delay);
    else void refresh();
  }

  function listen() {
    // A rejected event-stream handshake can leave EventSource permanently
    // CLOSED. Rebuild it, even when the next ordinary HTTP request succeeds.
    const source = new EventSource(apiPath('/api/events'));
    stream = source;
    const arm = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => recover(), silenceMs);
    };
    arm();
    source.onmessage = () => {
      if (stream !== source) return;
      arm();
      void refresh();
    };
    source.onerror = () => {
      if (stream === source) recover(retryMs);
    };
  }

  async function refresh() {
    if (stopped) return;
    if (pending) {
      dirty = true;
      return;
    }
    const request = new AbortController();
    pending = request;
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(silenceMs)]);
      const wire = await read(signal, previous?.history?.cursor);
      if (pending !== request) return;
      let snapshot: HistorySnapshot;
      try {
        snapshot = mergeHistory(wire, previous);
      } catch (error) {
        if (!previous) throw error;
        previous = undefined;
        const full = await read(signal);
        if (pending !== request) return;
        snapshot = mergeHistory(full);
      }
      apply(snapshot);
      if (pending !== request) return;
      previous = snapshot.history ? snapshot : undefined;
      online(true);
      if (!stream) listen();
    } catch (error) {
      if (pending !== request) return;
      if (error instanceof Error && error.message === 'Unlock Hive') {
        dispose();
        online(false);
        lock();
      } else recover(retryMs);
    } finally {
      if (pending === request) {
        pending = undefined;
        if (dirty) {
          dirty = false;
          void refresh();
        }
      }
    }
  }

  function resume(event?: Event) {
    if (document.hidden) return;
    // A retained desktop view already has a live subscription. Don't flash
    // disconnected or disable the composer when the view comes to the front.
    if (event?.type === 'visibilitychange' && window.hiveDesktop && stream?.readyState === EventSource.OPEN)
      void refresh();
    else recover();
  }
  function show(event: PageTransitionEvent) {
    if (event.persisted) resume();
  }
  // Changing focus invalidates a read in flight. Leave the event stream and
  // its silence timer alone so navigation doesn't toggle online state.
  function refocus() {
    if (stopped) return;
    if (!stream) clearTimeout(timer);
    resetRead();
    void refresh();
  }
  function dispose() {
    stopped = true;
    disconnect();
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('pageshow', show);
    window.removeEventListener('online', resume);
  }
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', show);
  window.addEventListener('online', resume);
  void refresh();
  return Object.assign(dispose, { refresh: refocus });
}

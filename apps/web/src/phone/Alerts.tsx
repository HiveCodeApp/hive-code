import { Bell, BellRing } from 'lucide-react';
import { useEffect, useRef, useState, ViewTransition } from 'react';
import { invoke, type Link } from './keyring';
import { change } from './useProject';

type NativeWindow = Window & {
  HivePhonePush?: boolean;
  HivePhonePushRequest?: string;
  ReactNativeWebView?: { postMessage: (value: string) => void };
};

const app = window as NativeWindow;
const available = () => app.HivePhonePush === true && !!app.ReactNativeWebView?.postMessage;

export function Alerts({
  link,
  active,
  online,
  refresh,
}: {
  link: Link;
  active: boolean;
  online: boolean;
  refresh: () => void;
}) {
  const [native, set] = useState(available),
    [show, expand] = useState(false);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const detect = () => set(available());
    window.addEventListener('hive-phone-push-ready', detect);
    detect();
    return () => {
      window.removeEventListener('hive-phone-push-ready', detect);
      request.current?.abort();
    };
  }, []);
  if (!native && !active) return null;
  async function toggle() {
    if (!online || request.current) return;
    const controller = (request.current = new AbortController());
    wait(true);
    fail('');
    try {
      const token = active ? null : await register(controller.signal);
      await invoke(link, { kind: 'alerts', token }, controller.signal);
      change(() => expand(false));
      refresh();
    } catch {
      if (!controller.signal.aborted)
        fail(
          active
            ? 'Could not turn off alerts. Check the connection.'
            : 'Alerts unavailable. Check your notification permission and connection.',
        );
    } finally {
      if (!controller.signal.aborted) wait(false);
      request.current = null;
    }
  }
  return (
    <ViewTransition>
      <div className="phone-alert">
        <button
          aria-label="Approval alerts"
          className="icon"
          aria-expanded={show}
          onClick={() => change(() => expand(!show))}
        >
          {active ? <BellRing /> : <Bell />}
        </button>
        {show && (
          <section className="card" aria-label="Alert settings">
            <b>Approval alerts</b>
            <p>
              Expo delivers a generic notification when a decision is waiting. Your project and messages stay
              private. Both devices must opt in.
            </p>
            <button onClick={() => void toggle()} disabled={!online || busy}>
              {active ? 'Turn off alerts' : 'Enable alerts'}
            </button>
            {error && <p role="alert">{error}</p>}
          </section>
        )}
      </div>
    </ViewTransition>
  );
}

// A native opt-in is tied to this document and one user gesture. The push
// token travels only in the signed registration call and stays out of state.
function register(signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    if (!available() || signal.aborted) return reject();
    const request = crypto.randomUUID();
    const timer = window.setTimeout(cancel, 60000);
    function clear() {
      window.clearTimeout(timer);
      window.removeEventListener('hive-phone-push', receive);
      signal.removeEventListener('abort', cancel);
      if (app.HivePhonePushRequest === request) delete app.HivePhonePushRequest;
    }
    function cancel() {
      clear();
      reject();
    }
    function receive(event: Event) {
      const value = (event as CustomEvent).detail;
      if (value?.request !== request) return;
      clear();
      if (typeof value.token === 'string' && value.token.length <= 512) resolve(value.token);
      else reject();
    }
    window.addEventListener('hive-phone-push', receive);
    signal.addEventListener('abort', cancel, { once: true });
    app.HivePhonePushRequest = request;
    try {
      app.ReactNativeWebView!.postMessage(JSON.stringify({ kind: 'hive-phone-push', request }));
    } catch {
      cancel();
    }
  });
}

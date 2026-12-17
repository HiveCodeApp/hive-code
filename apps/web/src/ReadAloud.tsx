import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Square, TriangleAlert, Volume2 } from 'lucide-react';
import './voice-setting.css';

const storageKey = 'hive.readAloudVoice';
const changed = 'hive:playback-voice';
let stopReading: (() => void) | undefined;

function savedVoice() {
  try {
    return localStorage.getItem(storageKey) ?? '';
  } catch {
    return '';
  }
}

function localVoices() {
  const voices = new Map<string, SpeechSynthesisVoice>();
  try {
    if (typeof SpeechSynthesisUtterance !== 'function') return voices;
    for (const voice of window.speechSynthesis?.getVoices() ?? []) {
      if (voice.localService === true) {
        voices.set(JSON.stringify([voice.voiceURI, voice.name, voice.lang]), voice);
      }
    }
  } catch {
    voices.clear();
  }
  return voices;
}

export function savePlaybackVoice(key: string) {
  if (key && !localVoices().has(key)) return false;
  stopReading?.();
  try {
    if (key) localStorage.setItem(storageKey, key);
    else localStorage.removeItem(storageKey);
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
  }
}

export function usePlaybackVoice(settings = false) {
  function read() {
    const key = savedVoice();
    return { key, voices: key || settings ? localVoices() : new Map<string, SpeechSynthesisVoice>() };
  }
  const [choice, setChoice] = useState(read);
  useEffect(() => {
    const refresh = () => setChoice(read());
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey) refresh();
    };
    window.addEventListener('storage', storage);
    window.addEventListener(changed, refresh);
    window.addEventListener('pageshow', refresh);
    const synth = settings || choice.key ? window.speechSynthesis : undefined;
    synth?.addEventListener?.('voiceschanged', refresh);
    refresh();
    return () => {
      window.removeEventListener('storage', storage);
      window.removeEventListener(changed, refresh);
      window.removeEventListener('pageshow', refresh);
      synth?.removeEventListener?.('voiceschanged', refresh);
    };
  }, [settings, choice.key]);
  return choice;
}

export function ReadAloud({ text, id, disabled }: { text: string; id: string; disabled?: boolean }) {
  const { key, voices } = usePlaybackVoice();
  const visible = !!key && voices.has(key) && !!text.trim();
  const [status, setStatus] = useState<'idle' | 'reading' | 'error'>('idle');
  const own = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    const stop = () => own.current?.();
    const hide = () => {
      if (document.hidden) stop();
    };
    setStatus('idle');
    window.addEventListener('pagehide', stop);
    window.addEventListener('hive-backgrounding', stop);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('hive-backgrounding', stop);
      document.removeEventListener('visibilitychange', hide);
      stop();
    };
  }, [id, text, disabled, visible, key]);

  function toggle() {
    if (own.current) return own.current();
    if (!visible || disabled || document.hidden || key !== savedVoice()) return;
    // Recheck availability at the click. Never let the browser pick another service.
    const voice = localVoices().get(key);
    if (!voice) return setStatus('error');
    stopReading?.();
    try {
      const synth = window.speechSynthesis;
      const reply = new SpeechSynthesisUtterance(text);
      reply.voice = voice;
      reply.lang = voice.lang;
      if (reply.voice?.localService !== true || synth.paused || synth.pending || synth.speaking)
        return setStatus('error');
      const finish = (failed = false) => {
        if (own.current !== stop) return;
        reply.onend = reply.onerror = null;
        own.current = stopReading = undefined;
        setStatus(failed ? 'error' : 'idle');
      };
      const stop = () => {
        if (own.current !== stop) return;
        finish();
        synth.cancel();
      };
      own.current = stopReading = stop;
      reply.onend = () => finish();
      reply.onerror = () => finish(true);
      setStatus('reading');
      synth.speak(reply);
    } catch {
      own.current?.();
      setStatus('error');
    }
  }

  const label = status === 'reading' ? 'Stop reading' : 'Read aloud';
  return (
    <button
      type="button"
      className="read-aloud"
      aria-label={label}
      hidden={!visible}
      inert={!visible}
      disabled={!visible || disabled}
      data-status={status}
      data-tip={status === 'error' ? 'Local playback failed. Try again.' : label}
      onClick={toggle}
    >
      <Volume2 size={15} aria-hidden />
      <Square size={12} fill="currentColor" aria-hidden />
      <TriangleAlert size={15} aria-hidden />
    </button>
  );
}

import { useLayoutEffect, useRef, useState, ViewTransition } from 'react';
import { describeMicrophoneError, startRecording, type Recording } from '../voiceWhisper';
import { invoke, type Link } from './keyring';
import { change } from './useProject';

const seconds = 20;
const rate = 16_000;
// A signed request holds at most 120,000 base64 characters. Each sample
// takes two bytes, so a full 20-second clip needs at most eight requests.
const chunk = 45_000;
function pcm(samples: Float32Array) {
  const bytes = new Uint8Array(samples.length * 2);
  const data = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.min(1, Math.max(-1, samples[i]));
    data.setInt16(i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

async function transcribe(
  link: Link,
  offer: string,
  recording: Float32Array,
  signal: AbortSignal,
  consumed: () => void,
) {
  // Mobile timers can fire late. Cap the actual bytes as well as the timer.
  const samples = recording.subarray(0, seconds * rate);
  let dispatched = false;
  function discard() {
    if (!dispatched) return;
    dispatched = false;
    // Use a fresh challenge and an independent signal. The upload itself
    // may already be aborted or between two signed requests.
    void invoke(link, { kind: 'discardVoice', offer }).catch(() => {});
  }
  signal.addEventListener('abort', discard, { once: true });
  try {
    for (let offset = 0; offset < samples.length; offset += chunk) {
      signal.throwIfAborted();
      const final = offset + chunk >= samples.length;
      const audio = pcm(samples.subarray(offset, offset + chunk));
      const reply = await invoke<{ text?: string }>(
        link,
        {
          kind: 'voice',
          offer,
          index: offset / chunk,
          final,
          audio,
        },
        signal,
        () => {
          if (offset === 0) {
            dispatched = true;
            consumed();
          }
        },
      );
      if (final) {
        dispatched = false;
        return typeof reply.text === 'string' ? reply.text.trim() : '';
      }
    }
    return '';
  } finally {
    signal.removeEventListener('abort', discard);
    discard();
  }
}

export function ComputerVoice({
  link,
  offer,
  current,
  canConsent,
  consumed,
  close,
}: {
  link: Link;
  offer: string;
  current?: string;
  canConsent: boolean;
  consumed: () => void;
  close: (text?: string) => void;
}) {
  const [phase, show] = useState<'confirm' | 'starting' | 'recording' | 'sending' | 'error'>('confirm');
  const [left, count] = useState(seconds);
  const [error, fail] = useState('');
  const pending = useRef<AbortController | null>(null);
  const recorder = useRef<Recording | null>(null);
  const uploading = useRef(false);
  const limit = useRef<number>(0);
  const timer = useRef<number>(0);

  function stopClock() {
    clearTimeout(limit.current);
    clearInterval(timer.current);
  }
  function release() {
    stopClock();
    pending.current?.abort();
    recorder.current?.cancel();
    recorder.current = null;
  }
  function cancel() {
    release();
    close();
  }
  useLayoutEffect(() => {
    const hide = () => {
      if (document.hidden) cancel();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        cancel();
      }
    };
    window.addEventListener('offline', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', hide);
    document.addEventListener('keydown', escape);
    return () => {
      release();
      window.removeEventListener('offline', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', hide);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  useLayoutEffect(() => {
    // The host consumes the offer during the upload. Losing it before
    // upload instead means permission was withdrawn or expired.
    if (current !== offer && !uploading.current) cancel();
  }, [current, offer]);

  function problem(message: string) {
    change(() => {
      fail(message);
      show('error');
    });
  }
  async function finish() {
    const handle = recorder.current;
    const signal = pending.current?.signal;
    if (!handle || !signal || signal.aborted) return;
    recorder.current = null;
    stopClock();
    change(() => show('sending'));
    try {
      const samples = await handle.stop();
      if (signal.aborted || document.hidden) return;
      if (!samples) return problem('No speech detected. Your draft is unchanged.');
      uploading.current = true;
      const text = await transcribe(link, offer, samples, signal, consumed);
      if (signal.aborted || document.hidden) return;
      if (text) close(text);
      else problem('No speech detected. Your draft is unchanged.');
    } catch {
      if (!signal.aborted) problem('Could not transcribe on the computer. Your draft is unchanged.');
    }
  }

  async function record() {
    if (!canConsent || pending.current || current !== offer || document.hidden) return;
    const controller = (pending.current = new AbortController());
    change(() => show('starting'));
    try {
      const handle = await startRecording(() => void finish());
      if (controller.signal.aborted || document.hidden) return handle.cancel();
      recorder.current = handle;
      const end = Date.now() + seconds * 1000;
      limit.current = window.setTimeout(() => void finish(), seconds * 1000);
      timer.current = window.setInterval(() => count(Math.max(0, Math.ceil((end - Date.now()) / 1000))), 250);
      change(() => show('recording'));
    } catch (e) {
      if (!controller.signal.aborted) problem(describeMicrophoneError(e));
    }
  }

  return (
    <ViewTransition>
      <div className="computer-voice" role="group" aria-label="Computer dictation">
        {phase === 'confirm' ? (
          <p>
            When you finish or {seconds} seconds pass, this phone will send your audio to{' '}
            <bdi>{link.machine}</bdi> for transcription. Review the text before sending it to the thread.
          </p>
        ) : phase === 'error' ? (
          <p role="alert">{error}</p>
        ) : (
          <p role="status">
            {phase === 'starting'
              ? 'Connecting mic…'
              : phase === 'recording'
                ? 'Recording · ' + left + 's left'
                : 'Transcribing on ' + link.machine + '…'}
          </p>
        )}
        <div className="row">
          <button type="button" onClick={cancel}>
            {phase === 'confirm'
              ? 'Cancel'
              : phase === 'error'
                ? 'Close'
                : phase === 'sending'
                  ? 'Cancel transcription'
                  : 'Cancel recording'}
          </button>
          {phase === 'confirm' && (
            <button type="button" className="primary" disabled={!canConsent} onClick={() => void record()}>
              Record and send audio
            </button>
          )}
          {phase === 'recording' && (
            <button type="button" className="primary" onClick={() => void finish()}>
              Finish recording
            </button>
          )}
        </div>
      </div>
    </ViewTransition>
  );
}

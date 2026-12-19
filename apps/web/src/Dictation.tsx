import { startTransition, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Square, Download, LoaderCircle, Mic, X } from 'lucide-react';
import { ariaShortcut, formatShortcut, type Bindings } from './shortcuts';
import { localSpeechAvailable, startLocalSpeech, type SpeechSession } from './voiceSpeech';
import * as audio from './voiceWhisper';
import './voice.css';

type Stage =
  'closed' | 'checking' | 'download' | 'installing' | 'ready' | 'recording' | 'processing' | 'error';

export function finishAfterPause() {
  try {
    return localStorage.getItem('hive.voice.pause') === 'yes';
  } catch {
    return false;
  }
}
function Waveform({
  stream,
  compact,
  onPause,
}: {
  stream?: MediaStream;
  compact: boolean;
  onPause: () => void;
}) {
  const wave = useRef<SVGPathElement>(null);
  const end = useEffectEvent(onPause);
  useEffect(() => {
    const line = wave.current;
    const svg = line?.ownerSVGElement;
    if (!line || !svg) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const pitch = compact ? 4 : 6;
    let width = 0,
      height = 0,
      levels = new Float32Array(0),
      envelope = 0;
    // One disconnected stroke per sample. Keep the spacing and round caps
    // consistent in CSS pixels, even when the composer changes width.
    const draw = () => {
      const center = height / 2;
      const first = (width - (levels.length - 1) * pitch) / 2;
      let d = '';
      for (let i = 0; i < levels.length; i++) {
        const x = first + i * pitch;
        // Reduced motion uses a stationary, gently tapered level indicator.
        const level = reduced.matches
          ? envelope * Math.max(0, 1 - Math.abs(x - width / 2) / (width / 2))
          : levels[i];
        const radius = Math.max(0.1, Math.round(level * (center - 3) * 2) / 2);
        d += 'M' + x + ' ' + (center - radius) + 'V' + (center + radius);
      }
      line.setAttribute('d', d);
    };
    const resize = new ResizeObserver(([entry]) => {
      width = Math.round(entry.contentRect.width);
      height = Math.round(entry.contentRect.height);
      const next = new Float32Array(Math.floor(width / pitch));
      const keep = Math.min(next.length, levels.length);
      next.set(levels.subarray(levels.length - keep), next.length - keep);
      levels = next;
      draw();
    });
    resize.observe(svg);
    if (!stream || !window.AudioContext) return () => resize.disconnect();
    let context: AudioContext | undefined;
    let frame = 0;
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      void context.resume().catch(() => {});
      const samples = new Float32Array(analyser.fftSize);
      let last = 0;
      let pause = finishAfterPause(),
        audibleMs = 0,
        lastWord = 0;
      const paint = (now: number) => {
        frame = requestAnimationFrame(paint);
        if (now - last < (reduced.matches ? 180 : 25)) return;
        const elapsed = Math.min(reduced.matches ? 200 : 100, now - last);
        last = now;
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const n of samples) sum += n * n;
        const db = 10 * Math.log10(sum / samples.length || 1e-10);
        // A short click or initial silence should not finish an empty draft.
        // Only the explicit preference can finish a recording, never send it.
        if (pause) {
          if (db > -40) {
            audibleMs += elapsed;
            lastWord = now;
          } else if (audibleMs >= 240 && now - lastWord >= 2200) {
            pause = false;
            end();
            return;
          }
        }
        const target = Math.min(1, Math.max(0, (db + 48) / 38));
        // Preserve consonants while softening the fall between syllables.
        envelope += (target - envelope) * (1 - Math.exp(-elapsed / (target > envelope ? 24 : 58)));
        if (levels.length) {
          levels.copyWithin(0, 1);
          levels[levels.length - 1] = envelope;
          draw();
        }
      };
      frame = requestAnimationFrame(paint);
    } catch {
      /* Metering must not block transcription. */
    }
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      void context?.close().catch(() => {});
    };
  }, [stream, compact]);
  return (
    <svg className="voice-wave" aria-hidden="true">
      <path
        ref={wave}
        fill="none"
        stroke="currentColor"
        strokeWidth={compact ? 2 : 2.75}
        strokeLinecap="round"
      />
    </svg>
  );
}

// The workspace owns capture. Its controls can move or unmount without
// releasing the microphone or losing a pending transcription.
export function useDictation({
  draftId,
  onText,
  onSend,
  onRequestSend,
  sendDisabled,
  shortcuts,
  disabled,
  locked,
  hasDraft,
  chatNotices,
}: {
  draftId: string;
  onText: (id: string, text: string) => void;
  onSend?: (id: string, text: string) => void;
  onRequestSend?: () => void;
  sendDisabled?: boolean;
  shortcuts?: Bindings;
  disabled: boolean;
  locked: boolean;
  hasDraft: boolean;
  chatNotices?: boolean;
}) {
  const [stage, setStage] = useState<Stage>('closed');
  // Capture must respond to keyup and cancellation even during a composer transition.
  const captureStage = useRef<Stage>('closed');
  function set(next: Stage) {
    captureStage.current = next;
    if (onSend && matchMedia('(prefers-reduced-motion: no-preference)').matches)
      startTransition(() => setStage(next));
    else setStage(next);
  }
  const [detail, explain] = useState(''),
    [seconds, tick] = useState(0),
    [progress, percent] = useState(0);
  const generation = useRef(0),
    speech = useRef<SpeechSession | null>(null),
    finishing = useRef<number | undefined>(undefined),
    mic = useRef<audio.Recording | null>(null);
  const preview = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const line = preview.current;
    if (line) line.scrollLeft = (line.matches(':dir(rtl)') ? -1 : 1) * line.scrollWidth;
  }, [detail, draftId]);
  const destination = useRef(draftId);
  const sendRequested = useRef(false);
  const canSend = !!onSend && !sendDisabled && !disabled && !locked && draftId === destination.current;
  const delivery = useRef({ onText, onSend, canSend });
  useLayoutEffect(() => {
    delivery.current = { onText, onSend, canSend };
    if (!canSend) sendRequested.current = false;
  }, [onText, onSend, canSend]);
  const micButton = useRef<HTMLButtonElement>(null);
  const consent = useRef<HTMLButtonElement>(null);
  const accept = useRef<HTMLButtonElement>(null);
  const meter = useRef<MediaStream | null>(null);
  const compact = useRef(false);
  const stopMeter = () => {
    meter.current?.getTracks().forEach((track) => track.stop());
    meter.current = null;
  };
  const previous = useRef<Stage>('closed');
  const press = useRef<{ code: string; time: number } | undefined>(undefined);
  const language = navigator.language || 'en-US';
  const engine = audio.whisperModelFor(language);
  const listening = stage === 'recording',
    working = ['checking', 'installing', 'processing'].includes(stage),
    busy = listening || working;

  function release() {
    sendRequested.current = false;
    press.current = undefined;
    ++generation.current;
    clearTimeout(finishing.current);
    finishing.current = undefined;
    stopMeter();
    try {
      speech.current?.abort();
    } catch {
      /* The service may already have ended. */
    }
    speech.current = null;
    mic.current?.cancel();
    mic.current = null;
    audio.cancelWhisper();
  }
  function dismiss() {
    release();
    set('closed');
    explain('');
  }
  function error(reason: string) {
    release();
    explain(reason);
    set('error');
  }
  useEffect(() => () => release(), []);
  useEffect(() => {
    window.addEventListener('hive-backgrounding', dismiss);
    return () => window.removeEventListener('hive-backgrounding', dismiss);
  }, []);
  useLayoutEffect(() => {
    if (locked) dismiss();
  }, [locked]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  useEffect(() => {
    // The toolbar swaps buttons in place. Keep keyboard focus in the composer.
    const was = previous.current;
    previous.current = stage;
    if (was === stage || document.activeElement !== document.body) return;
    if (stage === 'download') consent.current?.focus();
    else if (stage === 'recording') accept.current?.focus();
    else if (stage === 'closed' && (was === 'processing' || was === 'recording'))
      micButton.current
        ?.closest('.composer')
        ?.querySelector<HTMLElement>('.message-field [aria-label="Message"]')
        ?.focus();
    else micButton.current?.focus();
  }, [stage]);
  function toggleDictation(e: KeyboardEvent) {
    if (locked || (disabled && !busy)) return false;
    if (
      e.target instanceof Element &&
      e.target.closest('input, textarea, [contenteditable]') &&
      !e.target.closest('.composer')
    )
      return false;
    if (e.repeat || working || stage === 'download' || captureStage.current !== stage) return true;
    if (listening) void finish();
    else {
      press.current = { code: e.code || e.key, time: performance.now() };
      void start(!(e.target instanceof Element && e.target.closest('.composer')));
    }
    return true;
  }
  function sendDictation() {
    if (!onSend || !listening) return false;
    if (canSend) void finish(true);
    return true;
  }
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || (disabled && !busy)) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (e.key === 'Escape' && captureStage.current !== 'closed') {
        // Escape in another control (for example, Rename) belongs to it.
        if (
          e.target instanceof Element &&
          e.target !== document.body &&
          !e.target.closest('.speech-session, .chat-notice:has(.voice-row)') &&
          (draftId !== destination.current || !e.target.closest('.composer'))
        )
          return;
        e.preventDefault();
        dismiss();
        return;
      }
      if (shortcuts || !(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.code !== 'KeyD') return;
      if (toggleDictation(e)) e.preventDefault();
    };
    const released = (e: KeyboardEvent) => {
      if (press.current?.code !== (e.code || e.key)) return;
      const held = performance.now() - press.current.time;
      press.current = undefined;
      if (held < 400) return;
      if (captureStage.current === 'recording') void finish();
      else if (captureStage.current === 'checking') dismiss();
    };
    const blur = () => {
      if (press.current !== undefined) dismiss();
    };
    document.addEventListener('keydown', shortcut);
    document.addEventListener('keyup', released);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('keydown', shortcut);
      document.removeEventListener('keyup', released);
      window.removeEventListener('blur', blur);
    };
  }, [stage, disabled, locked, hasDraft, draftId, shortcuts]);
  useEffect(() => {
    if (!listening) return;
    const start = Date.now();
    const timer = setInterval(() => tick(Math.floor((Date.now() - start) / 1000)), 300);
    // Whisper enforces this same limit on its MediaRecorder.
    const limit = speech.current
      ? setTimeout(() => void finish(), audio.WHISPER_MAX_SECONDS * 1000)
      : undefined;
    return () => {
      clearInterval(timer);
      clearTimeout(limit);
    };
  }, [listening]);
  async function download() {
    const id = ++generation.current;
    percent(0);
    set('installing');
    try {
      await audio.loadWhisper(engine, (v) => {
        if (generation.current === id) percent(Math.round(v * 100));
      });
      if (generation.current !== id) return;
      audio.grantWhisperConsent();
      set('ready');
    } catch {
      if (generation.current === id) error('Model download failed. Check the connection and retry.');
    }
  }
  function complete(text: string) {
    ++generation.current;
    press.current = undefined;
    const { onText, onSend, canSend } = delivery.current;
    const deliver = sendRequested.current && canSend && onSend ? onSend : onText;
    sendRequested.current = false;
    if (!text.trim()) return error('No speech detected. Try speaking closer to the microphone.');
    set('closed');
    deliver(destination.current, text);
  }
  async function start(outside = false) {
    if (captureStage.current !== stage || busy || locked || disabled) return;
    sendRequested.current = false;
    destination.current = draftId;
    compact.current = hasDraft || outside;
    const id = ++generation.current;
    const valid = () => generation.current === id;
    set('checking');
    tick(0);
    explain('');
    try {
      const available = await localSpeechAvailable(language);
      if (!valid()) return;
      if (available) {
        // Keep all phrases provisional so cancelling leaves the original draft intact.
        const phrases: string[] = [];
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!valid()) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        meter.current = stream;
        const session = startLocalSpeech(
          language,
          {
            onInterim: (text) => {
              if (valid()) explain([...phrases, text].join(' ').trim());
            },
            onFinal: (text) => {
              if (valid()) phrases.push(text);
            },
            onError: (message) => {
              if (valid()) error(message);
            },
            onEnd: () => {
              if (!valid()) return;
              clearTimeout(finishing.current);
              finishing.current = undefined;
              stopMeter();
              speech.current = null;
              complete(phrases.join(' '));
            },
          },
          stream.getAudioTracks()[0],
        );
        if (valid()) {
          speech.current = session;
          set('recording');
        }
        return;
      }
      const unsupported = audio.whisperUnsupportedReason();
      if (unsupported) return error(unsupported);
      if (!audio.hasWhisperConsent() && stage !== 'ready') return set('download');
      const handle = await audio.startRecording(() => {
        if (valid()) void finish();
      });
      if (!valid()) {
        handle.cancel();
        return;
      }
      mic.current = handle;
      set('recording');
      void audio.loadWhisper(engine).catch(() => {});
    } catch (e) {
      if (valid()) error(audio.describeMicrophoneError(e));
    }
  }
  async function finish(send = false) {
    if (captureStage.current !== 'recording') return;
    sendRequested.current = send;
    if (send) onRequestSend?.();
    press.current = undefined;
    const id = generation.current;
    set('processing');
    if (speech.current) {
      // Hold the session through its final result so Cancel still aborts it.
      // A recognizer that never fires onend must not hold the microphone.
      finishing.current = window.setTimeout(() => {
        if (generation.current === id) error('Dictation timed out. Your draft is unchanged.');
      }, 6000);
      try {
        speech.current.stop();
      } catch {
        if (generation.current === id) error('Could not finish dictation. Your draft is unchanged.');
      }
      return;
    }
    const handle = mic.current;
    if (!handle) return;
    mic.current = null;
    try {
      const samples = await handle.stop();
      if (id !== generation.current) return;
      const text = samples ? await audio.transcribe(engine, samples, () => {}) : '';
      if (id !== generation.current) return;
      complete(text);
    } catch {
      if (id === generation.current) error('Could not transcribe this recording. Your draft is unchanged.');
    }
  }

  const dismissMessage = stage === 'error' || stage === 'ready' ? dismiss : undefined;
  const message =
    stage === 'download' ? (
      <div className="voice-row">
        <div>
          <strong className="voice-status">Download a speech model?</strong>
          <span>
            Whisper from Hugging Face and Hive · ~{audio.WHISPER_DOWNLOAD_MB} MB. Audio stays on this device.
          </span>
        </div>
        <span className="voice-actions">
          <button ref={consent} type="button" onClick={dismiss}>
            Not now
          </button>
          <button type="button" className="gold" onClick={download}>
            <Download size={14} />
            Download
          </button>
        </span>
      </div>
    ) : dismissMessage ? (
      <div className="voice-row">
        {stage === 'error' ? (
          <div role="alert" className="voice-status">
            {detail}
          </div>
        ) : (
          <div role="status" className="voice-status">
            Dictation is ready. Press the mic to start.
          </div>
        )}
        <span className="voice-actions">
          {audio.hasWhisperConsent() && (
            <button
              type="button"
              onClick={async () => {
                dismiss();
                await audio.removeWhisperModel();
              }}
            >
              Remove model
            </button>
          )}
          {!chatNotices && (
            <button type="button" aria-label="Close voice input" onClick={dismiss}>
              <X size={15} />
            </button>
          )}
        </span>
      </div>
    ) : null;

  const acceptLabel = mic.current ? 'Stop and add text' : 'Stop dictation and add the text';
  const dictateKeys = shortcuts ? ariaShortcut(shortcuts.dictate) : 'Control+Shift+D Meta+Shift+D';
  const dictateHint = shortcuts ? formatShortcut(shortcuts.dictate) : 'Ctrl / ⌘ + Shift + D';
  const sendHint = shortcuts ? formatShortcut(shortcuts.sendVoice) : '';
  const mini = compact.current || draftId !== destination.current;
  const controls = busy ? (
    <div className={'speech-session ' + (mini ? 'mini' : 'wide')} role="group" aria-label="Voice input">
      <button type="button" aria-label="Cancel dictation" data-tip="Discard (Esc)" onClick={dismiss}>
        <X size={15} />
      </button>
      {listening ? (
        <>
          <time>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </time>
          <span className="voice-trace">
            <Waveform
              stream={mic.current?.stream ?? meter.current ?? undefined}
              compact={mini}
              onPause={() => void finish()}
            />
            <span className="voice-preview" aria-hidden="true" data-empty={!detail}>
              <span ref={preview} dir="auto">
                {detail.slice(-160)}
              </span>
            </span>
          </span>
          <button
            type="button"
            ref={accept}
            className="voice-accept"
            aria-label={acceptLabel}
            aria-keyshortcuts={dictateKeys}
            aria-description="Review and edit the transcript before sending"
            data-tip={'Stop and review in draft' + (dictateHint ? ' · ' + dictateHint : '')}
            onClick={() => void finish()}
          >
            <Square size={13} fill="currentColor" strokeWidth={2.5} />
          </button>
          {onSend && (
            <button
              type="button"
              className="voice-send"
              aria-label="Stop dictation and send"
              aria-keyshortcuts={shortcuts && ariaShortcut(shortcuts.sendVoice)}
              data-tip={
                canSend
                  ? 'Send draft after transcription' + (sendHint ? ' · ' + sendHint : '')
                  : draftId !== destination.current
                    ? 'Return to the original conversation to send'
                    : 'Sending unavailable · Stop to review instead'
              }
              disabled={!canSend}
              onClick={sendDictation}
            >
              <ArrowUp size={17} />
            </button>
          )}
        </>
      ) : (
        <span className="voice-working voice-status" role="status">
          <LoaderCircle size={14} />
          {stage === 'checking'
            ? 'Connecting mic…'
            : stage === 'installing'
              ? 'Preparing dictation · ' + progress + '%'
              : 'Transcribing…'}
        </span>
      )}
    </div>
  ) : (
    <button
      ref={micButton}
      className="voice-mic"
      type="button"
      aria-label="Dictate"
      aria-keyshortcuts={dictateKeys}
      data-tip={'Dictate on this device' + (dictateHint ? ' · Tap or hold ' + dictateHint : '')}
      disabled={disabled || stage === 'download'}
      onClick={() => void start()}
    >
      <Mic size={17} />
    </button>
  );
  return {
    busy,
    controls,
    message,
    dismissMessage,
    destination: destination.current,
    toggleDictation,
    sendDictation,
  };
}

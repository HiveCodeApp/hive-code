// Web Speech dictation, used only when the browser can prove it runs on the device.
//
// Plain `SpeechRecognition` sends audio to the browser vendor's servers in Chrome and
// Safari, so it is never used. The on-device variant sets `processLocally`, which makes
// the browser fail instead of falling back to a server.

interface RecognitionAlternative {
  transcript: string;
}

interface RecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: RecognitionAlternative;
}

interface RecognitionEvent {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResult };
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}

interface RecognitionCtor {
  new (): Recognition;
  prototype: Recognition;
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>;
}

export interface SpeechHandlers {
  onInterim(text: string): void;
  onFinal(text: string): void;
  onError(message: string): void;
  onEnd(): void;
}

export interface SpeechSession {
  /** Finish: pending words are still delivered, then `onEnd` fires. */
  stop(): void;
  /** Discard anything not yet delivered. */
  abort(): void;
}

function recognitionCtor(): RecognitionCtor | null {
  const scope = globalThis as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  const ctor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
  if (!ctor || typeof ctor.available !== 'function') return null;
  if (!('processLocally' in ctor.prototype)) return null;
  return ctor;
}

/** True only when the language is already installed for on-device recognition. */
export async function localSpeechAvailable(lang: string): Promise<boolean> {
  const ctor = recognitionCtor();
  if (!ctor?.available) return false;
  try {
    return (await ctor.available({ langs: [lang], processLocally: true })) === 'available';
  } catch {
    return false;
  }
}

function describeError(code: string): string | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked. Allow it for this site in your browser settings, then try again.';
    case 'audio-capture':
      return 'No microphone was found. Connect one and try again.';
    case 'no-speech':
      return 'No speech was heard. Try again closer to the microphone.';
    case 'language-not-supported':
      return 'This browser cannot transcribe your language on the device.';
    default:
      return 'On-device dictation stopped unexpectedly. Try again.';
  }
}

export function startLocalSpeech(
  lang: string,
  handlers: SpeechHandlers,
  track?: MediaStreamTrack,
): SpeechSession {
  const ctor = recognitionCtor();
  if (!ctor) throw new Error('On-device speech recognition is not available.');

  const recognition = new ctor();
  recognition.lang = lang;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.processLocally = true;

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const transcript = result?.[0]?.transcript ?? '';
      if (result?.isFinal) {
        const text = transcript.trim();
        if (text) handlers.onFinal(text);
      } else {
        interim += transcript;
      }
    }
    handlers.onInterim(interim.trim());
  };
  recognition.onerror = (event) => {
    const message = describeError(event.error);
    if (message) handlers.onError(message);
  };
  recognition.onend = () => handlers.onEnd();
  recognition.start(track);

  return {
    stop: () => recognition.stop(),
    abort: () => recognition.abort(),
  };
}

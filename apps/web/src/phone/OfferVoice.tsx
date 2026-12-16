import { apiPath } from '../api';
import { useEffect, useRef, useState } from 'react';
import { Dropdown } from '../Dropdown';
import { RuntimeText } from '../RuntimeCheck';
import {
  cancelWhisper,
  grantWhisperConsent,
  hasWhisperConsent,
  loadWhisper,
  transcribe,
  whisperModelFor,
  WHISPER_DOWNLOAD_MB,
} from '../voiceWhisper';

type Control = { id: string; name: string; fingerprint: string };
type Session = { ticket: string; abort: AbortController };
async function action(
  ticket: string,
  body: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ audio?: string }> {
  const deadline = AbortSignal.timeout(8000);
  const result = await fetch(apiPath('/api/transcription'), {
    method: 'POST',
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, ticket }),
  });
  if (!result.ok) throw Error();
  return result.json();
}
function samples(encoded: string) {
  const data = atob(encoded);
  if (!data.length || data.length % 2 || data.length > 640000) throw Error();
  const output = new Float32Array(data.length / 2);
  for (let i = 0; i < output.length; i++) {
    const n = data.charCodeAt(i * 2) + 256 * data.charCodeAt(i * 2 + 1);
    output[i] = (n >= 32768 ? n - 65536 : n) / 32768;
  }
  return output;
}

// The owner tab loads its own model before advertising a single offer. It
// never opens a microphone. Switching settings or hiding the tab withdraws it.
export function OfferVoice({ phones }: { phones: Control[] }) {
  const [selected, choose] = useState(phones.length === 1 ? phones[0].id : '');
  const [status, report] = useState('');
  const [busy, setBusy] = useState(false);
  const session = useRef<Session>(undefined);
  const phone = phones.find((p) => p.id === selected);
  function stop(message = '') {
    const current = session.current;
    if (!current) return;
    session.current = undefined;
    current.abort.abort();
    cancelWhisper();
    void action(current.ticket, { kind: 'cancel' }).catch(() => {});
    setBusy(false);
    report(message);
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop('Offer cancelled.');
    };
    const abort = () => stop();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', abort);
    window.addEventListener('hive-backgrounding', abort);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', abort);
      window.removeEventListener('hive-backgrounding', abort);
      abort();
    };
  }, []);
  useEffect(() => {
    if (selected && !phone) {
      stop('Phone access changed.');
      choose('');
    }
  }, [phone, selected]);
  async function start() {
    if (!phone || session.current || document.hidden || document.querySelector('.speech-session'))
      return report('Finish current dictation first.');
    const flow = { ticket: crypto.randomUUID(), abort: new AbortController() };
    const { ticket, abort } = flow;
    session.current = flow;
    const { signal } = abort;
    setBusy(true);
    const model = whisperModelFor(navigator.language);
    report('Preparing the local model…');
    const limit = setTimeout(() => {
      if (session.current === flow) stop('Local preparation timed out.');
    }, 120000);
    let ready = false;
    try {
      await loadWhisper(model);
      signal.throwIfAborted();
      clearTimeout(limit);
      grantWhisperConsent();
      await action(ticket, { kind: 'offer', phone: phone.id }, signal);
      signal.throwIfAborted();
      ready = true;

      report('Ready for ' + phone.name + '. Keep this view open for up to 3 minutes.');
      while (!signal.aborted) {
        await new Promise<void>((resolve) => setTimeout(resolve, 1000));
        signal.throwIfAborted();
        const result = await action(ticket, { kind: 'take' }, signal);
        signal.throwIfAborted();
        if (!result.audio) continue;
        report('Transcribing on this computer…');
        const timer = setTimeout(() => {
          if (session.current === flow) stop('Transcription timed out.');
        }, 47000);
        try {
          const audio = samples(result.audio);
          delete result.audio;
          const text = await transcribe(model, audio);
          signal.throwIfAborted();
          if (!text) return stop('No speech detected. Try again.');
          await action(ticket, { kind: 'finish', text }, signal);
          signal.throwIfAborted();
          session.current = undefined;
          setBusy(false);
          cancelWhisper();
          report('Transcript returned to ' + phone.name + ' for review.');
          return;
        } finally {
          clearTimeout(timer);
        }
      }
    } catch {
      if (session.current === flow)
        stop(
          ready
            ? 'Offer ended. Offer again to retry.'
            : 'Couldn’t prepare local dictation. Check the speech model and phone access.',
        );
    } finally {
      clearTimeout(limit);
    }
  }
  const consent = hasWhisperConsent();
  return (
    <div className="phone-voice-offer">
      <b>Transcribe one phone message here</b>
      <p>
        With your phone’s confirmation, up to 20 seconds of audio go to this computer for local Whisper
        transcription. The phone receives an editable draft. Hive does not save the recording.
      </p>
      {!consent && <p>Download the model from Hugging Face and Hive (about {WHISPER_DOWNLOAD_MB} MB).</p>}
      <div className="phone-access-row">
        <Dropdown
          aria-label="Phone for transcription"
          value={selected}
          disabled={busy}
          onChange={(id) => {
            choose(id);
            report('');
          }}
          options={[
            ...(!phone ? [{ value: '', label: 'Choose a phone', disabled: true }] : []),
            ...phones.map((p) => ({ value: p.id, label: p.name, description: p.fingerprint })),
          ]}
        />
        <button
          type="button"
          disabled={!phone}
          className="phone-access-secondary"
          onClick={busy ? () => stop('Offer cancelled.') : () => void start()}
        >
          <RuntimeText text={busy ? 'Cancel offer' : consent ? 'Offer once' : 'Download and offer'} />
        </button>
      </div>
      <small role="status">
        <RuntimeText text={status || 'Only this phone can use the offer.'} />
      </small>
    </div>
  );
}

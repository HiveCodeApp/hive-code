# Voice in Hive

Dictation defaults to an editable draft. In the workspace you can also choose to send it directly. Speech never answers an approval. By default, transcription runs on the device where you press the microphone. A paired phone has a separate, single-use option to transcribe on the owner’s computer. Neither path uses a paid speech service.

## Dictate on this device

Press the microphone or tap **Ctrl+Shift+D** (**⌘+Shift+D** on Mac). For push-to-talk, hold the shortcut for at least 400 ms and release the last key to finish. Releasing a long press before microphone access completes cancels the attempt.

- **Review** (square) or the same shortcut stops recording and appends the transcript to the draft. Releasing push-to-talk and automatic stops also leave a draft.
- **Send** (up arrow) or **Ctrl+Shift+Enter** stops recording and sends the entire message, including existing text and attachments, once the final transcript arrives. In a busy thread it queues a follow-up. If you change threads or edit the draft while transcription finishes, Hive keeps the text for review instead.

Change either shortcut under **Settings → Keyboard shortcuts**. The paired phone keeps its separate review step.

An empty composer shows microphone levels across the draft. If you have already typed, or start from outside the composer, a compact meter appears above it. Rounded bars react to speech. Reduced motion keeps the meter in place. With built-in speech, provisional words appear under the meter. Only final words enter the draft. Whisper returns text after recording stops.

Use **Cancel** or Escape in the composer to discard the recording. Escape in another control, such as Rename, acts on that control. On the desktop you can switch threads, respond to approvals or edit text during dictation. When you switch threads, the recorder floats above the new composer. Choose **Return** to go back to the original thread. The square adds the transcript to that original draft. The recorder's send arrow stays disabled until you return. During recording, **New thread** opens the current project's draft without switching projects. Finish before changing projects or restarting. Locking or closing the workspace ends recording.

Under **Settings → General → Voice** you can make three independent choices.

- **Finish after a pause** is off by default. With audio metering available, Hive waits for speech activity and roughly 2.2 seconds of quiet, then returns the draft for review. A short click or initial silence is insufficient. Stop and Cancel remain available.
- **Project dictionary** stores up to 64 literal corrections for this project. On the computer, new dictated text can turn “high five” into “Hive” without changing previously typed words. The dictionary stays on the project host. It is absent from phone snapshots.
- **Read replies aloud** offers only voices the browser identifies as local. Select one, then choose **Read aloud** by the latest completed assistant reply. Playback never starts automatically. Stop reading, change thread, begin dictating or hide the page to stop it. A missing voice leaves playback unavailable. The phone companion stays silent.

The Windows desktop remembers microphone permission across launches. **Forget microphone permission** in Settings resets the choice. Browser and operating system permissions are separate. Microphone capture requires a secure context, such as localhost or private HTTPS.

## Engines, downloads and limits

1. Hive checks for an installed language pack using `SpeechRecognition.available()` and requires `processLocally`. It never falls back to network speech recognition. If the browser cannot finish after Stop, Hive releases the microphone, leaves the draft unchanged and offers a retry.
2. Otherwise Hive offers Whisper. The first use requests permission to download approximately 65 MB from Hugging Face and Hive. Choose **Download** and press the microphone again when ready. Hive uses `onnx-community/whisper-tiny.en` for English or `onnx-community/whisper-tiny` for other languages, quantized to 8 bits. The browser runs the model using WebAssembly in a worker. The runtime ships with Hive.
3. Consent is stored in `hive.voice.whisperConsent` and model files in the browser’s `transformers-cache`. **Remove model** in the inline setup or error row removes the cache and consent. A blocked microphone or missing engine leaves typed input available.

On-device recordings last at most two minutes. Audio stays in memory. Near-silent samples are skipped to avoid invented transcripts. Each client runs one Whisper job at a time. It releases the worker after five idle minutes. WebAssembly uses at most half the cores, capped at three threads, or one thread when cross-origin isolation is unavailable. Cancelling a local Whisper transcription terminates the worker.

## Dictate to a worker from a phone

1. [Pair the phone](companion.md) with **Control** access. Open the team and select the worker. Watch devices cannot direct work or accept an audio offer.
2. Use the microphone to dictate locally. For optional computer transcription, follow the instructions below instead.
3. Check **Review for** and edit the text. Use **Steer** to direct the selected active worker, or queue a follow-up when that action is available. If the target or attempt changes, Hive blocks the stale dictated draft. Discard it and dictate again for the new target.

### Transcribe one message on the computer

On the computer, open **Settings → Machines → Connections → Phone access**. Under **Transcribe one phone message here**, choose one Control phone and **Offer once**. First use may show **Download and offer**. This loads Whisper locally on the computer and does not activate its microphone. Keep the view open. The offer expires in three minutes.

On that phone, choose **Dictate on computer**. Check the destination, then select **Record and send audio**. **Finish recording** or the 20-second limit sends audio to that computer. The returned text still needs review and a separate Send or Steer action. Cancel on either side to stop delivery. If the computer already received the recording, its local inference may finish before it observes cancellation.

Use the existing private connection with transport encryption. The phone signs each ordered chunk. The server accepts up to eight chunks and 640,000 bytes of mono 16 kHz PCM. Only the offering owner session with its ticket can pick up the audio once. The final request waits up to 50 seconds for text. Stalled partial uploads expire after 15 seconds and an offer awaiting pickup expires after 12 seconds without the owner checking in. Revoking access, shutting down or preparing an update cancels the offer.

Hive does not write recordings to disk or include the audio in thread history. The transcription feature does not send audio to an AI provider. When you submit the reviewed text it becomes an ordinary message, subject to your usual account and retention settings.

See [M6 verification](verification.md#personal-agents-and-voice) for the scripted tests and remaining device checks.

# Compare a video on two computers

**Machine activity → Video trial** runs one local H.264 baseline, then gives one paired computer a chance to beat it on the same input. This trial uses a fixed video-only task. It never launches a project renderer or resumes an existing render.

## First run

1. Update both machines, install FFmpeg on each and restart Hive. Use FFmpeg with libx264 and an H.264 decoder. Only use trusted machines and clips.
2. [Pair in both directions and configure the shared folder](device-sync.md). Both machines need write access and local hard-link support. Keep the sync folder separate from the project and Hive state directories.
3. Optionally [benchmark both machines](render-planning.md). Each uses the encoder with the lowest median plus observed range over a recent successful benchmark, or CPU x264 without one. The machines may use different encoders.
4. On the sender choose **Video trial → Send clip**, check the worker and select **Measure locally and create code**. Start with the generated three-second clip. For your own representative sample choose a MP4 no larger than 10 MiB and no longer than ten seconds. The receiver gets the complete original file, including sound, metadata and any additional tracks.
5. On the worker choose **Video trial → Receive clip**, check the sender, enter the one-time code and select **Accept one trial**. This grants permission for a single FFmpeg operation. Never enter a code from an unknown sender. The code expires after three minutes.
6. When the sender verifies the result, compare both times, save either MP4 using its download icon and inspect the frames. **Timing details** includes a report you can copy with file hashes, sizes and timing data. Treat hashes as private identifiers. Save before clearing the trial, exiting, changing projects or updating. Completed results expire from memory after 15 minutes.

The output is silent 1280 × 720 H.264 at 30 fps. Hive can move a conventional MP4 index ahead of the media in memory. Export a short fast-start sample if your original clip cannot be read. A benchmark or trial cannot start while an agent turn or another hardware check is running. A trial holds the host until it ends or you select **Stop trial**. Closing the panel leaves the trial running. Starting an update cancels an active trial and waits for its processes to exit.

## Recover a batch

Open **Machine activity → Video trial → Batch**. Select up to five independent MP4 files and choose **Queue on this computer**. Each input must fit the same 10-second, 10 MiB limit as a single trial. Outputs are silent 720p H.264 at 30 fps. Use short, disposable samples. One queue belongs to this Hive installation and is visible across its projects.

- **Run locally** needs FFmpeg on this machine. You can do this without pairing.
- **Compare with a worker** needs the same setup as a single trial on both computers. Choose the worker and **Create batch code**. On the worker, choose **Receive clip**, paste the whole code including its count, check the sender and accept the displayed maximum number of clips. The worker receives the original MP4s, including audio and metadata. Each slot uses its own signed handshake and fresh keys. Previously verified clips stay on the sender.
- **Finish locally if the worker takes as long or longer** is on by default when comparing multiple clips. Hive runs a local baseline for each comparison and verifies the worker's output against it. If the worker time including transfer and checking meets or exceeds the baseline, Hive releases the worker and encodes the rest locally. Clear the checkbox to compare every clip. A comparison keeps the worker output even if it was slower. Only subsequent clips switch. This is an experiment with sequential jobs, so running both encodes takes extra time. Its results do not authorize future transfers.
- **Stop batch** interrupts the current clip. Hive keeps completed results and leaves the unfinished clip queued. After an update, loss of contact or restart, choose **Finish locally** or select a worker and issue a fresh code. A waiting peer can stop immediately or wait for its current timeout. No grant or in-progress FFmpeg process is resumed. An interrupted clip starts from its beginning.
- **Save report** downloads JSON with file hashes, device identifiers, codecs and timings. Treat it as private. It contains no videos. Download finished clips individually using the icons on their rows. The numbers match the original selection order.

The sender keeps unfinished originals and verified outputs in a local SQLite file in its private Hive state directory. This file is **unencrypted on disk**. A transaction replaces each original with its verified output, and Hive rechecks the digest when reading media. **Clear batch** removes the queue and all its results. It expires 24 hours after creation, even if partially finished. If Hive is closed at expiry, cleanup runs when it next opens. Backups, filesystem remnants, downloaded copies and sync history can outlive deletion. Workers keep received media in memory during the job and use the same encrypted mailbox cleanup as a single trial.

## What is measured

Local time includes local encoding and a decode check. Remote time starts after both people have agreed and the worker has authenticated. It includes publishing encrypted data, sync delay, worker encoding and verification, return transfer, and checking the returned video on the sender. The initial local baseline and time waiting for a person are excluded. The two times use one computer's clock. Worker encode and verification durations are reported by the worker.

Upload time includes the worker's acknowledgment. Collection time starts when the sender reads the result manifest, so some data may have already arrived. Encrypted payload size counts the two sets of unique chunk packets, excluding control messages, retries and sync provider overhead. The optional predicted duration scales a three-second benchmark to the frame count and covers encoding only.

A matching SHA-256 establishes that the received bytes match the manifest. Decoding checks the video format and frame count. Hive also compares each frame with the local output at 32 × 18 pixels. It rejects a frame averaging more than 12 levels of absolute RGB channel difference on a 0–255 scale. This is a coarse check and cannot establish visual fidelity to the original, project-specific effects, audio sync or correctness of a worker’s claims. Compare the videos before trusting an unfamiliar configuration. This trial grants no automatic routing rights.

## Single-trial failure and cleanup

Each trial uses signed device introductions, fresh channel keys, encrypted packets and a single in-memory lease. Both computers check their own capacity. Only Hive's fixed FFmpeg arguments are used. Input and output are limited separately to 10 MiB. Assets stay in process memory except for the encrypted packets and downloads you choose to save. FFmpeg runs as the local user.

A live receiver retains validated chunks through reordering or interrupted sync. Missing chunks can arrive later within the trial window. If the transfer expires, trust changes or the service exits, the job cannot automatically restart. Start with a fresh code. A failed remote step leaves the verified local baseline available on the sender until cleared or expired.

Hive attempts to remove only unchanged packets it published. A final acknowledgment or cancellation may linger for 90 seconds. A crash, a changed folder, conflicts and sync history can leave encrypted copies. Folder readers can see names, sizes, public introductions and timing. Do not use a public folder.

## Rehearsal

After building the application, run `pnpm exec tsx tests/render-trial-browser.ts` with Chromium and FFmpeg installed. It uses two disposable local services and generated footage. It exercises two single trials, two batch slots, authenticated downloads, deletion and a service restart during a local batch. The recovery test verifies that the first result remains unchanged when the second clip finishes. It cannot establish speedup on another physical computer. See the [optional video example](verification.md#optional-video-example) for a physical test of this adapter.

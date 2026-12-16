# Compare render times

Open **Machine activity → Render planner** on each computer. Choose **Run benchmark** when Hive is idle. Install FFmpeg on the computer and make sure `ffmpeg -version` works from its terminal before restarting Hive. The test runs locally and needs no model subscription, project footage or network connection.

1. For comparisons, update both computers and [share machine reports](device-sync.md) from the other machine to this one. Otherwise you can estimate a local encode.
2. Replace the example duration and sizes with your video's length in seconds and the expected source and output sizes in decimal MB. A size of zero models a file that needs no transfer.
3. Enter the estimated upload speed to the other machine and the return download speed in Mbps. The preview applies these guesses to every peer. Leave a speed empty if unknown. Hive excludes machines that need that transfer.
4. **Balanced** favors staying local when the gain is uncertain. **Fastest** accepts a smaller margin. Choose **Local only**, pin one machine, or require a verified hardware encoder. A checkmark indicates the recommendation. Amber shows encoding time and teal shows transfer time.

The preview changes with the latest activity reports. It never starts a render, reserves a machine or sends media. It assumes a trusted peer could receive the files. For a separate, explicitly approved run with real transfers, open [Video trial](render-trial.md).

## What the numbers mean

Hive probes hardware, then measures CPU x264 and up to two successful hardware encoders using three sequential FFmpeg runs each. Each run generates 90 frames at 1280 × 720, 30 fps, and encodes H.264 at a target 4 Mbps. Hive decodes the first output and checks for 90 frames. Encoder and filter threads are limited to two each. The timed benchmark has a 60-second wall-clock budget after the separate hardware probe. **Stop** cancels the test. Closing the panel leaves it running. Hive waits to dispatch new agent turns and to restart for an update until the test stops.

The planner scales median time by duration. It favors consistent codecs by comparing median plus observed range. The ± figure reflects variability and transfer assumptions, including a 50% allowance for guessed link speeds. It is a heuristic. Timings include startup and pattern generation and exclude real source decoding, effects, audio, queueing, final verification and sync overhead. Different footage, quality settings and power modes can change the result substantially.

A machine needs live activity (30 seconds), recent timings (7 days), no active agents and sufficient CPU, memory and disk headroom. The remote figures are signed claims from that machine. A signature cannot verify its speed. An idle peer may become busy after a report.

## History and privacy

Hive keeps up to ten successful runs in `render-history.sqlite` under its local state folder. An unreadable database can cause results to stay in memory for the session. Only the latest successful run is used. Failed or cancelled attempts leave the previous result intact.

If you share machine reports, the latest test timestamp, encoder names, three timings and sample output byte counts travel in those signed reports. **Anyone with access to the report folder can read them.** No generated frames or job estimates are shared. **Clear benchmark history** removes local results and omits them from subsequent reports. Previously published copies or sync history may persist. Older versions may reject reports with timing data.

## Verification

After building the web application, run `pnpm exec tsx tests/render-browser.ts` for the deterministic preview. Set `HIVE_RENDER_LIVE=1` to exercise cancellation, restart readiness, real FFmpeg and history clearing in an isolated in-memory host. The live check needs an idle computer with FFmpeg and an H.264 encoder.

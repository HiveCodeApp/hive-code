# Estimate render times

Open **Machine activity → Render planner**. Choose **Run benchmark** when Hive is idle. Install FFmpeg on the computer and make sure `ffmpeg -version` works from its terminal before restarting Hive. The test runs locally and needs no model subscription, project footage or network connection.

1. Replace the example duration and sizes with your video's length in seconds and the expected source and output sizes in decimal MB.
2. Select **Require GPU** to estimate only with a verified hardware encoder. A checkmark marks the encoder Hive would pick. The bar shows encoding time.

The estimate changes with the latest benchmark and this computer's activity. It never starts a render or touches your media. To estimate another computer, run the benchmark on that computer. Comparing machines through shared reports and paired video trials was removed along with machine pairing. See [Computers](computers.md) for working across computers.

## What the numbers mean

Hive probes hardware, then measures CPU x264 and up to two successful hardware encoders using three sequential FFmpeg runs each. Each run generates 90 frames at 1280 × 720, 30 fps, and encodes H.264 at a target 4 Mbps. Hive decodes the first output and checks for 90 frames. Encoder and filter threads are limited to two each. The timed benchmark has a 60-second wall-clock budget after the separate hardware probe. **Stop** cancels the test. Closing the panel leaves it running. Hive waits to dispatch new agent turns and to restart for an update until the test stops.

The planner scales median time by duration. It favors consistent codecs by comparing median plus observed range. The ± figure reflects variability. It is a heuristic. Timings include startup and pattern generation and exclude real source decoding, effects, audio, queueing and final verification. Different footage, quality settings and power modes can change the result substantially.

An estimate needs recent timings (7 days), no active agents and sufficient CPU, memory and disk headroom.

## History and privacy

Hive keeps up to ten successful runs in `render-history.sqlite` under its local state folder. An unreadable database can cause results to stay in memory for the session. Only the latest successful run is used. Failed or cancelled attempts leave the previous result intact. Results stay on this computer. **Clear benchmark history** removes them.

## Verification

After building the web application, run `pnpm exec tsx tests/render-browser.ts` for the deterministic preview. Set `HIVE_RENDER_LIVE=1` to exercise cancellation, restart readiness, real FFmpeg and history clearing in an isolated in-memory host. The live check needs an idle computer with FFmpeg and an H.264 encoder.

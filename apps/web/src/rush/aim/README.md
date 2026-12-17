# Aim Relay

The Arcade catalog lazy-loads Aim Relay. Each entry owns one surface, a shadow root, an input loop and a disposable audio and WebGL session. Leaving the surface releases pointer capture and pauses the simulation. Removing the entry destroys the session. Only the main browser profile retains the local settings and score history across sessions.

The simulation advances at input and frame timestamps with small integration steps. Carbon Grid (the default) and Pearl Grid project lines on a cube and reuse cached target sprites on the full-resolution HUD canvas. Only the four scenic arenas initialize WebGL and load local WebP faces. They retain a 2D fallback.

## Movement

In **Playlists**, Match Practice covers six 30-second drills. In a moving drill, open the style next to the category to compare Classic, Match and Evasive on a ten-second sample path. The preview uses the same movement integrator as the game. A fixed seed repeats its underlying choices. Adaptive difficulty and when you clear targets can still change what happens next. With seed zero, restart and Run again roll fresh paths. Same seed repeats the last configuration.

Eleven drills use a per-target random stream and a 5 ms movement clock. Each target changes its timing over several strides. The controller selects turns, carries, short checks and speed changes at decision points. It reserves braking distance at the edges. Airborne steers separately on three axes. Free Fall has variable takeoffs and landing delays. Figure Eight and Orbit keep their smooth paths. Grid Rush now shuffles its standard opening unless Classic is selected.

The tracking report compares contact in the first 250 ms after a lateral reversal with contact during the rest of the run. Overlapping windows count once. Earlier scores count as Classic. Each of the three styles has its own personal best. The simulated pace estimates use the same calibration for each style.

The design draws on [KovaaK’s movement guide](https://wiki.kovaaks.com/home/KovaaK%27s/ScenarioCreation/Movement-Emulation) and [Voltaic’s benchmark notes](https://voltaic.gg/news/announcing-the-voltaic-season-5-aiming-benchmarks-beta-for-kovaaks). The movement rules and timing are original to Aim Relay.

## Mouse input

By default, the game requests unadjusted mouse movement and applies the sensitivity scale once per count. The camera turn is independent of frame time, display scale and FOV. Camera rotation stops at the drill boundaries. Direct cursor uses adjusted movement to move a reticle inside the fixed view. Both mouse modes require pointer lock. Touch-only devices use screen positions. The settings estimate assumes raw counts and the stated hardware DPI. The [Chromium input notes](https://developer.chrome.com/blog/new-in-chrome-88) explain acceleration and [Riot's raw input notes](https://playvalorant.com/en-us/news/game-updates/valorant-patch-notes-3-07/) describe Valorant's input handling.

The unzoomed model uses degrees per count = sensitivity × scale, then cm per turn = 360 × 2.54 / (DPI × degrees per count). The [Valorant and CS2 conversions](https://sensbridge.com/how-it-works/) use 0.07 and 0.022 respectively. [The Finals](https://senslab.pro/guides/the-finals-sensitivity) uses a community estimate of 0.001. These profiles match rotational distance. FOV, zoom and camera effects can still change how a swipe feels.

## Rendering benchmark

Run `node tests/aim-performance.mjs 6bc4e7a` with Node 24, Playwright Chromium and the trusted baseline commit available locally. Omit the hash to measure just the current checkout. The benchmark compares a seeded 1920 × 1080 Grid Rush camera sweep on the previous default, previous Carbon Grid and current default. It runs in software, with no external requests.

The 90-frame browser callback rate includes display pacing. The 100 timed frames include simulation, drawing and a one-pixel readback per active canvas to wait for rasterization. The batch measurement does one readback per layer every ten frames. Readback costs differ between WebGL and Canvas 2D. These timings measure a rendering workload, not hardware GPU performance or input latency.

## Benchmarks

The 98 score anchors in `rankings.js` summarize seven [public board distributions](https://kovaaks.com/webapp-backend/leaderboard/scores/global?leaderboardId=1103&page=0&max=100) sampled on 16 December 2026 UTC. Each array includes the source ID and 14 quantiles. Interpolation uses log score against log odds. The local estimate then accounts for dwell, target spread, size, timing and speed. No paired cross-game players were used to calibrate that step. The result describes the simulated field alone. The game makes no requests to the source service and includes no player records.

## Credits

Arena scenery combines original procedural geometry, AI-assisted landscape plates and [Smooth Concrete Floor](https://polyhaven.com/a/smooth_concrete_floor) from Poly Haven (CC0). The opaque and transparent target art and the Aim Relay mark are original. Barlow and Barlow Condensed by the Barlow Project Authors are bundled through Fontsource under the SIL Open Font License. The site includes their notices in the build.

The SVG paths in `icons.json` come from [Lucide](https://lucide.dev/) 0.468.0. The [original license](../../../../../third-party/lucide/LICENSE) ships with the web and desktop apps under **Licenses and notices**.

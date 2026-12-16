# Stratos

The Arcade catalog lazy-loads Stratos. Each entry owns one surface, a shadow root, an input loop and a disposable audio and WebGL session. Leaving the surface releases pointer capture and pauses the simulation. Removing the entry destroys the session. Only the main browser profile retains the local settings and score history across sessions.

The simulation advances at input and frame timestamps with small integration steps. Carbon Grid (the default) and Pearl Grid project lines on a cube and reuse cached target sprites on the full-resolution HUD canvas. Only the four scenic arenas initialize WebGL and load local WebP faces. They retain a 2D fallback.

## Mouse input

With pointer lock, the game requests unadjusted mouse movement and applies the sensitivity scale once per count. The camera turn is independent of frame time, display scale and FOV. Direct cursor uses the screen position instead. The settings estimate assumes raw counts and the stated hardware DPI. The [Chromium input notes](https://developer.chrome.com/blog/new-in-chrome-88) explain acceleration and [Riot's raw input notes](https://playvalorant.com/en-us/news/game-updates/valorant-patch-notes-3-07/) describe Valorant's input handling.

The unzoomed model uses degrees per count = sensitivity × scale, then cm per turn = 360 × 2.54 / (DPI × degrees per count). The [Valorant and CS2 conversions](https://sensbridge.com/how-it-works/) use 0.07 and 0.022 respectively. [The Finals](https://senslab.pro/guides/the-finals-sensitivity) uses a community estimate of 0.001. These profiles match rotational distance. FOV, zoom and camera effects can still change how a swipe feels.

## Rendering benchmark

Run `node tests/stratos-performance.mjs 6bc4e7a` with Node 24, Playwright Chromium and the trusted baseline commit available locally. Omit the hash to measure just the current checkout. The benchmark compares a seeded 1920 × 1080 Grid Rush camera sweep on the previous default, previous Carbon Grid and current default. It runs in software, with no external requests.

The 90-frame browser callback rate includes display pacing. The 100 timed frames include simulation, drawing and a one-pixel readback per active canvas to wait for rasterization. The batch measurement does one readback per layer every ten frames. Readback costs differ between WebGL and Canvas 2D. These timings measure a rendering workload, not hardware GPU performance or input latency.

## Benchmarks

The 98 score anchors in `rankings.js` summarize seven [public board distributions](https://kovaaks.com/webapp-backend/leaderboard/scores/global?leaderboardId=1103&page=0&max=100) sampled on 16 December 2026 UTC. Each array includes the source ID and 14 quantiles. Interpolation uses log score against log odds. The local estimate then accounts for dwell, target spread, size, timing and speed. No paired cross-game players were used to calibrate that step. The result describes the simulated field alone. The game makes no requests to the source service and includes no player records.

## Credits

Arena scenery combines original procedural geometry, AI-assisted landscape plates and [Smooth Concrete Floor](https://polyhaven.com/a/smooth_concrete_floor) from Poly Haven (CC0). The opaque and transparent target art and the Stratos mark are original. Barlow and Barlow Condensed by the Barlow Project Authors are bundled through Fontsource under the SIL Open Font License. The site includes their notices in the build.

The SVG paths in `icons.json` come from [Lucide](https://lucide.dev/) 0.468.0. Their license follows.

ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

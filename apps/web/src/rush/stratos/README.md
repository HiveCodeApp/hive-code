# Stratos

The Arcade catalog lazy-loads Stratos. Each entry owns one surface, a shadow root, an input loop and a disposable audio and WebGL session. Leaving the surface releases pointer capture and pauses the simulation. Removing the entry destroys the session. Only the main browser profile retains the local settings and score history across sessions.

The simulation advances at input and frame timestamps with small integration steps. The renderer projects stationary-camera arena faces and shades targets in real time, with a 2D fallback. The four scenic arenas use local WebP faces. Two extra grids use shader math.

## Movement

In **Playlists**, Match Practice covers six 30-second drills. In a moving drill, open the style next to the category to compare Classic, Match and Evasive on a ten-second sample path. The preview uses the same movement integrator as the game. A fixed seed repeats its underlying choices. Adaptive difficulty and when you clear targets can still change what happens next. With seed zero, restart and Run again roll fresh paths. Same seed repeats the last configuration.

![Juke's movement preview with Evasive selected](./movement-preview.png)

Eleven drills use a per-target random stream and a 5 ms movement clock. Each target changes its timing over several strides. The controller selects turns, carries, short checks and speed changes at decision points. It reserves braking distance at the edges. Airborne steers separately on three axes. Free Fall has variable takeoffs and landing delays. Figure Eight and Orbit keep their smooth paths. Grid Rush now shuffles its standard opening unless Classic is selected.

The tracking report compares contact in the first 250 ms after a lateral reversal with contact during the rest of the run. Overlapping windows count once. Earlier scores count as Classic. Each of the three styles has its own personal best. The simulated pace estimates use the same calibration for each style.

The design draws on [KovaaK’s movement guide](https://wiki.kovaaks.com/home/KovaaK%27s/ScenarioCreation/Movement-Emulation) and [Voltaic’s benchmark notes](https://voltaic.gg/news/announcing-the-voltaic-season-5-aiming-benchmarks-beta-for-kovaaks). The movement rules and timing are original to Stratos.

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

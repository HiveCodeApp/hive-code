# Stratos

The Arcade catalog lazy-loads Stratos. Each entry owns one surface, a shadow root, an input loop and a disposable audio and WebGL session. Leaving the surface releases pointer capture and pauses the simulation. Removing the entry destroys the session. Only the main browser profile retains the local settings and score history across sessions.

The simulation advances at input and frame timestamps with small integration steps. The renderer projects stationary-camera arena faces and shades targets in real time, with a 2D fallback. The four scenic arenas use local WebP faces. Two extra grids use shader math.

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

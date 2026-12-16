# Stratos

The Arcade catalog lazy-loads Stratos. Each entry owns one surface, a shadow root, an input loop and a disposable audio and WebGL session. Leaving the surface releases pointer capture and pauses the simulation. Removing the entry destroys the session. Only the main browser profile retains the local settings and score history across sessions.

The simulation advances at input and frame timestamps with small integration steps. The renderer projects stationary-camera arena faces and shades targets in real time, with a 2D fallback. The four scenic arenas use local WebP faces. Two extra grids use shader math.

## Benchmarks

The 98 score anchors in `rankings.js` summarize seven [public board distributions](https://kovaaks.com/webapp-backend/leaderboard/scores/global?leaderboardId=1103&page=0&max=100) sampled on 16 December 2026 UTC. Each array includes the source ID and 14 quantiles. Interpolation uses log score against log odds. The local estimate then accounts for dwell, target spread, size, timing and speed. No paired cross-game players were used to calibrate that step. The result describes the simulated field alone. The game makes no requests to the source service and includes no player records.

## Credits

Arena scenery combines original procedural geometry, AI-assisted landscape plates and [Smooth Concrete Floor](https://polyhaven.com/a/smooth_concrete_floor) from Poly Haven (CC0). The opaque and transparent target art and the Stratos mark are original. Barlow and Barlow Condensed by the Barlow Project Authors are bundled through Fontsource under the SIL Open Font License. The site includes their notices in the build.

The SVG paths in `icons.json` come from [Lucide](https://lucide.dev/) 0.468.0. The [original license](../../../../../third-party/lucide/LICENSE) ships with the web and desktop apps under **Licenses and notices**.

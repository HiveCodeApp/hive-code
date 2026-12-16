// The visual hand target, course coin trail and contact test share the
// same path. Distance along the play is the clock, including during Rush.
export const rimHeight = 3.36,
  rimOffset = 0.58,
  rimDepth = 0.45;
export const handFor = (x) => (x < 0 ? -1 : 1);
export const unit = (t) => Math.min(1, Math.max(0, t));
export const ease = (t) => ((t = unit(t)), t * t * (3 - 2 * t));
export function launchHeight(field, base, startY, u) {
  const finish = field ? 0.042 : base + 1.095;
  return startY * (1 - u) + finish * u + (field ? 2.77 : 4.04) * u * (1 - u);
}
export function playPose(r) {
  const live = r.launch,
    play = live || r.lastPlay;
  if (!play) return null;
  const after = live ? 0 : r.t - play.t;
  if (after > 0.69 || after < 0) return null;
  const u = live ? unit(1 - (play.at - r.distance) / Math.max(0.01, play.span)) : 1;
  const uncoil = ease((u - 0.09) / 0.57);
  const power = play.skill ? ease((r.trickAge || 0) / 0.135) : 0;
  const close = 1 - ease((Math.abs(r.x - play.x) - 0.8) / 0.46);
  const form = (r.mode ? 0.34 + 0.66 * power : 0.82 + 0.18 * power) * uncoil * close;
  const release = ease((after - 0.035) / (r.mode ? 0.38 : 0.29));
  const drive = form * (1 - release);
  const camera = ease((u - 0.046) / 0.75) * (1 - ease((after - 0.018) / 0.46));
  return { drive, after, u, play, power, close, camera, hand: handFor(play.x) };
}

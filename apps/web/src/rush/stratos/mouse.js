// Degrees per raw count at sensitivity 1, for unzoomed play. Profile indices
// are stored in arcade.stratos.v1, so append new entries without reordering.
export const profiles = [
  ['Valorant', 0.07],
  ['CS2 / Apex', 0.022],
  ['Overwatch 2', 0.0066],
  ['Degrees per count', 1],
  ['The Finals', 0.001],
];

export const minYaw = 0.000001;
export const maxYaw = 4;
export const defaultYaw = 0.4 * profiles[0][1];
const scale = (profile) => (profiles[profile] ?? profiles[0])[1];
export const yawFor = (profile, sensitivity) => scale(profile) * sensitivity;
export const sensitivityFor = (profile, yaw) => yaw / scale(profile);
// The mouse already sends more counts per inch at higher hardware DPI.
// This conversion works in either direction between cm/360 and degrees/count.
export const cmPerTurn = (dpi, yaw) => (360 * 2.54) / (dpi * yaw);
export const yawForDistance = (dpi, cm) => (360 * 2.54) / (dpi * cm);

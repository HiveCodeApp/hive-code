import type { Point, Stage, Target } from './tour';

export const powerSeconds = 5;
export const powerNames = { scatter: 'Scatter', turbo: 'Turbo' };
export type Power = keyof typeof powerNames;

export function isPower(prop: Target['prop']): prop is Power {
  return prop === 'scatter' || prop === 'turbo';
}

// Each booth offers both badges, far enough apart to use the full first charge.
// Sample from tour time so the cord, target and collision stay together on pause.
export function powerTarget(
  stage: Stage,
  round: number,
  time: number,
  seed: number,
  reduced: boolean,
): Target | undefined {
  const slot = time < 10 ? 0 : 1;
  const roll = (seed + round * 0.38197) % 1;
  const age = time - (slot ? 10.8 : 2) - ((roll * 13) % 1) * 0.6;
  const duration = 3.2;
  if (age <= 0 || age >= duration) return;
  const firstSide = (roll * 2) % 1 < 0.5 ? 1 : -1;
  const side = slot === 0 ? firstSide : -firstSide;
  const scatterFirst = roll < 0.5;
  const prop = scatterFirst === (slot === 0) ? 'scatter' : 'turbo';
  const radius = Math.min(45, stage.width * 0.075);
  const base = { x: stage.width * (0.5 + side * 0.22), y: -12 };
  const lift = Math.min(1, age / 0.32, (duration - age) / 0.32);
  const swing = reduced ? 0 : side * Math.cos(age * 3.7) * Math.min(0.39, stage.width / 2700);
  const length = (125 + radius) * (reduced ? 1 : 1 - (1 - lift) ** 2);
  return {
    id: 70000 + slot,
    prop,
    base,
    kind: 0,
    depth: 4,
    radius,
    value: 500,
    opacity: lift,
    x: base.x + Math.sin(swing) * length,
    y: base.y + Math.cos(swing) * length,
  };
}

export function shotPattern(aim: Point, stage: Stage, round: number, power?: Power): Point[] {
  const center = { x: aim.x, y: aim.y };
  if (power !== 'scatter') return [center];
  const gap = Math.min([98, 144, 154][round], stage.width * [0.16, 0.21, 0.235][round]);
  return [center, { x: aim.x - gap, y: aim.y }, { x: aim.x + gap, y: aim.y }];
}

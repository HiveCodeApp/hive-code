export type Direction = 'up' | 'down' | 'left' | 'right';
export type Loss = 'cart' | 'water' | 'sprinkler' | 'drift';
export interface Lane {
  row: number;
  kind: 'grass' | 'cart' | 'water' | 'sprinkler';
  bushes: number[];
  nectar: number | null;
  // Signed tiles per second, center spacing, object width and initial center.
  speed: number;
  spacing: number;
  width: number;
  offset: number;
}
export interface Run {
  seed: number;
  time: number; // seconds
  lanes: Lane[]; // sorted by ascending row
  x: number; // continuous position
  row: number;
  direction: Direction;
  hop: { x: number; row: number; elapsed: number } | null; // destination and seconds
  queued?: Direction;
  score: number; // furthest safe row
  nectar: number; // 0..3, 3 = shield
  immunity: number; // seconds remaining after hit
  loss: Loss | null;
}

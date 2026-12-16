import { pickup, starMedal } from './pickups.js';
import { courtProp } from './court-props.js';
import { fieldProp } from './field-props.js';
import * as T from './engine.js';
import {
  mesh,
  group,
  box,
  orb,
  cyl,
  bar,
  ring,
  panel,
  flat,
  batch,
  canvas,
  text,
  shade,
  radial,
  bolt,
  pi,
  tau,
  cos,
  sin,
} from './art.js';
import { colors } from './run.js';
const ink = '#111a36';
export function createProp(type, field, shadow) {
  const g = new T.Group();
  if (type === 'star') starMedal(g);
  else if (type === 'coin' || colors[type]) pickup(g, type, field);
  else return (field ? fieldProp : courtProp)(type, shadow);
  return g;
}
export function finishLine(scene, field) {
  const frame = group(scene);
  const sign = canvas(1024, 128, (q, w, h) => {
    q.fillStyle = field ? '#ac102b' : '#6221b3';
    q.fillRect(0, 0, w, h);
    for (const offset of [0, 800])
      for (let x = 0; x < 7; x++)
        for (let y = 0; y < 4; y++) {
          q.fillStyle = (x + y) % 2 ? ink : 'white';
          q.fillRect(offset + x * 32, y * 32, 32, 32);
        }
    text(q, 'FINISH', 512, 67, 103, 'white');
  });
  for (const side of [-1, 1]) {
    box(frame, ink, 0.35, 8.1, 0.31, 4.26 * side, 4.05, 0);
    box(frame, '!#ffdb22', 0.12, 8.1, 0.19, 4.24 * side, 4.05, 0.118);
  }
  panel(frame, flat(sign), 8.87, 1.1, 0, 7.85, 0.18);
  for (let i = 0; i < 24; i++)
    for (let j = 0; j < 2; j++)
      box(frame, (i + j) % 2 ? '!#ffffff' : ink, 0.34, 0.02, 0.34, (i - 11.5) * 0.34, 0.032, j * 0.34);
  batch(frame);
  return frame;
}

export const audience = new Image();
audience.src = new URL('./crowd.webp', import.meta.url).href;

import * as T from './engine.js';
import { group, panel, flat, canvas, text, box, pi, radial } from './art.js';
// A reverse-angle end stand is only drawn for the front replay camera.
export function returnStand(scene, field) {
  const end = group(scene, 0, 0, 10);
  end.rotation.y = pi;
  const cloth = new T.CanvasTexture(audience);
  cloth.colorSpace = T.SRGBColorSpace;
  const crowd = flat(cloth, { color: field ? '#e69786' : '#aea4e9' });
  const strip = flat(
    canvas(1792, 112, (q, w, h) => {
      q.fillStyle = field ? '#aa102c' : '#432583';
      q.fillRect(0, 0, w, h);
      for (let i = 0; i < 4; i++) {
        text(
          q,
          i % 2 ? 'RUSH LEAGUE' : field ? 'KANSAS CITY' : 'LOS ANGELES',
          224 + i * 448,
          59,
          68,
          'white',
          397,
        );
      }
    }),
  );
  const glow = radial('#d4edff', true);
  for (let tier = 0; tier < 3; tier++) {
    const y = tier * 6.8,
      z = -tier * 4.6;
    panel(end, strip, 18, 1.08, 0, 0.54 + y, z);
    for (const x of [-14, 0, 14]) {
      const fans = panel(end, crowd, 14, 7.5, x, y + 3.94, z - 2.25);
      fans.rotation.x = -0.65;
    }
    box(end, '!#ffcf40', 19, 0.09, 0.11, 0, y + 1.09, z);
  }
  for (const x of [-6, 6]) {
    box(end, '!#fffaff', 2.8, 0.43, 0.23, x, 7.36, -4.4);
    panel(end, glow, 7, 4, x, 7.36, -4.24);
  }
  return end;
}

import { birdX, type Canyon } from './canyon';

export function paint(c: CanvasRenderingContext2D, run: Canyon, reduced: boolean) {
  const { distance, time } = run;
  function shape(color: string, ...xy: number[]) {
    c.fillStyle = color;
    c.beginPath();
    for (let i = 0; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1]);
    c.fill();
  }
  function dot(x: number, y: number, r: number, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, 2 * Math.PI);
    c.fill();
  }
  const sky = c.createLinearGradient(0, 0, 0, 500);
  ['#170f3d', '#522571', '#d94768', '#ff994e', '#ffdc83'].forEach((color, i) =>
    sky.addColorStop(i / 4, color),
  );
  c.fillStyle = sky;
  c.fillRect(0, 0, 900, 500);
  for (let i = 1; i <= 85; i++) dot((i * 379) % 900, (i * i * 7) % 247, i % 4 === 0 ? 1.4 : 0.7, '#ffeac693');
  c.save();
  c.shadowColor = '#ff9357';
  c.shadowBlur = 45;
  dot(616, 298, 102, '#ffda80');
  c.restore();
  for (let i = 0; i < 6; i++) {
    const x = 616 + Math.sin(i * 28) * 95,
      y = 295 + i * 16;
    shape('#ff8662', x - 141, y, x + 165, y - 3, x + 36, y + 2, x - 80, y + 3);
  }
  const scroll = reduced ? 0 : distance;
  for (let layer = 0; layer < 3; layer++) {
    const offset = scroll * (0.075 + layer * 0.11);
    for (let i = Math.floor(offset / 145) - 1; i < offset / 145 + 8; i++) {
      const x = i * 145 - offset;
      const y = 303 + layer * 58 + Math.sin(i * 43 + layer * 5) * 69;
      shape(
        ['#aa375c', '#652354', '#321a44'][layer],
        x - 150,
        500,
        x - 28,
        y + 37,
        x,
        y,
        x + 15,
        y + 27,
        x + 43,
        y + 45,
        x + 174,
        500,
      );
      shape(
        ['#df5860', '#943559', '#51204d'][layer],
        x,
        y,
        x + 15,
        y + 27,
        x + 43,
        y + 45,
        x + 128,
        500,
        x + 18,
        y + 88,
        x + 29,
        y + 76,
      );
    }
  }
  for (let i = 0; i < 48; i++) {
    const x = (((i * 353 - scroll * 0.52) % 930) + 930) % 930;
    const y = 480 - ((i * 77 + scroll * 0.26) % 250);
    shape('#ffcb72ba', x, y, x + 6, y - 6, x + 3, y);
  }
  for (const g of run.gates) {
    c.save();
    c.translate(g.x, g.y);
    if (g.broken) c.globalAlpha = reduced ? 0 : Math.max(0, 1 - (time - g.broken) * 6);
    for (const dir of [-1, 1]) {
      c.save();
      c.scale(1, dir);
      c.translate(0, g.half);
      shape('#130e32', -29, 500, -29, 18, -11, 0, 14, 0, 29, 21, 29, 500);
      shape('#382071', -26, 20, -10, 4, -7, 433, -26, 500);
      shape('#7941ab', -26, 20, -10, 4, -18, 123);
      shape('#573194', -10, 4, 12, 4, 25, 23, 2, 80);
      shape('#261953', 25, 23, 25, 244, 1, 83);
      shape('#e766b9', -29, 19, -11, 0, 14, 0, 29, 21, 9, 8, -9, 8, -29, 67);
      shape('#fff0bc', -26, 16, -11, 0, 14, 0, 18, 6, -10, 5);
      for (let k = 0; k < 4; k++) {
        const y = 44 + k * 99;
        shape('#ae5cdd', -6, y, 0, y - 11, 6, y, 0, y + 14);
        shape('#ffc4fb', -3, y, 0, y - 7, 3, y, 0, y + 7);
      }
      c.restore();
    }
    c.restore();
    if (g.power) {
      c.save();
      c.translate(g.x, g.y);
      const fade = g.taken ? (reduced ? 1 : Math.min(1, (time - g.taken) * 6)) : 0;
      c.globalAlpha = 1 - fade;
      c.scale(1 + fade, 1 + fade);
      const shield = g.power === 'shield';
      const color = shield ? '#53ffe2' : '#ffe16c';
      c.shadowBlur = 16;
      c.shadowColor = color;
      dot(0, 0, 18, color);
      c.shadowBlur = 0;
      dot(0, 0, 15, '#171536');
      if (shield) shape(color, -9, -7, 0, -10, 9, -7, 8, 3, 0, 11, -8, 3);
      else shape(color, -8, -9, 8, -9, 2, 0, 8, 9, -8, 9, -2, 0);
      c.restore();
    }
  }
  c.save();
  c.translate(birdX, run.y);
  if (reduced ? run.shield : run.shieldGlow) {
    c.globalAlpha = reduced ? 1 : run.shieldGlow;
    dot(0, 0, 32, '#46ffe336');
    c.strokeStyle = '#72ffec';
    c.lineWidth = 2;
    c.stroke();
    c.globalAlpha = 1;
  }
  c.rotate(reduced ? 0 : Math.min(0.95, run.velocity * 0.00135));
  const wing = reduced ? 0 : Math.max(0, -run.velocity / 337);
  c.shadowBlur = 14;
  c.shadowColor = '#ff6800';
  shape('#ff4525', -9, -6, -61, -16, -43, -3, -78, 2, -36, 6, -53, 14, -6, 10);
  c.shadowBlur = 0;
  shape('#ffbc28', -9, -4, -46, -8, -29, 0, -58, 3, -7, 7);
  dot(-3, 1, 14, '#ff681d');
  shape('#fff6a3', -14, 6, 14, 0, 7, 11, -4, 15);
  shape('#ff9a1e', -5, -8, -16, -25, 9, -14, 16, -9);
  dot(7, -5, 11, '#ffce38');
  shape('#fff398', 14, -6, 26, -1, 14, 2);
  dot(11, -7, 4.5, '#2a1038');
  dot(12, -8, 1.6, 'white');
  shape('#ffca27', -1, 0, -31, -14 - wing * 22, -24, -1 - wing * 12, -34, -4 - wing * 12, -21, 7, -9, 9);
  shape('#fff8bc', -1, 0, -31, -14 - wing * 22, -18, -1 - wing * 10);
  c.restore();
  c.fillStyle = '#ff9865';
  c.fillRect(0, 0, 900, 3);
  c.fillRect(0, 497, 900, 3);
}

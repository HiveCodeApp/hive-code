import { memo, useLayoutEffect, useRef } from 'react';

// Paint the coast on a low-resolution grid only when the viewport changes.
// A fixed seed keeps the stars, ridges and trees from jumping on a replay.
function landscape(canvas: HTMLCanvasElement, tide: HTMLCanvasElement) {
  const { clientWidth, clientHeight } = canvas;
  const scale = Math.max(1.5, clientWidth / 560, clientHeight / 390);
  const w = Math.round(clientWidth / scale);
  const h = Math.round(clientHeight / scale);
  const ctx = canvas.getContext('2d');
  if (!ctx || !w || !h || (canvas.width === w && canvas.height === h)) return;
  canvas.width = w;
  canvas.height = h;
  let seed = 42301;
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  }
  const block = (x: number, y: number, width: number, height: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.floor(x), Math.floor(y), width, height);
  };
  const sea = Math.round(h * (w > h ? 0.205 : 0.235));
  const fade = (y: number, end: number, colors: string[]) => {
    const grad = ctx.createLinearGradient(0, y, 0, end);
    colors.forEach((color, i) => grad.addColorStop(i / (colors.length - 1), color));
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, w, end - y);
  };
  fade(0, sea, ['#0b113e', '#172d76', '#4751aa', '#f798bf']);
  // Rippling curtains in the night sky.
  for (let x = 0; x < w; x++) {
    const hem = sea * (0.31 + 0.1 * Math.sin(x * 0.063) + 0.16 * Math.cos(1.3 + x * 0.03));
    const aurora = ctx.createLinearGradient(0, hem - sea * 0.57 - random(8), 0, hem + 2);
    aurora.addColorStop(0, '#00ffdf00');
    aurora.addColorStop(0.7, '#00ecca73');
    aurora.addColorStop(0.92, '#55ffd4ad');
    aurora.addColorStop(1, '#20cfca00');
    ctx.fillStyle = aurora;
    ctx.globalAlpha = 0.45 + 0.18 * Math.sin(x * 0.19) + 0.1 * random(4);
    ctx.fillRect(x, 0, 1, Math.ceil(hem + 2));
  }
  ctx.globalAlpha = 1;
  for (let i = 0; i < w / 3; i++) {
    const x = random(w),
      y = random(sea * 0.7);
    if (i % 15 === 0) {
      block(x - 1, y, 3, 1, '#9aedff');
      block(x, y - 1, 1, 3, '#9aedff');
    }
    block(x, y, 1, 1, i % 3 ? '#fffae6' : '#7fb4fe');
  }
  const moon = Math.round(w * (w > h ? 0.68 : 0.51));
  const radius = Math.max(6, Math.round(sea * 0.15));
  for (let y = -radius; y <= radius; y++) {
    const reach = Math.round(Math.sqrt(radius ** 2 - y ** 2));
    block(moon - reach, sea * 0.37 + y, reach * 2, 1, y < 0 ? '#fffde4' : '#ffe2a1');
  }

  // Two staggered ridges with a lit slope and a broken snow line.
  for (let row = 0; row < 2; row++) {
    for (let center = -10; center < w + 35; center += 24 + random(46)) {
      const peak = Math.floor(sea * (0.25 + random(33) / 100) * (row ? 0.8 : 1));
      for (let dx = -peak * 2; dx <= peak * 2; dx++) {
        const rise = peak - Math.round(Math.abs(dx) * 0.72) + random(3);
        if (rise <= 0) continue;
        const shadow = dx > random(3) - 1;
        const color = row ? (shadow ? '#172d77' : '#3155a7') : shadow ? '#42459a' : '#7278ca';
        const cap = Math.max(0, Math.floor((rise - peak * 0.52) * (0.4 + random(5) * 0.13)));
        const x = center + dx;
        block(x, sea - rise, 1, rise, color);
        if (cap) {
          block(x, sea - rise, 1, cap, shadow ? '#7297f6' : '#addaff');
          if (!shadow) block(x, sea - rise, 1, 1 + random(2), '#ffdfd7');
        }
      }
    }
  }

  fade(sea, h, ['#164d9b', '#103b82', '#102e70', '#0b215d', '#0e164a']);
  for (let i = 0; i < (w * h) / 72; i++) {
    const x = random(w),
      y = sea + random(h - sea);
    block(x, y, 1 + random(9), 1, i % 3 ? '#4fcaff19' : '#07104a39');
    if (i % 17 === 0) {
      block(x, y, 4, 1, '#63deff69');
      block(x + 4, y + 1, 3, 1, '#4fbeff59');
    }
  }
  for (let y = 2; y < (h - sea) * 0.68; y++) {
    ctx.globalAlpha = Math.max(0, 0.48 - y / h);
    const width = 12 + y / 2;
    block(moon + random(width) - width / 2, sea + y, 2 + random(7), 1, y % 3 ? '#96dcff' : '#ffe6bc');
  }
  ctx.globalAlpha = 1;

  // Long, broken reflections of the aurora. Only the highlights drift.
  tide.width = w;
  tide.height = h;
  const waves = tide.getContext('2d')!;
  for (let y = sea + 4; y < h; y += 2) {
    const depth = (y - sea) / (h - sea);
    const shift = Math.sin(y * 0.6) * (3 + depth * 8) + random(10);
    for (let x = 0; x < w; x += 3 + random(8)) {
      if (Math.abs(x / w - 0.5) > 0.29 + (1 - depth) ** 2 * 0.6) continue;
      const light = Math.sin((x + shift) * 0.063) + 0.74 * Math.sin(x * 0.133 - depth * 5);
      if (light < -0.15) continue;
      waves.fillStyle = light > 1.38 ? '#46ffd6' : light < 0.43 ? '#c368ff' : '#22aef9';
      waves.globalAlpha = (1 - 0.7 * depth) * (0.09 + random(16) / 100);
      waves.fillRect(x, y, 2 + random(12), 1 + Math.floor(depth + random(2) * 0.5));
    }
  }
  for (let i = 0; i < w / 2; i++) {
    const x = random(w),
      y = sea + 9 + random(h - sea - 19);
    waves.globalAlpha = 0.16 + random(28) / 100;
    waves.fillStyle = '#68eeff';
    waves.fillRect(x, y, 3 + random(6), 1);
    waves.fillRect(x + 4, y - 1, 3 + random(7), 1);
  }

  function pine(x: number, y: number, height: number, near: boolean) {
    block(x - 1, y - height, 2, height, '#111844');
    for (let i = 2; i < height - 1; i++) {
      const reach = Math.floor(i * 0.26 * (0.65 + (i % 5) / 10));
      const color = near ? (i % 5 === 1 ? '#92ccff' : i % 5 === 2 ? '#357ab6' : '#102959') : '#11235d';
      block(x - reach, y - height + i, reach * 2 + 1, 1, color);
      if (near) block(x, y - height + i, reach + 1, 1, i % 5 === 1 ? '#4b81c7' : '#0a1950');
    }
  }
  for (let x = 0; x < w; x += 2) pine(x, sea, 4 + random(8), false);
  block(0, sea, w, 1, '#739adf');
  for (const side of [0, 1]) {
    const edge = (x: number) => (side ? w - x : x);
    const shore = Math.floor(Math.min(w * 0.3, sea * 2.1));
    for (let x = 0; x < shore; x++) {
      const depth = Math.floor(3 + (shore - x) * 0.08 + Math.sin(x / 7) + random(2));
      block(edge(x), sea - 2, 1, depth, '#426dcc');
      block(edge(x), sea - 3, 1, depth - 3, '#93caff');
      block(edge(x), sea + depth - 2, 1, 1, '#5ad5ff');
      if (x % 10 === 0) pine(edge(x), sea - 2, 8 + random(10), true);
    }
    const cabin = edge(Math.floor(shore * 0.43));
    block(cabin - 8, sea - 12, 17, 12, '#251744');
    block(cabin - 7, sea - 11, 15, 10, '#793251');
    block(cabin - 6, sea - 8, 4, 5, '#ff9432');
    block(cabin + 1, sea - 8, 4, 5, '#ff9432');
    block(cabin - 5, sea - 7, 2, 3, '#fff282');
    block(cabin + 2, sea - 7, 2, 3, '#fff282');
    for (let j = 0; j < 10; j++) {
      block(cabin - j - 1, sea - 20 + j, 2 * j + 3, 1, '#241b51');
      block(cabin - j - 1, sea - 21 + j, 3, 1, '#e4f9ff');
      block(cabin + j - 1, sea - 21 + j, 3, 1, '#89cbff');
    }
    for (let i = 0; i < 14; i++)
      block(cabin - 6 + random(12), sea + 10 + i * 2, 2 + random(6), 1, '#ffbf667d');
    for (let j = 0; j < 3; j++) pine(edge(2 + j * 9), sea + 2, 14 + random(17), true);

    // Snow banks frame the bottom corners, clear of the playable ice.
    for (let x = 0; x < w * 0.2; x++) {
      const y = Math.round(h - h * 0.11 * (1 - x / (w * 0.2)) ** 1.4 + Math.sin(x / 5) + random(2));
      block(edge(x), y, 1, h - y, '#3b6bbb');
      block(edge(x), y, 1, 4 + random(5), '#8ccaff');
      block(edge(x), y, 1, 2, '#cff7ff');
    }
    if (w > h) for (let j = 0; j < 4; j++) pine(edge(j * 10), h - 5, 18 + random(21), true);
  }
}

export const Coast = memo(function Coast({ sea }: { sea: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tide = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const draw = () => landscape(canvas, tide.current!);
    const watch = new ResizeObserver(draw);
    watch.observe(canvas);
    draw();
    return () => watch.disconnect();
  }, []);
  return (
    <div className="ff-coast" data-sea={sea} aria-hidden>
      <canvas ref={ref} width="0" height="0" />
      <canvas className="ff-tide" ref={tide} width="0" height="0" />
      {Array.from({ length: 26 }, (_, i) => (
        <i
          key={i}
          style={{
            left: ((i * 43 + 5) % 99) + '%',
            top: ((i * 67 + 13) % 98) + '%',
            animationDelay: -i * 0.45 + 's',
          }}
        />
      ))}
    </div>
  );
});

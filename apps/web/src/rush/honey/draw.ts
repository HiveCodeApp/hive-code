import { bee } from './bee';
import { depth, flat, polygon, skew, type Ink } from './blocks';
import type { Lane, Run } from './model';
import { cart, meadow, raft, shrub, sprinkler } from './orchard';
import { centers, HOP, jets } from './simulation';

function nectar(c: Ink, x: number, time: number, pickup: number) {
  c.save();
  c.globalAlpha *= 1 - pickup;
  flat(c, x, 0, 0.34, 0.24, '#3b673a50');
  c.translate(x, depth * skew * x - 0.5 + 0.045 * Math.sin(time * 4) - 0.52 * pickup);
  polygon(c, '#b3531b', 0, -0.31, 0.214, -0.012, 0.192, 0.15, 0, 0.263, -0.192, 0.15, -0.214, -0.012);
  polygon(c, '#ffae14', 0, -0.31, 0.19, -0.035, 0.172, 0.102, 0, 0.192, -0.172, 0.102, -0.19, -0.035);
  polygon(c, '#ffe867', 0, -0.31, 0, 0.192, -0.172, 0.102, -0.19, -0.035);
  c.fillStyle = '#ffffdd';
  c.fillRect(-0.108, -0.063, 0.075, 0.089);
  c.fillRect(0.172, -0.254, 0.156, 0.043);
  c.fillRect(0.226, -0.316, 0.048, 0.164);
  c.restore();
}

function ground(c: Ink, lane: Lane, extent: number, time: number) {
  const span = extent * 2 + 1;
  const { kind, row, speed } = lane;
  if (kind === 'cart') {
    flat(c, 0, 0, span, 1.03, '#5a576d');
    flat(c, 0, 0, span, 0.92, '#79768c');
    for (const s of [-1, 1]) {
      flat(c, 0, 0.32 * s, span, 0.14, '#6c687f');
      flat(c, 0, 0.45 * s, span, 0.05, '#ffdc8c');
    }
    for (let x = -extent; x <= extent; x++) {
      const u = x * Math.sign(speed);
      const v = depth * skew * u;
      const d = 0.16 * Math.sign(speed);
      polygon(c, '#bbb3bc', u - d, v - 0.14, u + d, v, u - d, v + 0.14, u - d * 0.32, v);
    }
  } else if (kind === 'water') {
    flat(c, 0, 0, span, 1.03, '#178fbb');
    flat(c, 0, -0.05, span, 0.88, '#2fc6da');
    flat(c, 0, 0.33, span, 0.12, '#1fafd2');
    for (let x = -extent; x <= extent; x++) {
      const dx = x + ((speed * time * 0.42) % 1);
      flat(c, dx, 0.24, 0.29, 0.044, '#affaf3');
      flat(c, dx + 0.32, -0.155, 0.44, 0.072, '#17b0ce');
      flat(c, dx + 0.12, -0.256, 0.14, 0.04, '#9ef2f1');
    }
    for (const s of [-1, 1]) flat(c, s * 4.5, 0, 0.06, 1, '#fffadbc0');
  } else if (kind === 'sprinkler') {
    const phase = jets(lane, time);
    flat(c, 0, 0, span, 1.03, '#447985');
    flat(c, 0, 0, span, 0.91, phase === 'warning' ? '#ff9350' : '#70a4ac');
    flat(c, 0, 0, span, 0.16, '#47798c');
    flat(c, 0, 0.043, span, 0.038, '#acdde3');
  } else {
    flat(c, 0, 0, span, 1.03, row % 2 ? '#9ddd62' : '#ace76a');
  }
}

function objects(c: Ink, lane: Lane, min: number, max: number, run: Run, time: number) {
  if (lane.kind === 'grass') {
    for (let x = min; x <= max; x++) {
      const v = Math.abs((Math.imul(x, 7919) ^ Math.imul(lane.row, 1319) ^ run.seed) % 137);
      meadow(c, x, v);
      const outside = Math.abs(x) > 4;
      if (outside || lane.bushes.includes(x))
        shrub(c, x, v, outside && (x + lane.row) % 2 === 0 && v % 4 !== 0);
    }
    if (lane.nectar !== null) {
      const pickup =
        time && run.nectar < 3 && run.hop?.row === lane.row && run.hop.x === lane.nectar
          ? run.hop.elapsed / HOP
          : 0;
      nectar(c, lane.nectar, time, pickup);
    }
  } else if (lane.kind === 'sprinkler') {
    const phase = jets(lane, run.time);
    for (let x = min; x <= max; x++) sprinkler(c, x, phase, time);
  } else {
    for (const x of centers(lane, run.time)) {
      if (x < min - 1 || x > max + 1) continue;
      const sign = Math.sign(lane.speed);
      if (lane.kind === 'water') raft(c, x, lane.width, sign);
      else {
        const index = Math.round((x - lane.offset - lane.speed * run.time) / lane.spacing);
        cart(c, x, lane.width, sign, Math.abs(index + lane.row));
      }
    }
  }
}

function player(c: Ink, run: Run, lift: number, time: number) {
  flat(c, 0.06, -0.022, 0.68 - lift * 0.32, 0.51, '#25223955');
  c.translate(0, -lift - 0.053 - Math.sin(time * 5) * 0.016);
  if (run.nectar === 3 || run.immunity > 0) {
    c.save();
    if (time && run.immunity > 0) c.globalAlpha *= Math.min(1, run.immunity * 6);
    c.beginPath();
    c.arc(0, -0.34, 0.683, 0, Math.PI * 2);
    c.fillStyle = '#9dfff43f';
    c.fill();
    c.strokeStyle = run.nectar === 3 ? '#d0fff8' : '#fff7';
    c.lineWidth = 0.04;
    c.stroke();
    c.beginPath();
    c.arc(0, -0.34, 0.61, 3.78, 4.28);
    c.stroke();
    c.restore();
  }
  c.scale(0.77, 0.77);
  c.translate(-0.05, 0);
  bee(c, time, run.direction === 'left' ? -1 : run.direction === 'right' ? 1 : 0, !!run.loss);
}

export function draw(c: Ink, width: number, height: number, run: Run, camera: number, reduced: boolean) {
  const time = reduced ? 0 : run.time;
  const progress = run.hop ? run.hop.elapsed / HOP : 0;
  const x = run.x + ((run.hop?.x ?? run.x) - run.x) * progress;
  const row = run.row + ((run.hop?.row ?? run.row) - run.row) * progress;
  const unit = Math.min(width / 10.6, height / 7.5);
  if (!unit) return;

  c.save();
  c.fillStyle = '#a8e164';
  c.fillRect(0, 0, width, height);
  const anchor = height * 0.735;
  c.translate(width / 2, anchor);
  c.scale(unit, unit);
  const half = width / (unit * 2);
  const extent = Math.ceil(half + 6);
  const lanes = run.lanes.filter(({ row }) => {
    const y = anchor / unit - (row - camera) * depth;
    return y > -extent * depth * skew - 1 && y < height / unit + extent * depth * skew + 2;
  });
  // Draw all surfaces first so the front edge of each elevated model stays visible.
  for (const lane of lanes) {
    const delta = lane.row - camera;
    c.save();
    c.translate(delta * skew, -delta * depth);
    ground(c, lane, extent, lane.kind === 'sprinkler' ? run.time : time);
    c.restore();
  }
  for (let i = lanes.length - 1; i >= 0; i--) {
    const lane = lanes[i];
    const delta = lane.row - camera;
    c.save();
    c.translate(delta * skew, -delta * depth);
    objects(c, lane, Math.floor(-half - delta * skew - 0.5), Math.ceil(half - delta * skew + 0.5), run, time);
    c.restore();
  }
  c.translate(x + skew * (row - camera), depth * (skew * x - row + camera));
  player(c, run, reduced ? 0 : 0.38 * Math.sin(progress * Math.PI), time);
  c.restore();

  // Light aerial haze separates the distant lanes from the playable foreground.
  const haze = c.createLinearGradient(0, 0, 0, height);
  haze.addColorStop(0, '#f6ffd994');
  haze.addColorStop(0.34, '#f6ffd900');
  haze.addColorStop(0.81, '#15494c00');
  haze.addColorStop(1, '#15494c58');
  c.fillStyle = haze;
  c.fillRect(0, 0, width, height);
}

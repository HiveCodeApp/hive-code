import { beat, type Lane } from './songs.ts';
import type { RhythmRun } from './run.ts';

const colors = ['#ff746c', '#ffcd4a', '#46e7ce', '#be95ff'];
const dark = ['#ce395c', '#eb8818', '#119bb0', '#8254e4'];
const arrow = new Path2D('M0 -30 L31 2 H14 V26 H-14 V2 H-31 Z');
const shine = new Path2D('M-20 -1 L0 -22 20 -1 0 -12Z');
const rotate = [-Math.PI / 2, Math.PI, 0, Math.PI / 2];
const alpha = (n: number) => Math.max(0, Math.min(1, n));

function glyph(c: CanvasRenderingContext2D, x: number, y: number, size: number, lane: number, pad = false) {
  c.save();
  c.translate(x, y);
  c.rotate(rotate[lane]);
  c.scale(size / 68, size / 68);
  c.lineJoin = 'round';
  c.strokeStyle = pad ? colors[lane] : '#110f28';
  c.lineWidth = pad ? 3 : 10;
  c.stroke(arrow);
  c.fillStyle = pad ? dark[lane] + '42' : dark[lane];
  c.fill(arrow);
  if (!pad) {
    c.translate(0, -3);
    c.lineWidth = 4;
    c.strokeStyle = '#fff2de';
    c.stroke(arrow);
    c.fillStyle = colors[lane];
    c.fill(arrow);
    c.fillStyle = '#ffffff95';
    c.fill(shine);
  }
  c.restore();
}

export function draw(canvas: HTMLCanvasElement, run: RhythmRun, motion: boolean) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = Math.min(2, window.devicePixelRatio);
  if (!width || !height) return;
  if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale);
  if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale);
  const c = canvas.getContext('2d')!;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, width, height);
  const column = width / 4;
  const size = Math.min(column * 0.77, height * 0.145);
  const line = height - size * 0.96;
  const pulse = beat(run.song);
  const travel = Math.min(2.05, Math.max(1.38, pulse * 3.45));
  const yAt = (t: number) => line * (1 - (t - run.time) / travel);
  const center = (lane: number) => (lane + 0.5) * column;
  const pulseTime = run.time - (run.song.id === 'video' ? run.song.first : 0);
  const step = Math.floor(pulseTime / pulse);
  const kick = motion ? (1 - (pulseTime / pulse - step)) ** 4 : 0;
  for (let i = 0; i < 4; i++) {
    const x = i * column;
    c.fillStyle = colors[i] + '0d';
    c.fillRect(x + 1, 0, column - 2, height);
    if (i) {
      c.fillStyle = '#b4a7ff22';
      c.fillRect(x - 0.5, 0, 1, height);
    }
  }
  for (let i = step; i < step + 9; i++) {
    const y = yAt(i * pulse + run.time - pulseTime);
    if (y < 0 || y > line) continue;
    c.fillStyle = i % 4 ? '#aaa5ef24' : '#f6dfff5c';
    c.fillRect(0, y, width, i % 4 ? 1 : 2);
    c.fillStyle = '#fbebffa8';
    c.fillRect(0, y, 6, 2);
    c.fillRect(width - 6, y, 6, 2);
  }
  const flash = run.feedback;
  const age = flash ? run.time - flash.time : Infinity;
  c.fillStyle = '#fff2bb';
  c.globalAlpha = 0.38 + kick * 0.4;
  c.fillRect(0, line - 1, width, 2.5);
  c.globalAlpha = 1;
  for (let i = 0; i < 4; i++) {
    const x = center(i);
    const lit = flash?.lane === i ? alpha(1 - age / 0.24) : 0;
    const hit = lit && flash?.rating !== 'Miss' && flash?.rating !== 'Offbeat';
    const color = lit && !hit ? '#ff4662' : colors[i];
    const r = size * 0.62;
    const gradient = c.createLinearGradient(0, line - 2.5 * r, 0, height);
    gradient.addColorStop(0, color + '00');
    gradient.addColorStop(1, color + '85');
    c.fillStyle = gradient;
    c.globalAlpha = 0.42 + lit * 0.58;
    c.fillRect(i * column + 1, line - 2.5 * r, column - 2, height);
    c.globalAlpha = 1;
    c.fillStyle = '#171431';
    c.beginPath();
    c.roundRect(x - r, line - r, r * 2, r * 2, r * 0.3);
    c.fill();
    c.lineWidth = 2 + lit * 2;
    c.strokeStyle = color;
    c.stroke();
    if (lit) {
      c.globalAlpha = lit * 0.67;
      c.fillStyle = color;
      c.fill();
      c.globalAlpha = 1;
    }
    glyph(c, x, line, size * 0.9, i, !hit);
  }

  // Render the past fraction of a beat as well, so a tap dissolves into
  // the target and late misses drift off the bottom instead of popping out.
  for (let i = Math.max(0, run.first - 4); i < run.notes.length; i++) {
    const note = run.notes[i];
    const { lane, rating, judgedAt } = note;
    const x = center(lane);
    const y = yAt(note.time);
    if (y < -size) break;
    const since = judgedAt === undefined ? 0 : run.time - judgedAt;
    if (rating && (since < 0 || !motion || since > 0.22)) continue;
    if (y > height + size) continue;
    if (rating && rating !== 'Miss') {
      burst(c, lane, x, line, size, since / 0.22);
      continue;
    }
    const fade = rating ? 1 - since / 0.22 : 1;
    c.globalAlpha = fade * alpha((y + size / 2) / size);
    if (motion && y < line) {
      const trail = c.createLinearGradient(0, y - size * 1.35, 0, y);
      trail.addColorStop(0, colors[lane] + '00');
      trail.addColorStop(1, colors[lane] + '75');
      c.fillStyle = trail;
      c.fillRect(x - size * 0.23, y - size * 1.35, size * 0.46, 1.35 * size);
    }
    glyph(c, x, y, size, lane);
    c.globalAlpha = 1;
  }
}

function burst(c: CanvasRenderingContext2D, lane: Lane, x: number, y: number, size: number, phase: number) {
  c.save();
  c.globalAlpha = alpha(1 - phase);
  c.strokeStyle = colors[lane];
  c.lineWidth = 4 * (1 - phase);
  c.beginPath();
  c.arc(x, y, size * (0.4 + phase * 0.6), 0, 2 * Math.PI);
  c.stroke();
  for (let i = 0; i < 9; i++) {
    const angle = i * ((Math.PI * 2) / 9);
    const distance = size * (0.5 + phase * (0.5 + (i % 3) * 0.15));
    c.fillStyle = i % 2 ? colors[lane] : '#fffada';
    c.fillRect(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance, 5, 5);
  }
  c.restore();
}

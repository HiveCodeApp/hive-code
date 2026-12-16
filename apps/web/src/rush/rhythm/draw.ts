import { beat, type Lane } from './songs.ts';
import { windowSeconds, type RhythmRun } from './run.ts';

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
  const pulse = beat(run.song);
  const travel = Math.min(2.05, Math.max(1.38, pulse * 3.45));
  // Reserve space for the full late window and an independent label per lane.
  const label = Math.max(10, Math.min(17, column * 0.18, height * 0.035));
  const line = (height - size * 0.62 - 1.9 * label) / (1 + windowSeconds / travel);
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
  c.fillStyle = '#fff2bb';
  c.globalAlpha = 0.38 + kick * 0.4;
  c.fillRect(0, line - 1, width, 2.5);
  c.globalAlpha = 1;
  for (let i = 0; i < 4; i++) {
    const x = center(i);
    const lane = i as Lane;
    const flash = run.flashes.findLast((f) => f.lane === lane);
    const age = flash ? run.time - flash.time : Infinity;
    const hold = run.holds.get(lane);
    const lit = hold?.pressed ? 1 : alpha(1 - age / 0.24);
    const missed = flash && ['Miss', 'Offbeat', 'Dropped'].includes(flash.rating);
    const color = missed ? '#ff7585' : colors[i];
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
    glyph(c, x, line, size * 0.9, i, true);
    if (hold) ribbon(c, lane, x, line, yAt(hold.end), size, hold.pressed);
    const message = hold && (!hold.pressed || age > 0.35) ? (hold.pressed ? 'HOLD' : 'PRESS') : flash?.rating;
    if (message) {
      c.save();
      c.globalAlpha = hold || !motion ? 1 : alpha((0.62 - age) / 0.19);
      c.font = '900 ' + label + 'px system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillStyle = missed ? '#ff8f99' : color;
      c.fillText(message, x, height - label * 0.56, column - 5);
      c.restore();
    }
  }

  for (let i = run.first; i < run.notes.length; i++) {
    const note = run.notes[i];
    if (note.judgedAt !== undefined) continue;
    const { lane } = note;
    const x = center(lane);
    const y = yAt(note.time);
    if (y < -size) break;
    c.globalAlpha = alpha((y + size / 2) / size);
    if (note.end !== undefined) ribbon(c, lane, x, y, yAt(note.end), size, false);
    else if (motion && y < line) {
      const trail = c.createLinearGradient(0, y - size * 1.35, 0, y);
      trail.addColorStop(0, colors[lane] + '00');
      trail.addColorStop(1, colors[lane] + '75');
      c.fillStyle = trail;
      c.fillRect(x - size * 0.23, y - size * 1.35, size * 0.46, 1.35 * size);
    }
    glyph(c, x, y, size, lane);
    c.globalAlpha = 1;
  }

  // Freeze each hit in song space at contact, including off-center Perfects.
  // Another key (or a later frame) must never relocate that arrow or its burst.
  for (const { lane, rating, time, offset, tail } of run.flashes) {
    const age = run.time - time;
    if (age > 0.28) continue;
    const x = center(lane);
    const miss = rating === 'Miss';
    const y = line * (1 + ((offset ?? 0) + (miss && motion ? age : 0)) / travel);
    if (motion && tail !== undefined && (miss || rating === 'Dropped') && age < 0.18) {
      c.globalAlpha = 1 - age / 0.18;
      ribbon(c, lane, x, y, Math.min(y, yAt(tail)), size, false);
      c.globalAlpha = 1;
    }
    if (offset !== undefined) {
      c.globalAlpha = motion ? alpha((0.28 - age) / (miss ? 0.28 : 0.16)) : Number(age < 0.2);
      glyph(c, x, y, size, lane);
      c.globalAlpha = 1;
    }
    if (motion && !miss && (offset !== undefined || rating === 'Held'))
      burst(c, lane, x, y, size, age / 0.28);
  }
}

function ribbon(
  c: CanvasRenderingContext2D,
  lane: Lane,
  x: number,
  head: number,
  tail: number,
  size: number,
  held: boolean,
) {
  const half = size * 0.22;
  const top = Math.max(-size, tail);
  c.save();
  c.lineJoin = 'round';
  c.beginPath();
  c.roundRect(x - half, top - half / 2, half * 2, head - top + half, half / 2);
  c.strokeStyle = '#120f2d';
  c.lineWidth = size * 0.12;
  c.stroke();
  c.strokeStyle = held ? '#ffffff' : '#fff4dc';
  c.lineWidth = size * (held ? 0.07 : 0.04);
  c.stroke();
  c.fillStyle = held ? colors[lane] : dark[lane];
  c.fill();
  c.clip();
  c.fillStyle = held ? '#ffffff85' : colors[lane];
  c.fillRect(x - half * 0.76, top, half * 0.3, head - top + half);
  const gap = size * 0.48;
  c.strokeStyle = held ? '#ffffffb8' : colors[lane];
  for (let y = tail + Math.max(1, Math.ceil(-tail / gap)) * gap; y < head; y += gap) {
    c.beginPath();
    c.moveTo(x - half, y - half * 0.55);
    c.lineTo(x, y);
    c.lineTo(x + half, y - half * 0.55);
    c.stroke();
  }
  c.fillStyle = '#fff8de';
  c.fillRect(x - half, tail - half / 4, half * 2, half / 2);
  c.restore();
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

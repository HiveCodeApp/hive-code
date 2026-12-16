import type { ArcadeSound } from '../sound';
import { connect } from './controls';
import { painter } from './draw';
import type { VaultRun } from './run';

export function play(
  game: VaultRun,
  sound: ArcadeSound,
  canvas: HTMLCanvasElement,
  stick: HTMLElement,
  drop: HTMLButtonElement,
  eco: () => boolean,
  update: () => void,
) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const art = painter(canvas, game);
  const inputs = !game.paused && game.active ? connect(game, art, canvas, stick, drop) : undefined;
  let frame = 0;
  let last = performance.now();
  let beat = -1;
  function resize() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    art.resize();
    art.draw(inputs?.cursor, reduced.matches);
  }
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  function tick(now: number) {
    if (!inputs || !game.active || game.paused) return;
    const dt = (now - last) / 1000;
    frame = requestAnimationFrame(tick);
    if (dt < 0.93 / (eco() ? 20 : 60)) return;
    last = now;
    const phase = game.phase;
    const shots = game.shots.length;
    const mines = game.mines.length;
    const events = game.advance(dt, inputs.poll());
    for (const cue of new Set(events)) sound.vault(cue);
    if (game.phase === 'won') sound.finish();
    if (game.phase === 'play') {
      const rhythm = Math.floor(game.time * 4);
      if (beat !== rhythm) sound.vaultBeat(rhythm, Math.floor(game.level / 5));
      beat = rhythm;
    }
    if (game.phase !== phase && game.phase === 'ready') {
      inputs.reset();
      sound.cue('reset');
    }
    if (phase !== game.phase || events.length || shots !== game.shots.length || mines !== game.mines.length)
      update();
    art.draw(inputs.cursor, reduced.matches);
  }
  if (inputs) frame = requestAnimationFrame(tick);
  return () => {
    inputs?.dispose();
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
}

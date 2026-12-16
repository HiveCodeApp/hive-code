import type { painter } from './draw';
import type { Controls, VaultRun } from './run';
import type { Point } from './vaults';

const moveKeys = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const bindings = [...moveKeys, 'KeyJ', 'KeyL', 'KeyK', 'KeyI', 'Space', 'KeyF'];

export function connect(
  game: VaultRun,
  art: ReturnType<typeof painter>,
  canvas: HTMLCanvasElement,
  stick: HTMLElement,
  drop: HTMLButtonElement,
) {
  const keys = new Set<string>();
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let cursor: Point | undefined;
  let trigger: number | undefined;
  let thumb: number | undefined;
  let dx = 0,
    dy = 0;
  let pressed = false,
    mine = false,
    partnerMine = false,
    partnerFire = false;
  let turnStarted = 0;
  let turnTap = 0;
  let canUsePads = !!navigator.getGamepads;
  const lastButton = [false, false];

  function center() {
    dx = dy = 0;
    stick.style.setProperty('--x', '0px');
    stick.style.setProperty('--y', '0px');
    thumb = undefined;
  }
  function reset() {
    center();
    keys.clear();
    trigger = cursor = undefined;
    pressed = mine = partnerMine = partnerFire = false;
    turnTap = 0;
    lastButton.fill(false);
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || !bindings.includes(e.code)) return;
      if (
        e.target instanceof HTMLInputElement ||
        (e.code === 'Space' && e.target instanceof HTMLButtonElement)
      )
        return;
      e.preventDefault();
      if (e.repeat) return;
      keys.add(e.code);
      if (e.code === 'Space') mine = true;
      if (e.code === 'KeyF') pressed = true;
      if (e.code === 'KeyI') partnerMine = true;
      if (e.code === 'KeyK') partnerFire = true;
      if (e.code === 'KeyJ' || e.code === 'KeyL') {
        turnStarted = performance.now();
        turnTap = e.code === 'KeyJ' ? -1 : 1;
        if (!game.duo) cursor = undefined;
      }
    },
    options,
  );
  window.addEventListener('keyup', (e) => keys.delete(e.code), options);
  window.addEventListener('blur', reset, options);
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      canvas.focus({ preventScroll: true });
      if (e.button === 2) {
        mine = true;
        return;
      }
      if (trigger !== undefined) return;
      canvas.setPointerCapture(e.pointerId);
      cursor = art.point(e.clientX, e.clientY);
      trigger = e.pointerId;
      pressed = true;
    },
    options,
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (trigger === e.pointerId || (trigger === undefined && e.pointerType !== 'touch'))
        cursor = art.point(e.clientX, e.clientY);
    },
    options,
  );
  canvas.addEventListener(
    'pointerleave',
    (e) => {
      if (!pressed && trigger === undefined && e.pointerType !== 'touch') cursor = undefined;
    },
    options,
  );
  canvas.addEventListener(
    'lostpointercapture',
    (e) => {
      if (trigger === e.pointerId) trigger = undefined;
    },
    options,
  );

  function steer(e: PointerEvent) {
    if (thumb !== e.pointerId) return;
    const rect = stick.getBoundingClientRect();
    const x = e.clientX - rect.x - rect.width / 2;
    const y = e.clientY - rect.y - rect.height / 2;
    const max = rect.width * 0.29;
    const length = Math.max(max, Math.hypot(x, y));
    dx = x / length;
    dy = y / length;
    stick.style.setProperty('--x', dx * max + 'px');
    stick.style.setProperty('--y', dy * max + 'px');
  }
  stick.addEventListener(
    'pointerdown',
    (e) => {
      if (thumb !== undefined) return;
      thumb = e.pointerId;
      stick.setPointerCapture(thumb);
      steer(e);
    },
    options,
  );
  stick.addEventListener('pointermove', steer, options);
  stick.addEventListener(
    'lostpointercapture',
    (e) => {
      if (thumb === e.pointerId) center();
    },
    options,
  );
  drop.addEventListener(
    'click',
    () => {
      mine = true;
      canvas.focus({ preventScroll: true });
    },
    options,
  );

  function poll() {
    const key = (code: string) => Number(keys.has(code));
    const arrows = { x: key('ArrowRight') - key('ArrowLeft'), y: key('ArrowDown') - key('ArrowUp') };
    const controls: Controls[] = [
      {
        x: dx || key('KeyD') - key('KeyA') || (!game.duo ? arrows.x : 0),
        y: dy || key('KeyS') - key('KeyW') || (!game.duo ? arrows.y : 0),
        aim: cursor,
        fire: trigger !== undefined || pressed || keys.has('KeyF'),
        mine,
      },
    ];
    if (game.duo) controls.push(arrows);
    const secondary = controls[controls.length - 1];
    // Give taps fine control and accelerate longer turns to swing around.
    const turn = key('KeyL') - key('KeyJ') || turnTap;
    secondary.turn = turn * Math.min(1, 0.29 + (performance.now() - turnStarted) / 320);
    if (turn) secondary.aim = undefined;
    turnTap = 0;
    secondary.fire ||= partnerFire || keys.has('KeyK');
    secondary.mine ||= partnerMine;
    pressed = mine = partnerMine = partnerFire = false;

    // A single standard pad belongs to the guest in a two-player run.
    let pads: (Gamepad | null)[] = [];
    if (canUsePads) {
      try {
        pads = navigator.getGamepads().filter((p) => p?.mapping === 'standard');
      } catch {
        // Some embedded browsers do not allow access to the Gamepad API.
        canUsePads = false;
      }
    }
    for (const [i, input] of controls.entries()) {
      const pad = pads[i - (pads.length === 1 && game.duo ? 1 : 0)];
      if (pad) {
        if (Math.hypot(pad.axes[0], pad.axes[1]) > 0.17) {
          input.x = pad.axes[0];
          input.y = pad.axes[1];
        }
        if (Math.hypot(pad.axes[2], pad.axes[3]) > 0.26) {
          input.aim = undefined;
          if (i === 0) cursor = undefined;
          input.angle = Math.atan2(pad.axes[3], pad.axes[2]) + (art.tall ? Math.PI / 2 : 0);
        }
        input.fire ||= pad.buttons[7].pressed || pad.buttons[0].pressed;
        const tap = pad.buttons[6].pressed || pad.buttons[1].pressed;
        input.mine ||= tap && !lastButton[i];
        lastButton[i] = tap;
      } else lastButton[i] = false;
      if (art.tall) [input.x, input.y] = [-(input.y ?? 0), input.x];
    }
    return controls;
  }
  return {
    poll,
    reset,
    get cursor() {
      return cursor;
    },
    dispose() {
      reset();
      listeners.abort();
    },
  };
}

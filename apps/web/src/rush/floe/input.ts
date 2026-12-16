import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { Direction } from './run';

const keys: Record<string, Direction> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
};

type Action = 'undo' | 'retry' | 'pause' | 'hint';
const actions: Record<string, Action> = {
  KeyZ: 'undo',
  Backspace: 'undo',
  KeyR: 'retry',
  KeyP: 'pause',
  KeyH: 'hint',
};

// Single presses never wait for an animation. Keep only one repeating source
// so a new direction, pause or pointer press can interrupt a long crossing.
export function useInput(
  active: boolean,
  held: boolean,
  step: (dir: Direction) => boolean,
  press: (action: Action) => void,
  pause: () => void,
) {
  const timer = useRef<number | undefined>(undefined);
  const key = useRef('');
  function stop() {
    key.current = '';
    window.clearTimeout(timer.current);
  }
  function move(dir: Direction, count = 1, code = '') {
    stop();
    if (!active) return;
    key.current = code;
    const repeat = () => {
      if (!step(dir) || --count <= 0) return stop();
      timer.current = window.setTimeout(repeat, 145);
    };
    if (!step(dir) || --count <= 0) return stop();
    timer.current = window.setTimeout(repeat, code ? 245 : 145);
  }
  const down = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.isComposing ||
      event.target instanceof HTMLInputElement
    )
      return;
    const dir = keys[event.code],
      action = actions[event.code];
    if (!(dir && active) && !action) return;
    event.preventDefault();
    if (event.repeat) return;
    if (dir) move(dir, Infinity, event.code);
    else {
      stop();
      press(action);
    }
  });
  const blur = useEffectEvent(() => {
    stop();
    pause();
  });
  useLayoutEffect(() => {
    if (held) return;
    const release = (event: KeyboardEvent) => {
      if (key.current === event.code) stop();
    };
    const hide = () => {
      if (document.hidden) blur();
    };
    const handle = (event: KeyboardEvent) => down(event);
    const leave = () => blur();
    window.addEventListener('keydown', handle);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', leave);
    document.addEventListener('visibilitychange', hide);
    return () => {
      stop();
      window.removeEventListener('keydown', handle);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', leave);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [held, active]);
  return { stop, move };
}

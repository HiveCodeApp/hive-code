import type { ArcadeReceiver } from '../../../../packages/contracts/src/updates.ts';

const detached = (window as Window & { hiveArcade?: ArcadeReceiver }).hiveArcade;
const arcade = window.hiveDesktop?.arcade ?? detached;
const prepare = arcade?.prepareRawMouse;
export const hasRawMouseSetting = !!prepare;

let owner: HTMLCanvasElement | undefined;

export function ownsAimLock(canvas = owner) {
  if (!canvas?.isConnected) return false;
  // In Aim Relay the document reports the shadow host, not the locked canvas.
  const root = canvas.getRootNode() as Document | ShadowRoot;
  return root.pointerLockElement === canvas;
}

export function releaseAimLock(canvas?: HTMLCanvasElement) {
  if (canvas && canvas !== owner) return;
  owner = undefined;
  if (document.pointerLockElement) document.exitPointerLock();
}

// Check the current drill again after desktop IPC. Windows raw mode never
// retries with accelerated cursor movement if unadjusted input is denied.
export async function requestAimLock(canvas: HTMLCanvasElement, current: () => boolean, raw: boolean) {
  if (prepare && !(await prepare())) throw new Error('Mouse input unavailable');
  if (!current()) return;
  if (!canvas.isConnected || !canvas.matches(':focus') || document.hidden || !document.hasFocus())
    throw new Error('Game inactive');
  owner = canvas;
  try {
    const request = raw
      ? canvas.requestPointerLock({ unadjustedMovement: true })
      : canvas.requestPointerLock();
    await request;
    if (current() && arcade?.confineMouse && !(await arcade.confineMouse()))
      throw new Error('Window capture unavailable');
    return raw && !!request;
  } catch (error) {
    if (!raw || prepare || !(error instanceof DOMException && error.name === 'NotSupportedError'))
      throw error;
    if (current()) await canvas.requestPointerLock();
    return false;
  } finally {
    if (!current() && owner !== canvas && ownsAimLock(canvas)) document.exitPointerLock();
  }
}

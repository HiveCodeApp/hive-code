import type { ArcadeReceiver } from '../../../../packages/contracts/src/updates.ts';

const detached = (window as Window & { hiveArcade?: ArcadeReceiver }).hiveArcade;
export const allowPointerLock = (window.hiveDesktop?.arcade ?? detached)?.pointerLock !== false;

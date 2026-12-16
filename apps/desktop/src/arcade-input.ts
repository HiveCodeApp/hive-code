// A native mouse clip can outlive the game on Windows. Keep both renderers
// on direct aim there and deny lock requests at the session boundary too.
export const arcadePointerLock = process.platform !== 'win32';

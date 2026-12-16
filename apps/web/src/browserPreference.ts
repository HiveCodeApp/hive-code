export function readPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}
export function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    // The live selection is independent of device preference persistence.
    return false;
  }
}

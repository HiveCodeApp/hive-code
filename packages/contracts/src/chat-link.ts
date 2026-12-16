// Chat content is untrusted. Never resolve a path against Hive's authenticated
// loopback origin or pass an arbitrary protocol to the operating system.
export function chatLink(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^https?:\/\/[^/]/i.test(value) || /[\\\s\u0000-\u001f]/.test(value))
    return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url.href;
  } catch {
    // An invalid URL is just text.
  }
}

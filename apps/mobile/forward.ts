export type Forward = { label: string; port: number };
export const maxForwards = 6;
export const maxLabel = 40;

function validPort(port: number) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function validInput(port: string) {
  return /^[1-9][0-9]{3,4}$/.test(port) && validPort(Number(port));
}

export function makeForward(label: string, port: string): Forward | undefined {
  if (!validInput(port)) return;
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(label)) return;
  const name = label.trim();
  if (name && name.length <= maxLabel) return { label: name, port: Number(port) };
}

// Reconstruct just these two fields even when reading this app's own storage.
export function readForwards(raw: string | null): Forward[] {
  if (!raw) return [];
  let items: unknown;
  try {
    items = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(items)) return [];
  const saved: Forward[] = [];
  for (const item of items) {
    if (typeof item?.label !== 'string' || typeof item.port !== 'number') continue;
    const next = makeForward(item.label, String(item.port));
    if (next && !saved.some((other) => other.port === next.port)) saved.push(next);
    if (saved.length === maxForwards) break;
  }
  return saved;
}

function origin(port: number) {
  if (!validPort(port)) throw new RangeError('Invalid local port.');
  return `http://127.0.0.1:${port}`;
}

export function phoneUrl(port: number) {
  return origin(port) + '/phone';
}

export function isPhonePage(port: number, url: unknown) {
  return validPort(port) && url === phoneUrl(port);
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function pushRequest(
  port: number,
  url: unknown,
  data: unknown,
  androidPage?: string,
): string | undefined {
  if (androidPage !== undefined && !isPhonePage(port, androidPage)) return;
  if (!isPhonePage(port, url) && !(androidPage && url === origin(port))) return;
  if (typeof data !== 'string' || data.length > 160) return;
  try {
    const input: unknown = JSON.parse(data);
    if (
      input &&
      typeof input === 'object' &&
      Object.keys(input).length === 2 &&
      'kind' in input &&
      input.kind === 'hive-phone-push' &&
      'request' in input &&
      isUuid(input.request)
    ) {
      return input.request;
    }
  } catch {
    // Ignore unrelated or malformed messages without logging their content.
  }
}

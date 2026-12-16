import { redact as redactProvider } from '../../providers/src/types.ts';

// Keep the context around a value (especially command separators in an
// approval). Match partial quoted values too, while a reply is streaming.
const field =
  /(\b(?:[a-z0-9]{1,32}[_-]){0,5}(?:authorization|api[_-]?key|password|access[_-]?token|secret[_-]access[_-]key|secret|token)["']?[ \t]*(?::|=(?!=|>))[ \t]*(?:\r?\n[+-]?[ \t]+)?(?:(?:Bearer|Basic)[ \t]+)?)("(?:[^"\\\r\n]|\\.)*"?|'(?:[^'\\\r\n]|\\.)*'?|[^\s,"';&|}<>]+)/gi;
// A quoted search term can describe the marker without opening a key.
const keyStart = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?!["'`])/;
const keyEnd = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;

function mask(text: string, live: boolean) {
  const clean = text
    .replace(/\b([a-z][a-z\d+.-]{0,24}:\/\/)[^/\s@"']+@/gi, '$1[redacted]@')
    .replace(field, (_all, prefix: string, value: string) => {
      const quote = /^["']/.test(value) ? value[0] : '';
      return (
        prefix + quote + '[redacted]' + (quote && value.length > 1 && value.endsWith(quote) ? quote : '')
      );
    })
    .replace(/\b(?:[spr]k-[\w-]{12,}|gh[pousr]_[\w-]{15,}|github_pat_[\w-]{15,})/g, '[redacted]')
    .replace(/\b(Bearer[ \t]+)[a-z\d._~+/=-]{8,}/gi, '$1[redacted]')
    .replace(/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g, '[redacted]');
  // Never expose a plausible token prefix while waiting for its suffix.
  if (!live) return clean;
  return clean
    .replace(/\b([a-z][a-z\d+.-]{0,24}:\/\/)[^/\s@"']*:[^/\s@"']+$/i, '$1[redacted]')
    .replace(/\b(?:[spr]k-|gh[pousr]_|github_pat_)[\w-]*$|\beyJ[\w.-]*$/g, '[redacted]')
    .replace(/\b(Bearer[ \t]+)[a-z\d._~+/=-]+$/i, '$1[redacted]');
}

function project(text: string, hidden = false, live = false) {
  let clean = '';
  while (text) {
    const marker = (hidden ? keyEnd : keyStart).exec(text);
    if (!marker) break;
    if (!hidden) clean += mask(text.slice(0, marker.index), false) + '[redacted]';
    hidden = !hidden;
    text = text.slice(marker.index + marker[0].length);
  }
  if (!hidden) clean += mask(text, live);
  return { clean, hidden };
}

export function redact(text: string) {
  return project(text).clean;
}

// Keep unfinished plaintext local to a single reply. Replacing already
// masked text plus the next delta can re-expose the rest of a credential.
// Finished lines are projected exactly once, even in a long response.
export function replyRedactor() {
  let prefix = '',
    tail = '',
    hidden = false,
    last = 0,
    partial = '';
  let inKey = false;
  const read = (delta: string, finish = false) => {
    const newline = delta.lastIndexOf('\n');
    if (newline >= 0) {
      const text = tail + delta;
      const end = tail.length + newline + 1;
      // Retain a field with its possible indented value across stream deltas.
      const line = text.lastIndexOf('\n', end - 2) + 1;
      const retain = /[:=][ \t]*\r?\n$/.test(text.slice(line, end));
      const boundary = retain ? line : end;
      const done = project(text.slice(0, boundary), hidden);
      prefix += done.clean;
      hidden = done.hidden;
      tail = text.slice(boundary);
      last = 0;
    } else tail += delta;
    // Coalesce unusually long individual lines, e.g. generated JSON, without
    // delaying ordinary prose. Always flush on a block boundary and finish.
    if (finish || !last || tail.length < 8192 || tail.length - last >= 4096) {
      const current = project(tail, hidden, !finish);
      partial = current.clean;
      inKey = current.hidden;
      last = tail.length;
    }
    return prefix + partial;
  };
  return Object.assign(read, { inKey: () => inKey });
}
export function safeInstruction(value: string) {
  return (
    !/(?:-----BEGIN [^-]*PRIVATE KEY-----|\b(?:password|secret|token|api[_-]?key|authorization)["']?\s*[:=]\s*["']?\S+)/i.test(
      value,
    ) && redactProvider(redact(value)) === value
  );
}

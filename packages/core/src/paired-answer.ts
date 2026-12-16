import type { Message } from '../../contracts/src/index.ts';
import { redact as redactProvider } from '../../providers/src/types.ts';
import { redact } from './redact.ts';

// Rebuild a receipt from the same bounded, redacted assistant blocks on first
// delivery and after restart. The response boundary excludes later local turns.
export function pairedAnswer(messages: Message[]) {
  const text = redactProvider(
    redact(
      messages
        .filter((m) => m.role === 'assistant')
        .map((m) => m.text)
        .join('\n')
        .trim(),
    ),
  );
  if (!text) throw Error('No saved reply.');
  return text.length > 24000
    ? text.slice(0, 23970).replace(/[\ud800-\udbff]$/, '') + '\n[Response truncated]'
    : text;
}

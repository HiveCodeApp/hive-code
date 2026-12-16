import { runClaude } from './claude.ts';
import { runCodex } from './codex.ts';
import { ProviderError, type RunProviderInput } from './types.ts';
import { openWorkspace } from './workspace.ts';

export { ProviderError } from './types.ts';
export type { ProviderErrorKind, ProviderEvent, ProviderName, RunProviderInput } from './types.ts';

/**
 * Runs one provider turn inside the approved workspace and resolves when the turn finishes.
 * Rejects with a ProviderError on any failure (`kind: 'quota'` for usage limits,
 * `kind: 'cancelled'` with name "AbortError" when the signal fires).
 * The provider process and its descendants are stopped before the promise settles.
 */
export async function runProvider(input: RunProviderInput): Promise<void> {
  if (input.provider !== 'codex' && input.provider !== 'claude') {
    throw new ProviderError('input', 'Unknown provider');
  }
  if (typeof input.prompt !== 'string' || input.prompt.trim() === '') {
    throw new ProviderError('input', 'prompt is empty', input.provider);
  }
  if (input.signal.aborted) throw new ProviderError('cancelled', 'Cancelled', input.provider);
  input.onFinalText?.('');
  const workspace = openWorkspace(input.cwd, input.provider);
  if (input.provider === 'codex') await runCodex(input, workspace);
  else await runClaude(input, workspace);
}

// Browser-safe part of the host check. Reports contain only outcomes indexed
// like the signed GPU inventory. Paths, Python output and versions stay private.
export const runtimeMaxAge = 30 * 60_000;
export type Backend = 'cuda' | 'rocm' | 'metal';
export type CardRuntime = { backend: Backend; driver?: boolean; torch?: boolean };
export type RuntimeEvidence = { checkedAt: number; cards: (CardRuntime | null)[] };
export type RuntimePhase = 'idle' | 'checking' | 'complete' | 'expired' | 'unknown' | 'missing' | 'cancelled';

export function gpuBackend(name: string): Backend | null {
  if (/nvidia|geforce|quadro|tesla|\b[rg]tx\b/i.test(name)) return 'cuda';
  if (/\bamd\b|radeon|advanced micro devices/i.test(name)) return 'rocm';
  if (/\bapple\b/i.test(name)) return 'metal';
  return null;
}

export function currentEvidence(evidence: RuntimeEvidence | undefined, now: number) {
  return evidence &&
    evidence.checkedAt > 0 &&
    evidence.checkedAt <= now &&
    now - evidence.checkedAt < runtimeMaxAge
    ? evidence
    : undefined;
}

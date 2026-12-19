import type { AgentActivity, PermissionMode, Thread } from '../../contracts/src/index.ts';
import type { KeyAccess } from './key-tools.ts';

export type ProviderName = 'codex' | 'claude';
export type Permission = PermissionMode;

// Counters are cumulative within this Hive run. Cached reads are included in input.
// Windows are independent account readings keyed by label. Reset times are epoch ms.
export type ProviderUsage = {
  type: 'usage';
  context?: Thread['contextUsage'];
  /** Lead model for the latest increment, including any provider reroute. */
  model?: string;
  input?: number;
  output?: number;
  cached?: number;
  cacheWrite?: number;
  cacheWrite1h?: number;
  windows?: Array<{ label: string; usedPercent?: number; resetsAt?: number; status?: string }>;
};

// `effort` is the reasoning level the provider says the lead session runs at, such as `medium` or
// `xhigh`. Absent when the provider reported none.
export type ProviderEvent =
  | { type: 'text'; text: string; model?: string; effort?: string; newBlock?: boolean }
  | { type: 'session'; text: string; model?: string; effort?: string }
  | {
      type: 'status';
      text: string;
      compaction?: 'started' | 'completed';
      model?: string;
      commandId?: string;
      agent?: AgentActivity;
    }
  | ProviderUsage;

export type InputPart = { type: 'text'; text: string } | { type: 'image'; mime: string; data: string };
export type Steer = (message: string, parts?: InputPart[]) => Promise<void>;

export interface RunProviderInput {
  parts?: InputPart[];
  provider: ProviderName;
  model?: string;
  /** The reasoning level to run at. Omit for the model's own default. */
  effort?: string;
  permission?: Permission;
  currentPermission?: () => Permission | undefined;
  onPermissionChange?: (apply: (mode: Permission) => Promise<void>) => void;
  profileEnv?: NodeJS.ProcessEnv;
  /** Service-owned, per-turn interpreter. Never accepted from a prompt or a remote machine. */
  projectPython?: string;
  /** Recheck admission after CLI startup, before the first prompt. */
  confirmHardware?: () => void;
  readOnly?: boolean;
  /** Hive's own tools for asking the owner for a key. Ignored in a read-only run. */
  keys?: KeyAccess;
  cwd: string;
  prompt: string;
  sessionId?: string;
  signal: AbortSignal;
  emit: (e: ProviderEvent) => void;
  approve: (
    description: string,
    cancelled?: AbortSignal,
    eligibleForAuto?: () => boolean,
    // Only ordinary shell requests. Recheck the live request and workspace before reuse.
    commandEligible?: () => boolean,
  ) => Promise<boolean>;
  onFinalText?: (text: string) => void;
  onSteer: (callback: Steer) => void;
}

/** The mode in force now. A read-only or cancelled run never approves anything by itself. */
export function modeNow(input: RunProviderInput): Permission {
  if (input.readOnly || input.signal.aborted) return 'ask';
  return input.currentPermission?.() ?? input.permission ?? 'ask';
}
/** The provider approves routine actions: Auto, or Full access. */
export function automatic(input: RunProviderInput) {
  const mode = modeNow(input);
  return mode === 'auto' || mode === 'full';
}

export type ProviderErrorKind = 'quota' | 'auth' | 'cancelled' | 'policy' | 'protocol' | 'input' | 'failed';

/** Every failure thrown by runProvider is a ProviderError. Cancellation has name "AbortError". */
export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly provider: ProviderName | undefined;

  constructor(kind: ProviderErrorKind, message: string, provider?: ProviderName) {
    super(message);
    this.name = kind === 'cancelled' ? 'AbortError' : 'ProviderError';
    this.kind = kind;
    this.provider = provider;
  }
}

export type Dict = Record<string, unknown>;

export function dict(value: unknown): Dict | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Dict) : undefined;
}

export function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function clip(text: string, max = 2000): string {
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more chars]` : text;
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(sk|rk|pk)-[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g,
  /\b(gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}\b/g,
  /((?:api[_-]?key|token|secret|password|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi,
];

/** Best-effort removal of token-shaped strings from provider diagnostics before they leave the adapter. */
export function redact(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (_match, prefix: unknown) =>
      typeof prefix === 'string' && /[:=]/.test(prefix) ? `${prefix}[redacted]` : '[redacted]',
    );
  }
  return out;
}

/** A provider's reasoning level id, such as `low`, `xhigh` or `max`. Anything else is dropped. */
export function effortLevel(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,23}$/.test(value) ? value : undefined;
}

/** Model and session identifiers become argv entries or protocol fields. Reject anything flag-shaped. */
export function assertIdentifier(label: string, value: string, provider: ProviderName): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@/\[\]-]{0,199}$/.test(value)) {
    throw new ProviderError('input', `Invalid ${label}`, provider);
  }
}

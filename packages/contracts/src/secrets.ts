import { z } from 'zod';

// An agent names the keys it needs. The owner types them into a separate
// window. Values travel only from that window to the service that runs the
// command. They never enter a thread, a receipt, an event or a log.

const reserved =
  /^(PATH|HOME|USER|SHELL|IFS|ENV|BASH_ENV|PWD|TMPDIR|TEMP|TMP|COMSPEC|PATHEXT|SYSTEMROOT|WINDIR|APPDATA|LOCALAPPDATA|USERPROFILE|NODE_OPTIONS|NODE_PATH|PYTHONPATH|PYTHONHOME|PYTHONSTARTUP|PERL5LIB|PERL5OPT|RUBYOPT|RUBYLIB|EDITOR|VISUAL|PAGER)$|^(LD_|DYLD_|GIT_|HIVE_|ELECTRON_|NPM_CONFIG_|CODEX_|CLAUDE_)/;

/** The environment variable a key is given to. Names that change how programs start are refused. */
export const secretName = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{1,63}$/)
  .refine((name) => !reserved.test(name));
export const secretBytes = 16384;
export const secretValue = z
  .string()
  .min(1)
  .refine((value) => !value.includes('\0') && new TextEncoder().encode(value).length <= secretBytes);

/** Shown to the owner. Everything here was written by an agent, except `saved`, and is untrusted text. */
export type SecretRequest = {
  id: string;
  /** What the keys are for. The owner's answer allows this one action. */
  action:
    | { kind: 'command'; command: string }
    // `file` is relative to the thread's folder. Git already ignores it.
    | { kind: 'file'; file: string };
  keys: {
    name: string;
    /** Such as `Stripe test key`. */
    label: string;
    reason: string;
    /** A value is already saved for this project. The owner can allow it without typing it again. */
    saved: boolean;
  }[];
};

const id = z.uuid();
/** POST /api/secrets. */
export const secretAction = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('answer'),
    thread: id,
    request: id,
    // A key left out uses its saved value.
    values: z.partialRecord(secretName, secretValue),
    // Keys to keep for this project. The rest are used once.
    save: z.array(secretName).max(8),
  }),
  z.strictObject({ kind: z.literal('decline'), thread: id, request: id }),
  z.strictObject({ kind: z.literal('forget'), name: secretName }),
]);
export type SecretAction = z.infer<typeof secretAction>;

/** GET /api/secrets. Names only. A saved value can be replaced or forgotten, never read back. */
export type SavedSecrets = {
  saved: { name: string; savedAt: number }[];
  /**
   * `keychain`: encrypted with a key held by the owner's desktop sign-in.
   * `file`: encrypted with a key in a private file, so it is only as safe as that user account.
   * `none`: this host can't save keys. Every key is used once.
   */
  protection: 'keychain' | 'file' | 'none';
};

// Credential shapes shared with the reply redactor. No flags, so a caller can
// test one without carrying a position between calls.
export const tokenShape = /\b(?:[spr]k-[\w-]{12,}|gh[pousr]_[\w-]{15,}|github_pat_[\w-]{15,})/;
export const webTokenShape = /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/;
// A quoted search term can describe the marker without opening a key.
export const privateKeyStart = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?!["'`])/;

const issued = [
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\bwhsec_[A-Za-z0-9+/=]{20,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[\w-]{35}/,
  /\bxox[abeoprs]-[\w-]{16,}/,
  /\bglpat-[\w-]{20,}/,
  /\bnpm_[A-Za-z0-9]{36}\b/,
  /\bhf_[A-Za-z0-9]{30,}/,
  /\bSG\.[\w-]{16,}\.[\w-]{16,}/,
];
const assigned =
  /\b(?:[A-Za-z0-9]{1,32}[_-]){0,5}(?:api[_-]?key|access[_-]?key|access[_-]?token|auth[_-]?token|secret|password|token)["']?[ \t]*[:=][ \t]*["']?([\w+/=.~-]{20,})/gi;
const mixed = (text: string) => /\d/.test(text) && /[A-Za-z]/.test(text);

/**
 * Whether text contains something that is almost certainly a credential. A
 * false alarm interrupts ordinary writing, so commit hashes, IDs, placeholders
 * and variables such as `$API_KEY` don't count. Never proof that text is safe.
 */
export function looksLikeSecret(text: string): boolean {
  if (privateKeyStart.test(text) || webTokenShape.test(text)) return true;
  if (issued.some((shape) => shape.test(text))) return true;
  const token = tokenShape.exec(text)?.[0];
  if (token && mixed(token.replace(/^[a-z]+[-_]/, ''))) return true;
  for (const [, value] of text.matchAll(assigned)) if (mixed(value)) return true;
  return false;
}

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

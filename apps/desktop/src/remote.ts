import type { Readable } from 'node:stream';

export type RemoteResult = { ok: boolean; code: number | null; stdout: string; stderr: string };

/**
 * Commands on one confirmed server. `ssh.ts` implements it with the owner's
 * OpenSSH client. Output is capped and never logged, because it can hold the access key.
 */
export interface Remote {
  /** Runs a POSIX shell script with `sh`. The script is sent on stdin unless `input` uses it. */
  run(
    script: string,
    options?: { input?: Readable | Buffer; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<RemoteResult>;
}

import type { LibrarySide, SideBody } from '../../server/src/library-side.ts';
import type { Inspection } from './computers.ts';
import { ask, type Upstream } from './gateway.ts';
import type { Remote } from './remote.ts';
import { serverPackage } from './server-package.ts';
import { inspectServer, installServer, type SetupProgress } from './server-setup.ts';
import { SshError } from './ssh.ts';

// Connects the list of computers with what `server-setup.ts` finds and does there.

export async function inspect(remote: Remote, signal: AbortSignal): Promise<Inspection> {
  const found = await inspectServer(remote, signal);
  return found.state === 'ready'
    ? { kind: 'ready', port: found.port, access: found.access, managed: found.managed }
    : { kind: 'setup', detail: found.reason, installable: found.installable };
}

function words({ phase, part = 0 }: SetupProgress) {
  if (phase === 'uploading') return `Sending Hive to this computer, ${Math.floor(part * 100)}%.`;
  if (phase === 'testing') return 'Checking Hive on this computer.';
  if (phase === 'switching') return 'Starting Hive. Unfinished work is saved and continues.';
  return 'Looking at this computer.';
}

/** `root` is this app's own folder. Resolves to advice the owner should still see, if any. */
export const installer =
  (root: string) => async (remote: Remote, progress: (detail: string) => void, signal: AbortSignal) => {
    const pack = await serverPackage(root);
    if (!pack)
      throw new SshError(
        'This copy of Hive carries no server files. Install a released version first.',
        true,
      );
    const result = await installServer(remote, pack, (step) => progress(words(step)), signal);
    if (!result.ok) throw new SshError(result.reason);
    return [
      ...result.warnings,
      ...(result.linger ? [result.linger.reason + ' Command: ' + result.linger.command] : []),
    ].join(' ');
  };

/** A connected computer's chat library, through its tunnel. */
export function tunnelSide(upstream: Upstream): LibrarySide {
  return {
    async request(method: 'GET' | 'POST', path: string, body?: SideBody, signal?: AbortSignal) {
      const { session } = upstream;
      const answer = await ask(upstream, method, path, {
        body,
        headers: typeof body === 'string' ? {} : { 'content-type': 'application/octet-stream' },
        signal,
      });
      // The server restarted. The sync tries again with the new session.
      if (answer.status === 401) void upstream.renew(session).catch(() => {});
      const headers = new Headers();
      for (const name of ['etag', 'content-type', 'content-length']) {
        const value = answer.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      return { status: answer.status, headers, body: answer.body };
    },
  };
}

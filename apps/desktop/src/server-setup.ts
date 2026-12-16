import type { Inspection } from './computers.ts';
import type { Remote } from './remote.ts';
export const inspectServer = async (_remote: Remote, _signal: AbortSignal): Promise<Inspection> => ({
  kind: 'setup',
  detail: 'Not built yet.',
  installable: false,
});
export const installServer = async (
  _remote: Remote,
  _progress: (detail: string) => void,
  _signal: AbortSignal,
) => {};

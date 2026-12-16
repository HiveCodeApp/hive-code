// Child of the two-service browser test. Never open an external listener.
import { serve } from '../apps/server/src/server.ts';
if (!process.send) throw Error('Use the pairing browser test.');
process.once('message', async ({ accountRoot, secret }: { accountRoot: string; secret: string }) => {
  const host = await serve({
    cwd: process.cwd(),
    port: 0,
    db: ':memory:',
    accountRoot,
    limit: 1,
    available: ['demo'],
    secret,
    discover: async () => ({
      os: 'Windows 11',
      arch: 'x64',
      cpu: 'CPU',
      logicalCores: 12,
      physicalCores: null,
      memoryBytes: 16 * 1024 ** 3,
      gpus: [{ name: 'Fixture GPU', vramBytes: null, driver: null }],
      graphicsStatus: 'detected',
      battery: null,
      warnings: [],
    }),
  });

  if (!process.connected) return host.close();
  process.once('disconnect', () => void host.close());
  process.send!(host.origin);
});

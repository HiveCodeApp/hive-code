import { z } from 'zod';
import { bundledExtensions, optionalExtensions } from '../../../packages/extensions/src/bundled.ts';
import {
  customManifestSchema,
  extensionBytes,
  type Manifest,
} from '../../../packages/extensions/src/manifest.ts';
import { openRegistry, type ExtensionBook } from '../../../packages/extensions/src/registry.ts';
import {
  digestManifest,
  fingerprint,
  verifyManifest,
} from '../../../packages/extensions/src/verification.ts';
import type { ExtensionState, GameSlot, Library, ProofInfo } from '../../../packages/extensions/src/api.ts';
import type { HostSample } from '../../../packages/worker/src/host.ts';
import { admission, DEFAULT_ADMISSION_POLICY } from '../../../packages/worker/src/admission.ts';
import { privatePhoneFile } from './phone-trust.ts';

const MiB = 1024 ** 2;
function proof(manifest: Manifest): ProofInfo {
  return {
    sha256: digestManifest(manifest),
    ...(manifest.proof && { fingerprint: fingerprint(manifest.proof.publisher) }),
  };
}

export function inspectPackage(value: unknown) {
  const result = customManifestSchema.safeParse(value);
  if (!result.success || !verifyManifest(result.data)) return null;
  return { manifest: result.data, ...proof(result.data) };
}

const install = z.strictObject({
  kind: z.enum(['install', 'update']),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
  manifest: customManifestSchema,
});

// Each home has one service. Keep the validated launch list off the hot SQLite
// path and update it in the same tick as a successful registry transaction.
export function extensionService(root?: string) {
  const registry = openRegistry(
    root ? privatePhoneFile(root, 'extensions.sqlite') : ':memory:',
    bundledExtensions,
    optionalExtensions,
  );
  let library: Library;
  let games: GameSlot[];
  let hardware = false;

  function publish(book: ExtensionBook) {
    const next: GameSlot[] = [];
    let granted = false;
    const entries = book.entries.map((entry) => {
      const { manifest, enabled, grants, bundled } = entry;
      if (enabled) {
        if (manifest.kind === 'game') {
          const { id, name, version, game } = manifest;
          next.push({ id, name, version, game, bundled, activity: grants.includes('activity') });
        } else if (grants.includes('hardware')) granted = true;
      }
      return { ...entry, ...proof(manifest) };
    });
    games = next;
    hardware = granted;
    library = { revision: book.revision, entries };
    return library;
  }
  let seen: number;
  function refresh() {
    const version = registry.dataVersion();
    if (version !== seen) {
      publish(registry.read());
      seen = version;
    }
    return library;
  }
  try {
    refresh();
  } catch (error) {
    registry.close();
    throw error;
  }
  return {
    read: refresh,
    apply(request: unknown) {
      refresh();
      if (
        request &&
        typeof request === 'object' &&
        'kind' in request &&
        (request.kind === 'install' || request.kind === 'update')
      ) {
        const result = install.safeParse(request);
        if (
          !result.success ||
          Buffer.byteLength(JSON.stringify(request)) > extensionBytes + 256 ||
          digestManifest(result.data.manifest) !== result.data.sha256
        )
          throw Error('Review the package again before installing.');
        const { kind, revision, manifest } = result.data;
        return publish(registry.apply({ kind, revision, manifest }));
      }
      return publish(registry.apply(request));
    },
    snapshot(host: HostSample, active: number, blocked: boolean): ExtensionState | undefined {
      try {
        refresh();
      } catch {
        // Never keep granting access from a stale or unreadable catalog.
        return undefined;
      }
      const state: ExtensionState = { revision: library.revision, games };
      if (hardware) {
        // Preserve the volume-dependent part of Hive's disk headroom without
        // revealing its capacity to a workload. The planner reserves 2 GiB.
        const extra = Math.max(
          0,
          host.diskTotal * DEFAULT_ADMISSION_POLICY.minDiskFraction - DEFAULT_ADMISSION_POLICY.minDiskBytes,
        );
        state.sample = {
          cores: host.cores,
          cpuPercent: host.cpuPercent,
          memoryMiB: Math.floor(host.memoryTotal / MiB),
          availableMiB: Math.floor(host.memoryAvailable / MiB),
          diskMiB: Math.max(0, Math.floor((host.diskAvailable - extra) / MiB)),
          active,
          blocked:
            blocked ||
            host.sampledAt > Date.now() ||
            !!admission(host, 0, 1) ||
            host.diskAvailable > host.diskTotal ||
            host.memoryAvailable > host.memoryTotal,
        };
      }
      return state;
    },
    close: registry.close,
  };
}

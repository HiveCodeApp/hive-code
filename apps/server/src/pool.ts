import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { PoolMachine } from '../../../packages/contracts/src/index.ts';
import { fingerprint, type HostRecord } from '../../../packages/worker/src/pairing.ts';
import { currentEvidence, runtimeMaxAge } from '../../../packages/worker/src/runtime-evidence.ts';
import { openTrustStore } from '../../../packages/worker/src/trust-store.ts';

export function coordinator(root: string) {
  const path = join(root, 'coordinator-id');
  try {
    writeFileSync(path, randomUUID(), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  return z.uuid().parse(readFileSync(path, 'utf8').trim());
}

// All names come from another machine. Drop control and direction overrides
// and mask credential-shaped fields before they reach the renderer.
function display(value: string, fallback = 'Unknown') {
  const cleaned = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
  if (
    !cleaned ||
    /(?:\bsk-|gh[pousr]_|github_pat_|bearer |password|token[ :=]|api[_-]?key[ :=]|private key|[A-Za-z0-9_-]{40,})/i.test(
      cleaned,
    )
  )
    return fallback;
  return cleaned;
}

function describe(host: HostRecord, now: number): PoolMachine {
  const { capabilities: cap, activity, lastReportAt } = host;
  const sampledAt = activity?.sampledAt ?? lastReportAt;
  const grant = activity?.taskGrant;
  let taskGrant = grant && grant.expiresAt > now ? grant : undefined;
  if (taskGrant?.projectRuntime && !currentEvidence(taskGrant.projectRuntime, now)) {
    taskGrant = { ...taskGrant };
    delete taskGrant.projectRuntime;
  }
  const fresh =
    lastReportAt !== null && lastReportAt <= now && sampledAt !== null && now - sampledAt <= 30_000;
  return {
    id: host.deviceId,
    name: display(host.name, 'Paired machine'),
    lastReportAt,
    capabilities: cap && {
      os: display(cap.os),
      arch: display(cap.arch),
      logicalCores: cap.logicalCores,
      memoryBytes: cap.memoryBytes,
      gpus: cap.gpus.map((gpu) => ({ name: display(gpu.name, 'GPU'), vramBytes: gpu.vramBytes })),
      ...(cap.render ? { render: cap.render } : {}),
      encoders: cap.encoders.map((encoder) => display(encoder, '')).filter(Boolean),
    },
    activity:
      activity && fresh
        ? {
            agents: activity.agents,
            ...(activity.gpuBusy !== undefined && { gpuBusy: activity.gpuBusy }),
            ...(activity.onBattery !== undefined && { onBattery: activity.onBattery }),
            ...(activity.gpuLoad && { gpuLoad: activity.gpuLoad }),
            cpuPercent: activity.cpuPercent,
            memoryAvailable: activity.memoryAvailable,
            diskTotal: activity.diskTotal,
            diskAvailable: activity.diskAvailable,
            // Discovery only; the sender and the worker verify each other themselves.
            ...(taskGrant && { taskGrant }),
            // An install check from the future or past its age says nothing about now.
            ...(activity.runtime &&
              activity.runtime.checkedAt <= now &&
              now - activity.runtime.checkedAt < runtimeMaxAge && { runtime: activity.runtime }),
          }
        : null,
  };
}

/** Optional local view of signed reports. No trust mutations or network access. */
export function openMachinePool(root?: string) {
  let trust: ReturnType<typeof openTrustStore> | undefined;
  if (root) {
    try {
      trust = openTrustStore(join(root, 'trust.sqlite'), { coordinatorId: coordinator(root) });
    } catch {
      // A missing or damaged private registry must never prevent local work.
    }
  }
  return {
    machines(now = Date.now()): PoolMachine[] {
      try {
        const hosts = trust?.list().filter((host) => host.status === 'trusted') ?? [];
        const machines = hosts.map((host) => describe(host, now));
        // Resolve collisions after sanitizing labels. Lead with the pairing
        // code so even a narrow picker that truncates the end is unambiguous.
        const names = machines.map((m) => m.name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' '));
        const seen = new Set<string>();
        const duplicates = new Set<string>();
        for (const name of names) {
          if (seen.has(name)) duplicates.add(name);
          seen.add(name);
        }
        names.forEach((name, i) => {
          if (duplicates.has(name))
            machines[i].name = fingerprint(hosts[i].publicKey).slice(0, 9) + ' · ' + machines[i].name;
        });
        return machines;
      } catch {
        // Never serve a cached list after a failed read: a host may have been revoked.
        return [];
      }
    },
    close() {
      trust?.close();
      trust = undefined;
    },
  };
}

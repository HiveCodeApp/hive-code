import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { HostInfo } from '../../../packages/contracts/src/computers.ts';
import { hostId } from '../../../packages/contracts/src/library.ts';

// Set by the bundles. Absent when Hive runs from source.
declare const __HIVE_API__: string;
declare const __HIVE_HOST_BUILD__: number;

export const api = typeof __HIVE_API__ === 'undefined' ? 'dev' : __HIVE_API__;
export const build = typeof __HIVE_HOST_BUILD__ === 'undefined' ? 0 : __HIVE_HOST_BUILD__;

/** Who this home is to the owner's other computers. It says nothing about the person or the machine. */
export function hostInfo(root: string, service: boolean): HostInfo {
  const file = join(root, 'host-id');
  if (!existsSync(file)) writeFileSync(file, randomUUID(), { mode: 0o600, flag: 'wx' });
  return { host: hostId.parse(readFileSync(file, 'utf8').trim()), name: hostname(), api, build, service };
}

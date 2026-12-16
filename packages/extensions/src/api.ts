import type { Manifest } from './manifest.ts';
import type { Hardware } from './parallel.ts';
import type { ExtensionEntry } from './registry.ts';

/** Owner UI projections. Never passed through to package workers. */
export type GameSlot = Pick<Manifest, 'id' | 'name' | 'version'> & {
  bundled: boolean;
  activity: boolean;
  game: Extract<Manifest, { kind: 'game' }>['game'];
};
export type ExtensionState = { revision: number; games: GameSlot[]; sample?: Hardware };
export type ProofInfo = { sha256: string; fingerprint?: string };
export type PackageReview = { manifest: Manifest } & ProofInfo;
export type Library = { revision: number; entries: (ExtensionEntry & ProofInfo)[] };

// A download identifies the exact revision the user saw. A stale link never
// resolves to a replacement package or a copy of the full library.
export const extensionExport = /^\/api\/extensions\/([a-f0-9]{64})\/(package|report)\.json$/;
export function issueReport({ manifest, sha256, fingerprint }: PackageReview) {
  return {
    format: 'hive-extension-report-v1',
    id: manifest.id,
    version: manifest.version,
    api: manifest.api,
    fingerprint,
    sha256,
  };
}

/** The only activity event seen by games. The hold is mandatory and never
 * contains a question, a reason, an identifier or a way to make a decision. */
export type Flight = {
  pilot: 'mint' | 'coral' | 'gold';
  mode: 'Planning' | 'Summarizing' | 'Reviewing' | 'Working' | 'Free play';
  count: number;
  economical: boolean;
};

export function gameEvent(granted: boolean, flight: Flight, held: boolean) {
  const mode = flight.mode;
  const data: Flight = {
    pilot: granted && (flight.pilot === 'mint' || flight.pilot === 'coral') ? flight.pilot : 'gold',
    mode:
      granted && (mode === 'Planning' || mode === 'Summarizing' || mode === 'Reviewing' || mode === 'Working')
        ? mode
        : 'Free play',
    count: granted && Number.isSafeInteger(flight.count) ? Math.min(Math.max(0, flight.count), 1024) : 0,
    economical: !granted || flight.economical !== false,
  };
  return Object.freeze({
    api: 1,
    type: 'activity',
    held: held !== false,
    flight: Object.freeze(data),
  } as const);
}

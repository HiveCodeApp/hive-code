import { createSocket } from 'node:dgram';
import { isIPv4 } from 'node:net';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';

const perPeerMs = 60_000;
const betweenPeersMs = 5_000;
const sendFailure = 'Could not send the wake packet.';
const interfaceFailure = 'Wake-on-LAN requires exactly one private IPv4 address on this computer.';

type WakeSocket = {
  on(event: 'error', failed: () => void): void;
  bind(port: number, address: string, ready: () => void): void;
  setBroadcast(enabled: boolean): void;
  send(packet: Buffer, port: number, address: string, done: (error: Error | null) => void): void;
  close(): void;
};

type LocalAddress = Pick<NetworkInterfaceInfo, 'family' | 'address' | 'internal'>;
type Interfaces = Record<string, readonly LocalAddress[] | undefined>;
type WakeOptions = {
  now?: () => number;
  createSocket?: () => WakeSocket;
  interfaces?: () => Interfaces;
};

const validId = (id: string) =>
  typeof id === 'string' &&
  /^[A-Za-z0-9_-]{43}$/.test(id) &&
  Buffer.from(id, 'base64url').toString('base64url') === id;

function normalize(mac: unknown) {
  if (
    typeof mac !== 'string' ||
    !/^(?:[0-9a-f]{12}|[0-9a-f]{2}([:-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4})$/i.test(mac)
  )
    return;
  const hex = mac.replace(/[:-]/g, '').toLowerCase();
  // The group bit also rules out the all-ones broadcast address.
  if (hex === '000000000000' || parseInt(hex.slice(0, 2), 16) & 1) return;
  return hex;
}

// Read only the local OS interface list. Never guess between networks or bind a wildcard.
function sourceAddress(interfaces: Interfaces) {
  let source: string | undefined;
  for (const entries of Object.values(interfaces)) {
    for (const { family, internal, address } of entries ?? []) {
      if (family !== 'IPv4' || internal || !isIPv4(address)) continue;
      const [first, second] = address.split('.').map(Number);
      if (
        first !== 10 &&
        !(first === 172 && second >= 16 && second <= 31) &&
        !(first === 192 && second === 168)
      )
        continue;
      if (source) return;
      source = address;
    }
  }
  return source;
}

// A single ephemeral UDP sender. A successful send says nothing about the peer's power state.
function broadcast(socket: WakeSocket, source: string, mac: string, stillAllowed: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    let finished = false;
    const timeout = setTimeout(() => finish(false), 2_000);
    function finish(ok: boolean) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      try {
        socket.close();
      } catch {
        // A failed bind can leave the socket already closed.
      }
      if (ok) resolve();
      else reject(Error(sendFailure));
    }
    try {
      socket.on('error', () => finish(false));
      socket.bind(0, source, () => {
        if (finished) return;
        try {
          if (!stillAllowed()) return finish(false);
          socket.setBroadcast(true);
          const packet = Buffer.concat([Buffer.alloc(6, 0xff), Buffer.from(mac.repeat(16), 'hex')]);
          socket.send(packet, 9, '255.255.255.255', (error) => finish(!error));
        } catch {
          finish(false);
        }
      });
    } catch {
      finish(false);
    }
  });
}

function guarded<T>(operation: () => T, failure = 'Wake-on-LAN settings are unavailable.'): T {
  try {
    return operation();
  } catch {
    throw Error(failure);
  }
}

/** Local owner settings only. No socket is opened until an explicit wake request. */
export function peerWake(db: DatabaseSync, trusted: (id: string) => boolean, options: WakeOptions = {}) {
  const now = options.now ?? Date.now;
  const open = options.createSocket ?? (() => createSocket('udp4'));
  const interfaces = options.interfaces ?? networkInterfaces;
  const sql = guarded(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS peer_wake(
      machine TEXT PRIMARY KEY, mac TEXT, attempted INTEGER
    ) STRICT`);
    return {
      read: db.prepare('SELECT mac FROM peer_wake WHERE machine=?'),
      configured: db.prepare('SELECT machine,mac FROM peer_wake WHERE mac IS NOT NULL'),
      save: db.prepare(`INSERT INTO peer_wake(machine,mac) VALUES(?,?)
        ON CONFLICT(machine) DO UPDATE SET mac=excluded.mac`),
      clear: db.prepare('UPDATE peer_wake SET mac=NULL WHERE machine=?'),
      prune: db.prepare('DELETE FROM peer_wake WHERE mac IS NULL AND (attempted IS NULL OR attempted<=?)'),
      // Reserve before opening the socket, even for failed attempts. Both limits are
      // checked by the same write so another database handle cannot race the sender.
      reserve: db.prepare(`UPDATE peer_wake SET attempted=? WHERE machine=? AND mac=?
        AND (attempted IS NULL OR attempted<=?)
        AND NOT EXISTS (SELECT 1 FROM peer_wake WHERE attempted>?)`),
    };
  });
  const prune = () => sql.prune.run(now() - perPeerMs);
  guarded(prune);
  const allowed = (id: string) => validId(id) && trusted(id) === true;
  const read = (id: string) => (allowed(id) ? normalize(sql.read.get(id)?.mac) : undefined);
  let sending = false;

  return {
    // The pool has already verified trust for its display list. Re-reading
    // all trusted keys once for every machine would make every snapshot quadratic.
    // Actions still call allowed() on the individual device at the time of use.
    configuredInPool(pool: readonly { id: string }[]): string[] {
      try {
        if (!pool.length) return [];
        const configured = new Set(
          sql.configured
            .all()
            .filter((row) => normalize(row.mac))
            .map((row) => row.machine),
        );
        return pool.filter(({ id }) => validId(id) && configured.has(id)).map(({ id }) => id);
      } catch {
        return [];
      }
    },
    configured(id: string): boolean {
      try {
        return !!read(id);
      } catch {
        return false;
      }
    },
    set(id: string, mac: string): void {
      if (!guarded(() => allowed(id))) throw Error('Choose a trusted computer.');
      const hex = normalize(mac);
      if (!hex) throw Error('Enter a valid unicast MAC address.');
      guarded(() => {
        prune();
        sql.save.run(id, hex);
      });
    },
    forget(id: string): void {
      if (!validId(id)) return;
      // Erase the address even after revocation. Keep only an active cooldown so
      // removing and re-adding the setting cannot reset the limit.
      guarded(() => {
        sql.clear.run(id);
        prune();
      });
    },
    async wake(id: string): Promise<void> {
      if (sending) throw Error('A wake request is already in progress.');
      sending = true;
      try {
        const mac = guarded(() => read(id));
        if (!mac) throw Error('Set up Wake-on-LAN for a trusted computer first.');
        const reserved = guarded(() => {
          const at = now();
          if (!Number.isSafeInteger(at) || at < 0 || db.isTransaction) return false;
          return sql.reserve.run(at, id, mac, at - perPeerMs, at - betweenPeersMs).changes === 1;
        });
        if (!reserved) throw Error('Wait a minute before trying to wake this computer again.');
        const source = guarded(() => sourceAddress(interfaces()), interfaceFailure);
        if (!source) throw Error(interfaceFailure);
        await broadcast(guarded<WakeSocket>(open, sendFailure), source, mac, () => read(id) === mac);
      } finally {
        sending = false;
      }
    },
  };
}

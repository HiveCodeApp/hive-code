import { DatabaseSync } from 'node:sqlite';
import { HostTrust, type HostTrustOptions } from './pairing.ts';

/** Coordinator-side trust state. Invitations live only in the issuing process. */
export function openTrustStore(file: string, options: Omit<HostTrustOptions, 'snapshot'>) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA busy_timeout = 3000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS hive_trust (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        revision INTEGER NOT NULL, snapshot TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS hive_review_grants (
        device TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY(device, project)
      ) STRICT`);
    const empty = new HostTrust(options).snapshot();
    db.prepare('INSERT OR IGNORE INTO hive_trust VALUES (1,0,?)').run(JSON.stringify(empty));
    const read = db.prepare('SELECT revision,snapshot FROM hive_trust WHERE singleton=1');
    const write = db.prepare('UPDATE hive_trust SET snapshot=?, revision=revision+1 WHERE singleton=1');
    const allowed = db.prepare('SELECT 1 FROM hive_review_grants WHERE device=? AND project=?');
    const grant = db.prepare('INSERT OR IGNORE INTO hive_review_grants VALUES (?,?)');
    const remove = db.prepare('DELETE FROM hive_review_grants WHERE device=? AND project=?');
    const clear = db.prepare('DELETE FROM hive_review_grants WHERE device=?');
    const projects = db.prepare('SELECT project FROM hive_review_grants WHERE device=? ORDER BY project');
    const validProject = (id: string) =>
      typeof id === 'string' &&
      id.length > 0 &&
      id.length <= 256 &&
      id.trim() === id &&
      !id.includes('\0') &&
      !/\p{Surrogate}/u.test(id);
    let current: HostTrust | undefined;
    let revision = -1;
    function load(): HostTrust {
      const row = read.get();
      if (!row) throw Error('Missing trust state');
      if (!current || revision !== row.revision) {
        // A concurrent owner changed trust. Discard local invitations instead
        // of letting a stale approval overwrite a revocation.
        current = new HostTrust({ ...options, snapshot: JSON.parse(String(row.snapshot)) });
        revision = Number(row.revision);
      }
      return current;
    }
    load();
    function change<T>(apply: (trust: HostTrust) => T): T {
      db.exec('BEGIN IMMEDIATE');
      try {
        const trust = load();
        const before = JSON.stringify(trust.snapshot());
        const result = apply(trust);
        const after = JSON.stringify(trust.snapshot());
        if (after !== before) {
          write.run(after);
          revision++;
        }
        db.exec('COMMIT');
        return result;
      } catch (error) {
        current = undefined;
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    }
    return {
      createInvitation: (...args: Parameters<HostTrust['createInvitation']>) =>
        load().createInvitation(...args),
      cancelInvitation: (id: string) => load().cancelInvitation(id),
      submitPairingRequest: (...args: Parameters<HostTrust['submitPairingRequest']>) =>
        change((t) => t.submitPairingRequest(...args)),
      approve: (...args: Parameters<HostTrust['approve']>) => change((t) => t.approve(...args)),
      reject: (id: string) => change((t) => t.reject(id)),
      revoke: (...args: Parameters<HostTrust['revoke']>) =>
        change((t) => {
          const result = t.revoke(...args);
          if (result.ok) clear.run(args[0]);
          return result;
        }),
      // Approval identifies a machine. Projects require independent opt-in.
      setReviewAccess: (device: string, project: string, allow: boolean) =>
        change((t) => {
          if (!t.isTrusted(device) || !validProject(project) || typeof allow !== 'boolean') return false;
          (allow ? grant : remove).run(device, project);
          return true;
        }),
      mayReview: (device: string, project: string) =>
        validProject(project) && load().isTrusted(device) && !!allowed.get(device, project),
      reviewProjects: (device: string) =>
        load().isTrusted(device) ? projects.all(device).map((row) => String(row.project)) : [],
      acceptReport: (...args: Parameters<HostTrust['acceptReport']>) =>
        change((t) => t.acceptReport(...args)),
      isTrusted: (id: string) => load().isTrusted(id),
      get: (id: string) => load().get(id),
      list: () => load().list(),
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

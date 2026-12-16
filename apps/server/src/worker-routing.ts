import type { DatabaseSync } from 'node:sqlite';
import type { RoutingScope } from '../../../packages/contracts/src/task-placement.ts';

// Only unrestricted grants belong in project_workers. Older builds read just that
// table, so a downgrade cannot turn a restricted grant into unrestricted access.
export function workerRouting(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS project_workers(
      project TEXT NOT NULL, peer TEXT NOT NULL, PRIMARY KEY(project,peer)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS project_worker_scopes(
      project TEXT NOT NULL, peer TEXT NOT NULL,
      scope TEXT NOT NULL CHECK(scope IN ('gpu','required','build-test')),
      PRIMARY KEY(project,peer)
    ) STRICT;
    DELETE FROM project_workers WHERE EXISTS(
      SELECT 1 FROM project_worker_scopes s
      WHERE s.project=project_workers.project AND s.peer=project_workers.peer
    )`);

  // Read both tables in one snapshot. Even an unrecognized restriction masks
  // a duplicate legacy grant that another version might have written.
  const list = db.prepare(`SELECT peer, 'all' AS scope FROM project_workers
      WHERE project=? AND peer NOT IN (SELECT peer FROM project_worker_scopes WHERE project=?)
    UNION ALL
    SELECT peer, scope FROM project_worker_scopes
      WHERE project=? AND scope IN ('gpu','required','build-test')
    ORDER BY peer`);
  const enable = db.prepare('INSERT OR IGNORE INTO project_workers VALUES (?,?)');
  const restrict = db.prepare('INSERT INTO project_worker_scopes VALUES (?,?,?)');
  const restricted = db.prepare('SELECT 1 FROM project_worker_scopes WHERE project=? AND peer=?');
  const disable = db.prepare('DELETE FROM project_workers WHERE project=? AND peer=?');
  const clear = db.prepare('DELETE FROM project_worker_scopes WHERE project=? AND peer=?');
  const forgetAll = db.prepare('DELETE FROM project_workers WHERE peer=?');
  const forgetScopes = db.prepare('DELETE FROM project_worker_scopes WHERE peer=?');

  function change(apply: () => void) {
    db.exec('BEGIN IMMEDIATE');
    try {
      apply();
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    forget(peer: string) {
      change(() => {
        forgetAll.run(peer);
        forgetScopes.run(peer);
      });
    },
    forProject(project: string, isTrusted: (peer: string) => boolean) {
      function routing() {
        const allowed: string[] = [];
        const scopes: Record<string, RoutingScope> = {};
        for (const { peer, scope } of list.all(project, project, project)) {
          if (typeof peer !== 'string' || !isTrusted(peer)) continue;
          allowed.push(peer);
          if (scope !== 'all') scopes[peer] = scope as RoutingScope;
        }
        return { allowed, scopes };
      }
      return {
        routing,
        setAllowed(peer: string, on: boolean) {
          change(() => {
            if (!on) {
              disable.run(project, peer);
              clear.run(project, peer);
            } else {
              if (!isTrusted(peer)) throw Error('Device is no longer trusted.');
              if (restricted.get(project, peer)) disable.run(project, peer);
              else enable.run(project, peer);
            }
          });
        },
        setScope(peer: string, previous: RoutingScope, scope: RoutingScope) {
          change(() => {
            const current = routing();
            if (!current.allowed.includes(peer) || (current.scopes[peer] ?? 'all') !== previous)
              throw Error('Worker routing changed. Review the current setting before saving.');
            disable.run(project, peer);
            clear.run(project, peer);
            if (scope === 'all') enable.run(project, peer);
            else restrict.run(project, peer, scope);
          });
        },
      };
    },
  };
}

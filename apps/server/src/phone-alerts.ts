import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { privatePhoneFile } from './phone-trust.ts';

const filename = 'phone-alerts.sqlite';
const quietMs = 30_000;
const historySize = 512;
type Send = (token: string, signal: AbortSignal) => Promise<'ok' | 'invalid' | 'retry'>;

function validToken(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 512 && /^(?:Expo|Exponent)PushToken\[[\w-]+\]$/.test(value)
  );
}

// The transport never receives a project, phone identity, approval ID or prompt.
export function expoSender(request: typeof fetch): Send {
  return async (token, signal) => {
    const response = await request('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: token,
        title: 'Hive',
        body: 'A decision is waiting on your computer.',
        ttl: 60,
      }),
      signal,
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return 'retry';
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8192) {
        await reader.cancel();
        return 'retry';
      }
      chunks.push(value);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.data;
    const ticket = Array.isArray(data) ? data[0] : data;
    if (ticket?.status === 'ok') return 'ok';
    return ticket?.details?.error === 'DeviceNotRegistered' ? 'invalid' : 'retry';
  };
}

function openStore(root: string | undefined) {
  const db = new DatabaseSync(root === undefined ? ':memory:' : privatePhoneFile(root, filename));
  try {
    // Row existence is the owner's permission. A token is the phone's separate consent.
    db.exec(`PRAGMA busy_timeout=1000;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS alerts(
        audience TEXT NOT NULL, id TEXT NOT NULL, token TEXT, sent INTEGER,
        PRIMARY KEY(audience,id), UNIQUE(audience,token)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS recent(
        audience TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(audience,digest)
      ) STRICT`);
    return {
      db,
      get: db.prepare('SELECT token FROM alerts WHERE audience=? AND id=?'),
      enable: db.prepare('INSERT OR IGNORE INTO alerts(audience,id) VALUES(?,?)'),
      remove: db.prepare('DELETE FROM alerts WHERE audience=? AND id=?'),
      subscribe: db.prepare('UPDATE alerts SET token=? WHERE audience=? AND id=?'),
      invalid: db.prepare('UPDATE alerts SET token=NULL WHERE audience=? AND id=? AND token=?'),
      remember: db.prepare(`INSERT OR IGNORE INTO recent(audience,digest)
        SELECT ?,value FROM json_each(?) WHERE EXISTS(
          SELECT 1 FROM alerts WHERE audience=? AND token IS NOT NULL
        )`),
      trim: db.prepare(`DELETE FROM recent WHERE rowid IN (
        SELECT rowid FROM recent WHERE audience=? ORDER BY rowid DESC LIMIT -1 OFFSET ?
      )`),
      reserve: db.prepare(`UPDATE alerts SET sent=? WHERE audience=? AND token IS NOT NULL
        AND (sent IS NULL OR sent<=?) RETURNING id,token`),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openPhoneAlerts(
  root: string | undefined,
  audience: string,
  trusted: (id: string) => boolean,
  send: Send = expoSender(fetch),
  now = Date.now,
) {
  let store: ReturnType<typeof openStore> | undefined;
  let closed = false;
  let previous: Set<string> | undefined;
  const active = new Map<string, { stop: AbortController; done: Promise<void> }>();

  function storage(create = false) {
    if (closed) throw Error('Phone request refused.');
    if (!store && (create || (root !== undefined && existsSync(join(root, filename)))))
      store = openStore(root);
    return store;
  }

  function revoke(id: string) {
    active.get(id)?.stop.abort();
    storage()?.remove.run(audience, id);
  }

  function deliver(id: string, token: string) {
    if (active.has(id)) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(8_000)]);
    const cancelled = new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    );
    const done = (async () => {
      try {
        const result = await Promise.race([send(token, signal), cancelled]);
        if (!signal.aborted && result === 'invalid') store?.invalid.run(audience, id, token);
      } catch {
        // Delivery is best effort. Retrying ambiguous failures could send duplicate alerts.
      }
    })().finally(() => active.delete(id));
    active.set(id, { stop, done });
  }

  return {
    enable(id: string, enabled: boolean) {
      if (typeof enabled !== 'boolean' || !trusted(id)) throw Error('Phone request refused.');
      if (enabled) storage(true)!.enable.run(audience, id);
      else revoke(id);
    },
    settings(id: string) {
      const row = storage()?.get.get(audience, id);
      if (!row || !trusted(id)) return { enabled: false, subscribed: false };
      return { enabled: true, subscribed: validToken(row.token) };
    },
    subscribe(id: string, token: string | null) {
      if (!trusted(id) || (token !== null && !validToken(token))) throw Error('Phone request refused.');
      const db = storage();
      const row = db?.get.get(audience, id);
      if (row?.token === token || (!row && token === null)) return;
      if (db?.subscribe.run(token, audience, id).changes !== 1) throw Error('Phone request refused.');
      active.get(id)?.stop.abort();
    },
    revoke,
    update(approvalIds: string[]) {
      if (closed) return;
      const before = previous;
      previous = approvalIds.length <= historySize ? new Set(approvalIds) : undefined;
      // Always baseline the first snapshot and track changes even while opted out.
      if (!before || !previous) return;
      const added = [...previous].filter((id) => !before.has(id));
      if (!added.length) return;
      try {
        const db = storage();
        if (!db) return;
        const at = now();
        if (!Number.isSafeInteger(at) || at < 0) return;
        // Claim the whole burst before dispatch. Keep only recent digests and
        // never replay old or rate-limited requests from a timer or after restart.
        const hashes = added.map((id) => createHash('sha256').update(id).digest('base64url'));
        if (!db.remember.run(audience, JSON.stringify(hashes), audience).changes) return;
        db.trim.run(audience, historySize);
        for (const { id, token } of db.reserve.all(at, audience, at - quietMs)) {
          if (typeof id !== 'string') continue;
          if (!trusted(id)) revoke(id);
          else if (validToken(token)) deliver(id, token);
          else db.invalid.run(audience, id, token);
        }
      } catch {
        // An unavailable alert store must never interrupt an engine broadcast.
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const { stop } of active.values()) stop.abort();
      await Promise.all([...active.values()].map(({ done }) => done));
      store?.db.close();
    },
  };
}

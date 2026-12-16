import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from 'node:crypto';
import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type PhoneRole = 'watch' | 'control';
export type PhoneDevice = {
  id: string;
  name: string;
  fingerprint: string;
  role: PhoneRole;
  createdAt: number;
};

const maxPhones = 12;
const invitationMs = 5 * 60_000;
const challengeMs = 30_000;
const maxChallenges = 8;
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest();

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error('Phone request refused.');
}

export function privatePhoneFile(
  root: string,
  name:
    | 'phone-trust.sqlite'
    | 'phone-alerts.sqlite'
    | 'shared-memory.sqlite'
    | 'extensions.sqlite'
    | 'library.sqlite' = 'phone-trust.sqlite',
) {
  const dir = lstatSync(root);
  const posix = process.platform !== 'win32';
  requireValid(dir.isDirectory() && (!posix || (dir.uid === process.getuid!() && !(dir.mode & 0o077))));
  const file = join(root, name);
  try {
    writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const stat = lstatSync(file);
  requireValid(
    stat.isFile() && stat.nlink === 1 && (!posix || (stat.uid === process.getuid!() && !(stat.mode & 0o077))),
  );
  return file;
}

function decode(value: unknown, size: number) {
  requireValid(typeof value === 'string' && value.length === Math.ceil((size * 4) / 3));
  const bytes = Buffer.from(value, 'base64url');
  requireValid(bytes.length === size && bytes.toString('base64url') === value);
  return bytes;
}

function phoneKey(value: unknown) {
  const raw = decode(value, 65);
  requireValid(raw[0] === 4);
  const hash = digest(raw);
  try {
    // OpenSSL validates that the two coordinates form a point on P-256.
    const key = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: raw.subarray(1, 33).toString('base64url'),
        y: raw.subarray(33).toString('base64url'),
      },
    });
    return { key, id: hash.toString('base64url'), fingerprint: hash.toString('hex').slice(0, 12) };
  } catch {
    throw Error('Phone request refused.');
  }
}

function phoneName(value: unknown) {
  requireValid(
    typeof value === 'string' &&
      value.length <= 64 &&
      value.trim() &&
      !/[\p{Cc}\p{Cf}\p{Surrogate}\u2028\u2029]|\bsk-|gh[pousr]_|github_pat_|bearer |password|token[ :=]|api[_-]?key[ :=]|private key|[a-f0-9]{32}|[a-z0-9_-]{40,}/iu.test(
        value,
      ),
  );
  return value.trim();
}

function record(row: Record<string, unknown>) {
  const { id, fingerprint, key } = phoneKey(row.publicKey);
  const { role, createdAt } = row;
  requireValid(
    id === row.id &&
      (role === 'watch' || role === 'control') &&
      typeof createdAt === 'number' &&
      Number.isSafeInteger(createdAt) &&
      createdAt >= 0,
  );
  const device: PhoneDevice = { id, name: phoneName(row.name), fingerprint, role, createdAt };
  return { device, key };
}

// Only the approved public keys and revocation records survive a restart.
// A separate database keeps phone access out of project backups and exports.
// Without a folder, the phones can use every project on this computer.
export function openPhoneTrust(root: string | undefined, cwd: string | undefined, now = Date.now) {
  const project = cwd === undefined ? 'computer' : digest(realpathSync.native(cwd)).toString('hex');
  const db = new DatabaseSync(root === undefined ? ':memory:' : privatePhoneFile(root));
  try {
    db.exec(`PRAGMA busy_timeout=2000;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS phone_projects(
        project TEXT PRIMARY KEY, audience TEXT NOT NULL UNIQUE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS phones(
        audience TEXT NOT NULL REFERENCES phone_projects(audience), id TEXT NOT NULL,
        name TEXT NOT NULL, publicKey TEXT NOT NULL, createdAt INTEGER NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('watch','control','revoked')),
        PRIMARY KEY(audience,id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS phone_address(one INTEGER PRIMARY KEY CHECK(one=1), origin TEXT NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS active_phones ON phones(audience) WHERE role!='revoked'`);
    db.prepare('INSERT OR IGNORE INTO phone_projects VALUES (?,?)').run(project, randomUUID());
    const stored = db.prepare('SELECT audience FROM phone_projects WHERE project=?').get(project)?.audience;
    requireValid(
      typeof stored === 'string' &&
        /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(stored),
    );
    const audience = stored;
    const all = db.prepare("SELECT * FROM phones WHERE audience=? AND role!='revoked' ORDER BY createdAt,id");
    const active = db.prepare("SELECT * FROM phones WHERE audience=? AND id=? AND role!='revoked'");
    const known = db.prepare('SELECT 1 FROM phones WHERE audience=? AND id=?');
    const count = db.prepare("SELECT count(*) AS n FROM phones WHERE audience=? AND role!='revoked'");
    // Check the cap and insert in one write. A second open handle cannot
    // overwrite a revocation or turn a pending grant into a thirteenth phone.
    const save = db.prepare(`INSERT OR IGNORE INTO phones(audience,id,name,publicKey,createdAt,role)
      SELECT ?,?,?,?,?,? WHERE (SELECT count(*) FROM phones WHERE audience=? AND role!='revoked') < ?`);
    const revoke = db.prepare(`UPDATE phones SET role='revoked',name='',publicKey=''
      WHERE audience=? AND id=? AND role!='revoked'`);

    type Offer = { started: number; role: PhoneRole } & (
      { hash: Buffer } | { device: PhoneDevice; publicKey: string }
    );
    let offer: Offer | undefined;
    const challenges = new Map<string, { id: string; at: number }>();
    let closed = false;
    function time() {
      const at = now();
      requireValid(!closed && Number.isSafeInteger(at) && at >= 0 && Number.isSafeInteger(at + invitationMs));
      if (offer && (at < offer.started || at >= offer.started + invitationMs)) offer = undefined;
      for (const [nonce, issued] of challenges) {
        if (at < issued.at || at >= issued.at + challengeMs) challenges.delete(nonce);
      }
      return at;
    }
    function lookup(id: string) {
      if (closed || typeof id !== 'string' || !/^[\w-]{43}$/.test(id)) return;
      const row = active.get(audience, id);
      return row ? record(row) : undefined;
    }
    return {
      audience,
      address(): string | null {
        const row = db.prepare('SELECT origin FROM phone_address').get();
        return row ? String(row.origin) : null;
      },
      setAddress(origin: string | null) {
        if (origin === null) db.exec('DELETE FROM phone_address');
        else db.prepare('INSERT OR REPLACE INTO phone_address VALUES(1,?)').run(origin);
      },
      invite(role: PhoneRole) {
        const started = time();
        requireValid(role === 'watch' || role === 'control');
        if (Number(count.get(audience)!.n) >= maxPhones)
          throw Error('Remove a phone before pairing another.');
        const code = randomBytes(16).toString('hex');
        offer = { started, role, hash: digest(code) };
        return { code, expiresAt: started + invitationMs };
      },
      cancel() {
        offer = undefined;
      },
      join(code: string, name: string, publicKey: string): PhoneDevice {
        const createdAt = time();
        requireValid(
          offer &&
            'hash' in offer &&
            typeof code === 'string' &&
            /^[0-9a-f]{32}$/.test(code) &&
            timingSafeEqual(offer.hash, digest(code)),
        );
        const { id, fingerprint } = phoneKey(publicKey);
        requireValid(!known.get(audience, id));
        const { started, role } = offer;
        const device = { id, fingerprint, name: phoneName(name), role, createdAt };
        offer = { started, role, device, publicKey };
        return { ...device };
      },
      pending(): PhoneDevice | null {
        time();
        return offer && 'device' in offer ? { ...offer.device } : null;
      },
      approve(id: string) {
        time();
        requireValid(offer && 'device' in offer && offer.device.id === id);
        const { name, createdAt, role } = offer.device;
        const result = save.run(audience, id, name, offer.publicKey, createdAt, role, audience, maxPhones);
        offer = undefined;
        requireValid(result.changes === 1);
      },
      reject(id: string) {
        time();
        requireValid(offer && 'device' in offer && offer.device.id === id);
        offer = undefined;
      },
      revoke(id: string) {
        requireValid(!closed && typeof id === 'string' && /^[\w-]{43}$/.test(id));
        requireValid(revoke.run(audience, id).changes === 1);
        for (const [nonce, issued] of challenges) if (issued.id === id) challenges.delete(nonce);
      },
      list(): PhoneDevice[] {
        return all.all(audience).map((row) => record(row).device);
      },
      trusted(id: string) {
        return lookup(id)?.device;
      },
      challenge(id: string) {
        const at = time();
        requireValid(lookup(id));
        let outstanding = 0;
        for (const issued of challenges.values()) if (issued.id === id) outstanding++;
        requireValid(outstanding < maxChallenges && challenges.size < maxPhones * maxChallenges);
        const nonce = randomBytes(24).toString('base64url');
        challenges.set(nonce, { id, at });
        return { nonce, audience };
      },
      authenticate(id: string, nonce: string, body: string, signature: string): PhoneDevice {
        time();
        requireValid(typeof nonce === 'string' && nonce.length === 32);
        const issued = challenges.get(nonce);
        challenges.delete(nonce);
        requireValid(
          issued &&
            issued.id === id &&
            typeof body === 'string' &&
            body.length > 0 &&
            body.length <= 160_000 &&
            Buffer.byteLength(body) <= 160_000 &&
            !/\p{Surrogate}/u.test(body),
        );
        // Read at use time, even if this handle did not observe revocation.
        const phone = lookup(id);
        requireValid(phone);
        const signed = JSON.stringify(['hive/phone/v1', audience, id, nonce, body]);
        requireValid(
          verify(
            'sha256',
            Buffer.from(signed),
            { key: phone.key, dsaEncoding: 'ieee-p1363' },
            decode(signature, 64),
          ),
        );
        return phone.device;
      },
      close() {
        if (closed) return;
        closed = true;
        offer = undefined;
        challenges.clear();
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

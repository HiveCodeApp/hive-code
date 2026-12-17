export type Link = {
  id: string;
  audience: string;
  name: string;
  machine: string;
  project: string;
  all?: boolean;
  fingerprint: string;
  role: 'control' | 'watch';
};

type Profile = { link: Link; privateKey: CryptoKey };
const messages: Record<number, string> = {
  0: 'Could not reach Hive. Check your connection.',
  400: 'Check the device name, pairing code or request.',
  401: 'The request expired. Refresh the project and try again.',
  403: 'This phone is no longer paired or does not have permission.',
  404: 'This project or thread is unavailable.',
  409: 'The task changed. Refresh before trying again.',
  410: 'The pairing request expired. Get a new code from Hive.',
  413: 'The message is too long.',
  423: 'Open the paired project on the computer first.',
  425: 'Waiting for approval on the computer.',
  429: 'Too many requests. Wait a moment before trying again.',
  503: 'Hive is busy. Please try again shortly.',
};

export class PhoneError extends Error {
  readonly status: number;
  constructor(status: number, message = messages[status] ?? 'Hive could not complete the request.') {
    super(message);
    this.name = 'PhoneError';
    this.status = status;
  }
}

const storageError = () => new PhoneError(0, 'Allow local storage in this browser to pair this phone.');
const invalidResponse = () => new PhoneError(502, 'Could not verify the response from this computer.');
const keys = 'profiles';

// IndexedDB can clone the nonextractable CryptoKey directly. Keep transactions short
// and close each handle so a discarded tab cannot block another tab's database upgrade.
function store<T>(mode: IDBTransactionMode, run: (profiles: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    let db: IDBDatabase | undefined;
    let tx: IDBTransaction | undefined;
    let stopped = false;
    const fail = () => {
      stopped = true;
      clearTimeout(timer);
      db?.close();
      reject(storageError());
    };
    const timer = window.setTimeout(() => {
      fail();
      try {
        tx?.abort();
      } catch {
        // A completed transaction cannot be aborted.
      }
    }, 8000);
    try {
      const request = indexedDB.open('hive-phone', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(keys, { keyPath: ['link.audience', 'link.id'] });
      };
      request.onblocked = request.onerror = fail;
      request.onsuccess = () => {
        db = request.result;
        if (stopped) return db.close();
        try {
          tx = db.transaction(keys, mode);
          tx.onabort = fail;
          const result = run(tx.objectStore(keys));
          tx.oncomplete = () => {
            clearTimeout(timer);
            db?.close();
            resolve(result.result);
          };
        } catch {
          fail();
        }
      };
    } catch {
      fail();
    }
  });
}

function text(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= max &&
    !/[\p{Cc}\p{Cf}\p{Surrogate}\u2028\u2029]/u.test(value)
  );
}

// Explicitly project the receipt. Never put an invitation, a challenge or an
// extra server field into browser storage.
function parseLink(input: unknown): Link {
  if (!input || typeof input !== 'object') throw invalidResponse();
  const { id, audience, name, machine, project, fingerprint, role, all } = input as Partial<Link>;
  if (
    typeof id !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(id) ||
    typeof audience !== 'string' ||
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(audience) ||
    !text(name, 64) ||
    !text(machine, 255) ||
    !text(project, 4096) ||
    (all !== undefined && typeof all !== 'boolean') ||
    typeof fingerprint !== 'string' ||
    !/^[a-f\d]{12}$/.test(fingerprint) ||
    (role !== 'control' && role !== 'watch')
  )
    throw invalidResponse();
  return { id, audience, name, machine, project, fingerprint, role, ...(all !== undefined && { all }) };
}

function base64url(data: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

async function post<T>(
  path: 'join' | 'challenge' | 'request',
  data: object,
  signal?: AbortSignal,
  timeout = 12_000,
): Promise<T> {
  if (signal?.aborted) throw new PhoneError(0);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = window.setTimeout(abort, timeout);
  try {
    const response = await fetch('/api/phone/' + path, {
      method: 'POST',
      body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      mode: 'same-origin',
      redirect: 'error',
      // A no-referrer same-origin POST can send "Origin: null". Send only
      // the origin so the host can require an exact match, without a path.
      referrerPolicy: 'origin',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new PhoneError(response.status);
    return await response.json();
  } catch (error) {
    if (error instanceof PhoneError) throw error;
    if (error instanceof SyntaxError) throw invalidResponse();
    throw new PhoneError(0);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function links(): Promise<Link[]> {
  const records: Profile[] = await store('readonly', (profiles) => profiles.getAll());
  return records.map(({ link }) => parseLink(link));
}

export async function forget(link: Link): Promise<void> {
  await store('readwrite', (profiles) => profiles.delete([link.audience, link.id]));
  try {
    const key = 'hive.phone.' + link.audience + '.' + link.id;
    localStorage.removeItem(key + '.thread');
    localStorage.removeItem(key + '.receipt');
    localStorage.removeItem(key + '.project');
  } catch {
    /* The key is already removed. */
  }
}

export async function pair(code: string, name: string): Promise<Link> {
  code = code.replace(/[\s-]/g, '').toLowerCase();
  name = name.trim();
  if (!/^[a-f\d]{32}$/.test(code) || !text(name, 64)) throw new PhoneError(400);
  if (!globalThis.crypto?.subtle)
    throw new PhoneError(0, 'Open Hive over localhost or HTTPS to pair this phone.');
  // Check storage before consuming a one-use invite.
  await store('readonly', (profiles) => profiles.count());
  let keyPair: CryptoKeyPair;
  let raw: ArrayBuffer;
  let hash: ArrayBuffer;
  try {
    keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    raw = await crypto.subtle.exportKey('raw', keyPair.publicKey);
    hash = await crypto.subtle.digest('SHA-256', raw);
  } catch {
    throw new PhoneError(0, 'This browser cannot create a secure phone key.');
  }
  const link = parseLink(
    await post('join', { code, name, publicKey: base64url(raw) }).catch((error: unknown) => {
      if (error instanceof PhoneError && error.status >= 400 && error.status < 500) throw error;
      throw new PhoneError(
        0,
        'Pairing didn’t finish. Reject any pending request on the computer, then get a fresh code.',
      );
    }),
  );
  const fingerprint = Array.from(new Uint8Array(hash, 0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
  if (link.id !== base64url(hash) || link.fingerprint !== fingerprint || link.name !== name)
    throw invalidResponse();
  await store('readwrite', (profiles) => profiles.add({ link, privateKey: keyPair.privateKey }));
  return link;
}

// One challenge per call. The caller owns command receipts and any decision to
// retry after a lost response. Never replay a command on connection recovery.
export async function invoke<T>(
  link: Link,
  action: unknown,
  signal?: AbortSignal,
  beforePost?: () => void,
): Promise<T> {
  const { id, audience } = parseLink(link);
  let body: string;
  try {
    body = JSON.stringify(action);
  } catch {
    throw new PhoneError(400);
  }
  if (!body) throw new PhoneError(400);
  const encoder = new TextEncoder();
  if (encoder.encode(body).length > 160000) throw new PhoneError(413);
  const challenge = await post<{ nonce: string; audience: string }>('challenge', { id, audience }, signal);
  if (
    challenge?.audience !== audience ||
    typeof challenge.nonce !== 'string' ||
    !/^[a-zA-Z0-9_-]{32}$/.test(challenge.nonce)
  )
    throw invalidResponse();
  const { nonce } = challenge;
  const record: Profile | undefined = await store('readonly', (profiles) => profiles.get([audience, id]));
  if (!record) throw new PhoneError(403);
  let signature: string;
  try {
    const bytes = encoder.encode(JSON.stringify(['hive/phone/v1', audience, id, nonce, body]));
    signature = base64url(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, record.privateKey, bytes),
    );
  } catch {
    throw storageError();
  }
  signal?.throwIfAborted();
  beforePost?.();
  // Only the last audio chunk waits for transcription on the computer.
  const transcribing =
    action &&
    typeof action === 'object' &&
    'kind' in action &&
    action.kind === 'voice' &&
    'final' in action &&
    action.final === true;
  return post<T>(
    'request',
    { id, audience, nonce, body, signature },
    signal,
    transcribing ? 55_000 : undefined,
  );
}

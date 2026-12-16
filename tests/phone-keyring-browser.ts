import assert from 'node:assert/strict';
import { createHash, createPublicKey, randomBytes, randomUUID, verify, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { chromium } from 'playwright';

declare global {
  interface Window {
    testPhone: typeof import('../apps/web/src/phone/keyring.ts');
  }
}

// All requests, including the page and module, are fulfilled inside Playwright.
// Use Chromium's real Web Crypto and IndexedDB with an independent Node verifier.
const source = stripTypeScriptTypes(readFileSync('apps/web/src/phone/keyring.ts', 'utf8'));
const origin = 'http://127.0.0.1:4317';
const browser = await chromium.launch({ args: ['--disable-gpu'] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await page.context().addCookies([{ name: 'hive', value: 'fixture-owner', url: origin }]);
  const keys = new Map<string, KeyObject>();
  const audience = randomUUID();
  const code = randomBytes(16).toString('hex');
  const prompt = 'Check ✓ "another line"\n🚀';
  let nonce = '';
  let malformed = '';
  let refusal = 0;
  let challenges = 0;
  let requests = 0;
  await page.route('**/*', async (route) => {
    const r = route.request();
    const url = new URL(r.url());
    assert.equal(url.origin, origin);
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        headers: { 'Referrer-Policy': 'no-referrer' },
        body: '<script type="module">import * as phone from "/keyring.js"; window.testPhone = phone;</script>',
      });
    if (url.pathname === '/keyring.js')
      return route.fulfill({ contentType: 'text/javascript', body: source });
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    const headers = await r.allHeaders();
    assert.equal(headers.cookie, undefined);
    assert.equal(headers.origin, origin);
    assert.equal(r.method(), 'POST');
    const data = r.postDataJSON();
    if (url.pathname === '/api/phone/join') {
      assert.deepEqual(Object.keys(data).sort(), ['code', 'name', 'publicKey']);
      assert.equal(data.code, code);
      const raw = Buffer.from(data.publicKey, 'base64url');
      assert.equal(raw.length, 65);
      assert.equal(raw[0], 4);
      const x = raw.subarray(1, 33).toString('base64url');
      const y = raw.subarray(33).toString('base64url');
      const digest = createHash('sha256').update(raw).digest();
      const id = digest.toString('base64url');
      const fingerprint = digest.toString('hex').slice(0, 12);
      keys.set(id, createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' }));
      return route.fulfill({
        json: {
          id: malformed === 'id' ? 'A'.repeat(43) : id,
          name: data.name,
          audience,
          machine: 'Desktop',
          project: 'Example',
          ...(malformed === 'scope' ? { all: 'false' } : data.name === 'Tablet' ? { all: true } : {}),
          role: 'control',
          fingerprint: malformed === 'fingerprint' ? '000000000000' : fingerprint,
          ignored: code,
        },
      });
    }
    assert.equal(data.audience, audience);
    const key = keys.get(data.id);
    assert.ok(key);
    if (url.pathname === '/api/phone/challenge') {
      challenges++;
      assert.deepEqual(Object.keys(data).sort(), ['audience', 'id']);
      if (refusal) return route.fulfill({ status: refusal, json: 'private error detail' });
      nonce = randomBytes(24).toString('base64url');
      return route.fulfill({ json: { nonce, audience: malformed === 'audience' ? randomUUID() : audience } });
    }
    assert.equal(url.pathname, '/api/phone/request');
    requests++;
    assert.equal(data.nonce, nonce);
    assert.equal(data.body, JSON.stringify({ prompt }));
    const payload = JSON.stringify(['hive/phone/v1', audience, data.id, nonce, data.body]);
    assert.ok(
      verify(
        'sha256',
        Buffer.from(payload),
        { key, dsaEncoding: 'ieee-p1363' },
        Buffer.from(data.signature, 'base64url'),
      ),
    );
    return route.fulfill({ json: { accepted: true } });
  });

  await page.goto(origin);
  const pair = (name: string) =>
    page.evaluate(
      async ({ code, name }) => {
        try {
          return await window.testPhone.pair(code, name);
        } catch (error) {
          if (error instanceof window.testPhone.PhoneError) return error.status;
          throw error;
        }
      },
      { name, code: code.toUpperCase().match(/.{4}/g)!.join(' - ') },
    );
  const links = () => page.evaluate(() => window.testPhone.links());
  for (const field of ['id', 'fingerprint', 'scope']) {
    malformed = field;
    assert.equal(await pair('Phone'), 502);
    assert.deepEqual(await links(), []);
  }
  malformed = '';
  const first = await pair('  Phone  ');
  const second = await pair('Tablet');
  assert.ok(typeof first !== 'number' && typeof second !== 'number');
  assert.equal(first.name, 'Phone');
  assert.ok(!('all' in first), 'A saved link from an older computer needs no scope field');
  assert.equal(second.all, true);
  assert.notEqual(first.id, second.id);
  await page.reload();
  assert.deepEqual(
    (await links()).sort((a, b) => a.name.localeCompare(b.name)),
    [first, second],
  );
  const invoke = (cancel = false) =>
    page.evaluate(
      async ({ link, prompt, cancel }) => {
        try {
          return await window.testPhone.invoke(link, { prompt }, cancel ? AbortSignal.abort() : undefined);
        } catch (error) {
          if (error instanceof window.testPhone.PhoneError)
            return { status: error.status, leaked: error.message.includes('private error detail') };
          throw error;
        }
      },
      { link: first, prompt, cancel },
    );
  assert.deepEqual(await invoke(true), { status: 0, leaked: false });
  assert.equal(challenges, 0);
  for (const status of [425, 403, 423, 409]) {
    refusal = status;
    assert.deepEqual(await invoke(), { status, leaked: false });
  }
  refusal = 0;
  malformed = 'audience';
  assert.deepEqual(await invoke(), { status: 502, leaked: false });
  assert.equal(requests, 0);
  malformed = '';
  assert.deepEqual(await invoke(), { accepted: true });
  assert.equal(challenges, 6);
  assert.equal(requests, 1);
  const records = await page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('hive-phone');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('profiles').objectStore('profiles').getAll();
          read.onerror = () => reject(read.error);
          read.onsuccess = () =>
            resolve(
              read.result.map((entry) => ({
                keys: Object.keys(entry).sort(),
                fields: Object.keys(entry.link)
                  .filter((key) => key !== 'all')
                  .sort(),
                kind: entry.privateKey.type,
                extractable: entry.privateKey.extractable,
                usage: entry.privateKey.usages,
              })),
            );
          db.close();
        };
      }),
  );
  assert.equal(records.length, 2);
  for (const item of records)
    assert.deepEqual(item, {
      keys: ['link', 'privateKey'],
      fields: ['audience', 'fingerprint', 'id', 'machine', 'name', 'project', 'role'],
      kind: 'private',
      extractable: false,
      usage: ['sign'],
    });
  await page.evaluate((link) => window.testPhone.forget(link), first);
  await page.reload();
  assert.deepEqual(await links(), [second]);
  assert.deepEqual(await invoke(), { status: 403, leaked: false });
  assert.equal(requests, 1);
  console.log(
    'Phone keyring passed isolated signing, persistence, response checks, cancellation and forgetting.',
  );
} finally {
  await browser.close();
}

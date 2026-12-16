import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { z } from 'zod';
import { loginEnvironment, type ConsoleCommand } from '../../contracts/src/console-command.ts';
import { launch } from './executable.ts';
import { profileEnv, profileFolders, startProcess } from './process.ts';
import type { ProviderName } from './types.ts';

export type Billing = 'subscription' | 'api';
export class AccountNameError extends Error {}
type Identity = { email: string; plan?: string; billing?: 'api' };
type RecordRow = {
  id: string;
  provider: ProviderName;
  label: string;
  pin: string | null;
  billing: Billing;
};
export type Account = {
  id: string;
  provider: ProviderName;
  label: string;
  system: false;
  connected: boolean;
  verified: boolean;
  email?: string;
  plan?: string;
  mismatch?: boolean;
  billing?: 'api';
  unconfirmed?: true;
};
// 'unconfirmed' is a working sign-in that does not say whose it is.
type Inspect = (
  provider: ProviderName,
  path: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) => Promise<Identity | 'unconfirmed' | undefined>;
const run = promisify(execFile);
const homeKey = (provider: ProviderName): 'CODEX_HOME' | 'CLAUDE_CONFIG_DIR' =>
  provider === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
const pin = (email: string) => createHash('sha256').update(email.toLowerCase()).digest('hex');

// Claude Code can keep a Console sign-in as an Anthropic profile instead of an
// API key. Its status then has no email to match against this account.
export function unconfirmedConsole(raw: unknown, directory: string) {
  const status = z
    .object({
      loggedIn: z.literal(true),
      authMethod: z.literal('oauth_token'),
      configDirectory: z.string().min(1),
      email: z.undefined().optional(),
    })
    .safeParse(raw);
  return status.success && relative(directory, status.data.configDirectory) === '';
}

export function identity(provider: ProviderName, raw: unknown, directory: string): Identity | undefined {
  const result = z
    .object({
      email: z.string().trim().max(254).email(),
      type: z.string().optional(),
      authMethod: z.string().optional(),
      apiKeySource: z.string().optional(),
      loggedIn: z.boolean().optional(),
      configDirectory: z.string().optional(),
      planType: z.unknown().optional(),
      subscriptionType: z.unknown().optional(),
    })
    .safeParse(raw);
  if (!result.success) return;
  const data = result.data;
  // Only a key that the CLI's own Console sign-in created. Never one from the
  // environment, a helper script or another provider.
  const api =
    provider === 'claude' && data.authMethod === 'api_key' && data.apiKeySource === '/login managed key';
  if (
    provider === 'codex'
      ? data.type !== 'chatgpt'
      : data.loggedIn !== true ||
        (data.authMethod !== 'claude.ai' && !api) ||
        !data.configDirectory ||
        relative(directory, data.configDirectory) !== ''
  )
    return;
  if (api) return { email: data.email, billing: 'api' };
  const plan = provider === 'codex' ? data.planType : data.subscriptionType;
  return {
    email: data.email,
    ...(typeof plan === 'string' && /^[a-z0-9 _+-]{1,48}$/i.test(plan) ? { plan } : {}),
  };
}

async function readCodex(path: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  // Do not start a thread or request tokens. Only the account type, e-mail
  // and plan from the official app-server response leave this function.
  let finish: (value?: Identity) => void;
  const answer = new Promise<Identity | undefined>((resolve) => {
    finish = resolve;
  });
  const stop = () => finish();
  const proc = startProcess('codex', ['app-server'], {
    cwd: path,
    env,
    onLine(line) {
      const message = JSON.parse(line);
      if (message.id === 1 && message.result) {
        proc.send({ method: 'initialized' });
        proc.send({ id: 2, method: 'account/read', params: { refreshToken: false } });
      } else if (message.id === 2) {
        finish(identity('codex', message.result?.account, path));
      }
    },
  });
  const timer = setTimeout(stop, 12000);
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (
      signal.aborted ||
      !proc.send({
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'hive', version: '0.1.0', title: 'Hive' } },
      })
    )
      return;
    return await Promise.race([answer, proc.exited.then(() => undefined)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    await proc.destroy();
  }
}

const inspect: Inspect = async (provider, path, env, signal) => {
  if (provider === 'codex') return readCodex(path, env, signal);
  const spec = launch('claude', ['auth', 'status'], env);
  const { stdout } = await run(spec.command, spec.args, {
    env: spec.env,
    cwd: path,
    timeout: 12000,
    maxBuffer: 65536,
    windowsHide: true,
    signal,
  });
  const status: unknown = JSON.parse(stdout);
  return identity(provider, status, path) ?? (unconfirmedConsole(status, path) ? 'unconfirmed' : undefined);
};

// Keep only the account label and confirmed identity fingerprint in Hive.
// The CLI writes its own sign-in data inside a separate private directory.
export class Accounts {
  private db: DatabaseSync;
  private folder: string;
  private profiles = new Map<string, RecordRow>();
  private checked = new Map<string, Identity>();
  private unconfirmed = new Set<string>();
  private probes = new Map<string, Promise<void>>();
  private abort = new AbortController();
  constructor(
    root: string,
    private installed: ProviderName[],
    private probe: Inspect = inspect,
  ) {
    this.folder = join(realpathSync(root), 'profiles');
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    if (relative(this.folder, realpathSync(this.folder))) throw Error('Invalid account directory');
    this.db = new DatabaseSync(join(root, 'profiles.sqlite'));
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY,provider TEXT NOT NULL,label TEXT NOT NULL,pin TEXT)',
    );
    // Accounts from before Console sign-in are all subscriptions.
    if (
      !this.db
        .prepare('PRAGMA table_info(profiles)')
        .all()
        .some((c) => c.name === 'billing')
    )
      this.db.exec("ALTER TABLE profiles ADD COLUMN billing TEXT NOT NULL DEFAULT 'subscription'");
    for (const row of this.db.prepare('SELECT * FROM profiles').all()) {
      const parsed = z
        .object({
          id: z.uuid(),
          provider: z.enum(['codex', 'claude']),
          label: z.string(),
          pin: z.string().nullable(),
          billing: z.enum(['subscription', 'api']),
        })
        .parse(row);
      this.profiles.set(parsed.id, parsed);
    }
  }
  private get(id: string) {
    const row = this.profiles.get(id);
    if (!row || this.abort.signal.aborted) throw Error('Unknown account');
    return row;
  }
  private path(id: string) {
    const path = join(this.folder, this.get(id).id);
    if (relative(path, realpathSync(path))) throw Error('Invalid account directory');
    return path;
  }
  list(): Account[] {
    return [...this.profiles.values()].map((row) => {
      const { id, provider, label, pin: bound } = row;
      const info = this.checked.get(id);
      const mismatch = !!info && !this.matches(row, info);
      const verified = !!info && !mismatch;
      return {
        id,
        provider,
        label,
        system: false,
        connected: verified && !!bound,
        verified,
        ...(info && { email: info.email, ...(info.plan && { plan: info.plan }) }),
        // The billing chosen for this account, never what another sign-in reports.
        ...(row.billing === 'api' ? { billing: 'api' as const } : {}),
        ...(mismatch ? { mismatch: true } : {}),
        ...(this.unconfirmed.has(id) ? { unconfirmed: true as const } : {}),
      };
    });
  }
  // The same email can have a subscription and a Console organization. Billing is
  // part of the account, so a later sign-in can never move its turns to paid usage.
  private matches(row: RecordRow, info: Identity) {
    return (info.billing ?? 'subscription') === row.billing && (!row.pin || pin(info.email) === row.pin);
  }
  private checkedLabel(provider: ProviderName, input: string, except?: string) {
    const label = input.trim();
    if (!label || label.length > 64 || /[\p{C}]/u.test(label))
      throw new AccountNameError('Choose a short account name without control characters.');
    for (const row of this.profiles.values()) {
      if (row.id !== except && row.provider === provider && row.label.toLowerCase() === label.toLowerCase())
        throw new AccountNameError('That name is already in use for this provider. Choose another name.');
    }
    return label;
  }
  rename(id: string, input: string) {
    const row = this.get(id);
    const label = this.checkedLabel(row.provider, input, id);
    this.db.prepare('UPDATE profiles SET label=? WHERE id=?').run(label, id);
    row.label = label;
  }
  async connect(
    provider: ProviderName,
    label: string,
    system = false,
    billing: Billing = 'subscription',
  ): Promise<void> {
    if (billing === 'api' && provider !== 'claude') throw Error('Choose a subscription for this provider.');
    if (system || !this.installed.includes(provider))
      throw Error('Install this provider and create a separate profile.');
    label = this.checkedLabel(provider, label);
    const id = randomUUID();
    mkdirSync(join(this.folder, id), { mode: 0o700 });
    this.db
      .prepare('INSERT INTO profiles(id,provider,label,pin,billing) VALUES(?,?,?,NULL,?)')
      .run(id, provider, label, billing);
    this.profiles.set(id, { id, provider, label, pin: null, billing });
    // A new, empty directory cannot be verified until the explicit login.
  }
  async refresh(id: string): Promise<void> {
    const record = this.get(id);
    if (this.probes.has(id)) return this.probes.get(id);
    const task = (async () => {
      try {
        if (!this.installed.includes(record.provider)) throw Error('Provider unavailable');
        const path = this.path(id);
        const env = profileEnv(record.provider, { [homeKey(record.provider)]: path });
        const result = await this.probe(record.provider, path, env, this.abort.signal);
        const current = this.profiles.get(id) === record && !this.abort.signal.aborted;
        if (result && result !== 'unconfirmed' && current) this.checked.set(id, result);
        else this.checked.delete(id);
        if (result === 'unconfirmed' && current) this.unconfirmed.add(id);
        else this.unconfirmed.delete(id);
      } catch {
        this.checked.delete(id);
        this.unconfirmed.delete(id);
      }
    })();
    this.probes.set(id, task);
    try {
      await task;
    } finally {
      this.probes.delete(id);
    }
  }
  async refreshAll() {
    for (const id of [...this.profiles.keys()]) {
      if (this.abort.signal.aborted) break;
      if (this.profiles.has(id)) await this.refresh(id);
    }
  }
  confirm(id: string) {
    const row = this.get(id);
    const info = this.checked.get(id);
    if (this.probes.has(id) || !info || !this.matches(row, info))
      throw Error('Verify this profile before connecting.');
    const fingerprint = pin(info.email);
    this.db.prepare('UPDATE profiles SET pin=? WHERE id=?').run(fingerprint, id);
    row.pin = fingerprint;
  }
  env(id: string, provider: ProviderName): NodeJS.ProcessEnv {
    const row = this.get(id);
    const info = this.checked.get(id);
    if (provider !== row.provider || !info || !row.pin || !this.matches(row, info))
      throw Error('Reconnect the original account in Hive before continuing.');
    return { [homeKey(provider)]: this.path(id) };
  }
  disconnect(id: string) {
    this.get(id);
    this.db.prepare('DELETE FROM profiles WHERE id=?').run(id);
    this.profiles.delete(id);
    this.checked.delete(id);
    this.unconfirmed.delete(id);
  }
  close() {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    this.checked.clear();
    this.profiles.clear();
    this.db.close();
  }
  instructions(id: string) {
    const provider = this.get(id).provider;
    const path = this.path(id);
    // Without a screen, Codex would wait for a browser on that computer. A code works anywhere.
    const headless = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    const command = [
      provider,
      ...this.loginArgs(id),
      ...(provider === 'codex' && headless ? ['--device-auth'] : []),
    ].join(' ');
    const env = Object.entries(profileFolders(provider, path));
    if (process.platform === 'win32') {
      const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
      return (
        '& { ' +
        env.map(([key], i) => '$prev' + i + ' = $env:' + key + '; ').join('') +
        'try { ' +
        env.map(([key, value]) => '$env:' + key + ' = ' + quote(value) + '; ').join('') +
        command +
        ' } finally { ' +
        env.map(([key], i) => '$env:' + key + ' = $prev' + i).join('; ') +
        ' } }'
      );
    }
    return env.map(([key, value]) => key + "='" + value.replaceAll("'", "'\\''") + "' ").join('') + command;
  }
  private loginArgs(id: string) {
    const { provider, billing } = this.get(id);
    if (provider === 'codex') return ['login'];
    return billing === 'api' ? ['auth', 'login', '--console'] : ['auth', 'login'];
  }
  loginCommand(id: string): ConsoleCommand {
    const provider = this.get(id).provider;
    const cwd = this.path(id);
    const key = homeKey(provider);
    const args = this.loginArgs(id);
    const env = loginEnvironment(profileEnv(provider, { [key]: cwd }), key);
    const spec = launch(provider, args, env);
    this.checked.delete(id);
    this.unconfirmed.delete(id);
    return {
      ...spec,
      cwd,
      title:
        provider === 'codex'
          ? 'ChatGPT sign-in'
          : this.get(id).billing === 'api'
            ? 'Anthropic Console sign-in'
            : 'Claude sign-in',
    };
  }
}

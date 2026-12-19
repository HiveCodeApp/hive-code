import { z } from 'zod';
import type { ConsoleCommand } from '../../../packages/contracts/src/console-command.ts';
import { Accounts } from '../../../packages/providers/src/accounts.ts';
import { readClaudeLimits, readCodexLimits } from '../../../packages/providers/src/limits.ts';
import { discoverEffort, discoverModels } from '../../../packages/providers/src/models.ts';
import type { Provider, ModelOption, UsageWindow } from '../../../packages/contracts/src/index.ts';
const provider = z.enum(['codex', 'claude']);
const label = z.string().trim().min(1).max(48);
const action = z.union([
  z.object({
    kind: z.literal('add'),
    provider,
    label,
    // Anthropic Console bills per token. Only an explicit choice selects it.
    billing: z.enum(['subscription', 'api']).optional(),
  }),
  z.strictObject({ kind: z.literal('rename'), id: z.uuid(), label }),
  z.object({
    kind: z.enum(['verify', 'login', 'confirm', 'instructions', 'remove', 'models', 'limits']),
    id: z.uuid(),
  }),
  // The reasoning level a model starts at on this account. No model means the account's default.
  z.object({
    kind: z.literal('effort'),
    id: z.uuid(),
    model: z
      .string()
      .regex(/^[A-Za-z0-9][.a-zA-Z0-9_:/-]{0,95}$/)
      .optional(),
  }),
]);
const fresh = 300000;
// A sign-in finishes in a terminal or browser that Hive can't see, so the host keeps checking.
const signInCheck = 4000;
const signInWindow = 20 * 60000;
// Turns only report Claude's quota status, so read every plan's limits on start and then every five minutes.
const limitsEvery = 5 * 60000;
const readers = { claude: readClaudeLimits, codex: readCodexLimits };

export class Profiles {
  private accounts?: Accounts;
  private models = new Map<string, { at: number; data: Promise<ModelOption[]> }>();
  // Per account, then per model id. The empty id is the account's default model.
  private efforts = new Map<string, Map<string, { at: number; data: Promise<string | null> }>>();
  private limits = new Map<string, ReturnType<typeof readCodexLimits>>();
  // The latest plan limits per account, shared with every window through the state.
  private readings = new Map<string, UsageWindow[]>();
  private limitsTimer?: ReturnType<typeof setTimeout>;
  // Accounts whose limits are already being kept, so a newly connected one is read at once.
  private polled = new Set<string>();
  private polling = false;
  private busy = false;
  // Accounts waiting for a sign-in, until when to keep checking them.
  private signingIn = new Map<string, number>();
  private signInTimer?: ReturnType<typeof setTimeout>;
  checking = false;
  constructor(
    root: string | undefined,
    installed: Provider[],
    private notify: () => void,
    private signal: AbortSignal,
    private desktop: ((cmd: ConsoleCommand) => Promise<void>) | undefined,
    // Tests replace the CLI calls. Everything else uses the installed CLIs.
    private discover: {
      models: typeof discoverModels;
      effort: typeof discoverEffort;
      inspect?: ConstructorParameters<typeof Accounts>[2];
      limits?: typeof readers;
    } = { models: discoverModels, effort: discoverEffort },
  ) {
    if (root)
      this.accounts = new Accounts(
        root,
        installed.filter((p) => p !== 'demo'),
        discover.inspect,
      );
  }
  async start() {
    if (!this.accounts) return;
    if (!this.list().length) return void this.pollLimits();
    this.checking = true;
    try {
      await this.accounts.refreshAll();
    } catch {
      /* Show unavailable accounts for explicit reconnection. */
    } finally {
      this.checking = false;
      this.notify();
    }
    void this.pollLimits();
  }
  /** Read every plan account's limits now, then again every five minutes. */
  async pollLimits() {
    clearTimeout(this.limitsTimer);
    this.limitsTimer = undefined;
    if (this.signal.aborted) return;
    this.polling = true;
    const queue = this.plans();
    this.polled = new Set(queue.map((a) => a.id));
    // One CLI per profile. Keep at most two running even with many connected accounts.
    const next = async () => {
      for (let account; (account = queue.shift());)
        await this.readLimits(account.id).catch(() => {
          /* Keep the last reading. The next poll or a manual refresh tries again. */
        });
    };
    try {
      await Promise.all([next(), next()]);
    } finally {
      if (!this.signal.aborted) {
        this.limitsTimer = setTimeout(() => void this.pollLimits(), limitsEvery);
        this.limitsTimer.unref?.();
      }
    }
  }
  private plans() {
    return this.list().filter((a) => a.connected && a.verified && !a.mismatch && a.billing !== 'api');
  }
  /** Read the limits of an account that just connected, without waiting for the next poll. */
  private readNewPlans() {
    if (!this.polling || this.signal.aborted || this.checking) return;
    const plans = this.plans();
    for (const account of plans)
      if (!this.polled.has(account.id))
        void this.readLimits(account.id).catch(() => {
          /* The next poll or a manual refresh tries again. */
        });
    this.polled = new Set(plans.map((a) => a.id));
  }
  /** Plan limits by account id, as last read from each provider. */
  usageLimits() {
    const ids = new Set(this.list().map((a) => a.id));
    return Object.fromEntries([...this.readings].filter(([id]) => ids.has(id)));
  }
  private async readLimits(id: string) {
    const a = this.accounts;
    const account = this.list().find((x) => x.id === id);
    if (!a || !account?.connected || !account.verified || !account.email)
      throw Error('No verified account connected');
    if (account.billing === 'api') throw Error('API billing has no plan limits.');
    const pending = this.limits.get(id);
    if (pending) return pending;
    const read = (this.discover.limits ?? readers)[account.provider];
    const data = read(a.env(id, account.provider), account.email, this.signal).then((windows) => {
      // The profile may have been disconnected while waiting for the provider.
      a.env(id, account.provider);
      const updatedAt = Date.now();
      this.readings.set(
        id,
        windows.map((w) => ({ ...w, updatedAt })),
      );
      this.notify();
      return windows;
    });
    this.limits.set(id, data);
    void data.finally(() => this.limits.delete(id)).catch(() => {});
    return data;
  }
  list() {
    return this.accounts?.list() ?? [];
  }
  connected(p: Provider, id?: string) {
    return this.list().some((a) => a.id === id && a.provider === p && a.connected);
  }
  async environment(provider: 'codex' | 'claude', id?: string) {
    if (!id || !this.accounts || !this.connected(provider, id))
      throw Error('Connect an account to continue.');
    try {
      await this.accounts.refresh(id);
      return this.accounts.env(id, provider);
    } catch {
      // This turn still fails closed. A check that only timed out would otherwise leave the
      // account disconnected until the owner looked, so keep checking for a while.
      this.watchSignIn(id);
      throw Error('Could not confirm the saved account. Check your sign-in in Settings → Providers.');
    } finally {
      this.notify();
    }
  }
  async request(body: unknown, inUse: (id: string) => boolean) {
    const a = this.accounts,
      cmd = action.parse(body);
    if (!a || this.checking) throw Error('Unavailable');
    if (cmd.kind === 'limits') return this.readLimits(cmd.id);
    if (cmd.kind === 'models' || cmd.kind === 'effort') {
      const account = this.list().find((x) => x.connected && x.id === cmd.id);
      if (!account) throw Error('Not connected');
      const catalogue = async () => {
        const saved = this.models.get(cmd.id);
        if (saved && Date.now() - saved.at < fresh) return saved.data;
        const data = this.discover.models(account.provider, a.env(cmd.id, account.provider), this.signal);
        this.models.set(cmd.id, { at: Date.now(), data });
        try {
          return await data;
        } catch (e) {
          if (this.models.get(cmd.id)?.data === data) this.models.delete(cmd.id);
          throw e;
        }
      };
      if (cmd.kind === 'models') return catalogue();
      const model = (cmd.kind === 'effort' && cmd.model) || '';
      // Codex lists each model's starting level in its catalogue.
      if (account.provider === 'codex') {
        const list = await catalogue();
        return (
          (list.find((m) => m.id === model) ?? (model ? undefined : list.find((m) => m.recommended)))
            ?.effort ?? null
        );
      }
      // Claude decides per model, and only the CLI knows. One short check per model, remembered.
      const known =
        this.efforts.get(cmd.id) ?? new Map<string, { at: number; data: Promise<string | null> }>();
      this.efforts.set(cmd.id, known);
      const saved = known.get(model);
      if (saved && Date.now() - saved.at < fresh) return saved.data;
      const data = this.discover
        .effort(a.env(cmd.id, 'claude'), this.signal, model || undefined)
        .then((level) => level ?? null);
      known.set(model, { at: Date.now(), data });
      try {
        return await data;
      } catch (e) {
        if (known.get(model)?.data === data) known.delete(model);
        throw e;
      }
    }
    if (this.busy) throw Error('Busy');
    this.busy = true;
    try {
      if (cmd.kind === 'add') {
        const ids = new Set(this.list().map((x) => x.id));
        await a.connect(cmd.provider, cmd.label, false, cmd.billing);
        return this.list().find((x) => !ids.has(x.id))?.id;
      }
      const item = this.list().find((x) => x.id === cmd.id);
      if (!item) throw Error('Unknown profile');
      if (cmd.kind === 'rename') {
        a.rename(cmd.id, cmd.label);
        return true;
      }
      this.models.delete(cmd.id);
      this.efforts.delete(cmd.id);
      if (cmd.kind === 'remove') {
        if (inUse(cmd.id)) throw Error('Busy');
        a.disconnect(cmd.id);
      }
      if (cmd.kind === 'verify') {
        await a.refresh(cmd.id);
        if (!this.list().find((x) => x.id === cmd.id)?.verified) this.watchSignIn(cmd.id);
      }
      if (cmd.kind === 'confirm') a.confirm(cmd.id);
      if (cmd.kind === 'login' || cmd.kind === 'instructions') {
        if (item.connected || inUse(cmd.id)) throw Error('Busy');
        if (cmd.kind === 'instructions') {
          const text = a.instructions(cmd.id);
          this.watchSignIn(cmd.id);
          return text;
        }
        if (!this.desktop) throw Error('Use your terminal');
        await this.desktop(a.loginCommand(cmd.id));
        this.watchSignIn(cmd.id);
      }
      return true;
    } finally {
      this.busy = false;
      this.notify();
      this.readNewPlans();
    }
  }
  private watchSignIn(id: string) {
    this.signingIn.set(id, Date.now() + signInWindow);
    this.nextSignInCheck();
  }
  private nextSignInCheck() {
    if (this.signInTimer || !this.signingIn.size || this.signal.aborted) return;
    this.signInTimer = setTimeout(() => void this.checkSignIns(), signInCheck);
    this.signInTimer.unref?.();
  }
  private async checkSignIns() {
    this.signInTimer = undefined;
    const a = this.accounts;
    if (!a || this.signal.aborted) return this.signingIn.clear();
    if (!this.checking)
      for (const [id, until] of this.signingIn) {
        const before = this.list().find((x) => x.id === id);
        if (!before || before.verified || Date.now() > until) {
          this.signingIn.delete(id);
          continue;
        }
        await a.refresh(id).catch(() => {});
        const after = this.list().find((x) => x.id === id);
        if (JSON.stringify(after) !== JSON.stringify(before)) this.notify();
        if (!after || after.verified) this.signingIn.delete(id);
      }
    this.readNewPlans();
    this.nextSignInCheck();
  }
  close() {
    clearTimeout(this.signInTimer);
    clearTimeout(this.limitsTimer);
    this.signingIn.clear();
    this.accounts?.close();
  }
}

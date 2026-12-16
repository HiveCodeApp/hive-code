import { setTimeout as delay } from 'node:timers/promises';
import { discard, downloadPage, InterruptedDownload, PreviewError, type Offer, type Patch } from './feed.ts';
import type { prepareInstall } from './install.ts';
import type { UpdateWindow } from './updateWindow.ts';
import type { UpdateState } from '../../../packages/contracts/src/updates.ts';

type Host = {
  setDraining(value: boolean): void;
  readyToRestart(): boolean;
  storageFailureSignal?: AbortSignal;
};
type Source = {
  latest(build: number, runtime: string): Promise<Offer>;
  download(
    patch: Patch,
    resources: string,
    signal: AbortSignal,
    progress: (n: number) => void,
  ): Promise<string>;
  prepareInstall: typeof prepareInstall;
  discard?: typeof discard;
};
export class Updater {
  private state: UpdateState;
  private patch?: Patch;
  private dir?: string;
  private job?: { controller: AbortController; storage?: AbortSignal };
  private active?: Promise<void>;
  private cancelling?: Promise<void>;
  private timer?: NodeJS.Timeout;
  /** Where the full download for a manual update is. */
  page = downloadPage;
  constructor(
    private build: number,
    private host: () => Host | undefined,
    private restart: () => Promise<void>,
    private source: Source,
    private version?: string,
  ) {
    this.state = this.at('current');
  }
  // Every state names the running release. One with an offer also names the next.
  private at(phase: UpdateState['phase'], patch?: Patch): UpdateState {
    return {
      phase,
      build: this.build,
      ...(this.version && { version: this.version }),
      ...(patch && { next: patch.build, ...(patch.version && { nextVersion: patch.version }) }),
    };
  }
  start() {
    void this.check();
    this.timer = setInterval(() => void this.check(), 4 * 60 * 60 * 1000);
  }
  private discard(dir: string) {
    return (this.source.discard ?? discard)(dir);
  }
  status(): UpdateState {
    if (this.state.phase === 'waiting' && this.host()?.readyToRestart())
      return { ...this.state, phase: 'ready' };
    return { ...this.state };
  }
  get busy() {
    return ['downloading', 'waiting', 'installing'].includes(this.state.phase);
  }
  async check() {
    if (this.busy || this.state.phase === 'checking') return;
    this.state = this.at('checking');
    this.patch = undefined;
    try {
      const next = await this.source.latest(this.build, process.versions.electron);
      if (!next || 'page' in next) {
        if (next) this.page = next.page;
        this.state.phase = next ? 'manual' : 'current';
        return;
      }
      this.patch = next;
      this.state = this.at('available', next);
    } catch (error) {
      const detail =
        error instanceof PreviewError ? error.message : 'Could not check for updates. Try again later.';
      this.state = { ...this.at('error'), detail };
    }
  }
  begin(expectedBuild: number) {
    // A background check may have replaced the offer since the first click.
    const host = this.host();
    if (this.state.phase !== 'available' || !this.patch || this.patch.build !== expectedBuild || !host)
      return;
    // Closing a failed project can give the host a fresh signal. Its recovery
    // must not revive a handoff that was already interrupted.
    const storage = host.storageFailureSignal;
    const controller = new AbortController();
    this.job = { controller, storage };
    if (storage?.aborted) return this.finish('error');
    this.state.phase = 'downloading';
    this.active = this.fetchPatch(this.patch, controller.signal);
    // A failed project can no longer checkpoint. Drop its patch and let the
    // owner switch projects, even if the renderer has stopped polling.
    if (storage?.aborted) void this.cancel();
    else
      storage?.addEventListener('abort', () => void this.cancel(), {
        once: true,
        signal: controller.signal,
      });
  }
  private async fetchPatch(patch: Patch, signal: AbortSignal) {
    for (let attempt = 1; !signal.aborted; attempt++) {
      try {
        const dir = await this.source.download(patch, process.resourcesPath, signal, (p) => {
          this.state.progress = p;
        });
        const host = this.host();
        if (signal.aborted || !host || host.storageFailureSignal?.aborted) {
          await this.discard(dir);
          if (!signal.aborted) this.finish('error');
          return;
        }
        this.dir = dir;
        this.state.phase = 'waiting';
        host.setDraining(true);
        return;
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof InterruptedDownload)) {
          if (this.dir) await this.discard(this.dir);
          return this.finish('error');
        }
        if (attempt === 2) return this.finish('available');
        // Request the same approved file and digest again.
        this.state.progress = 0;
        this.state.detail = 'Download interrupted. Retrying…';
        await delay(1000, undefined, { signal }).catch(() => {});
        delete this.state.detail;
      }
    }
  }
  private finish(phase: 'available' | 'error') {
    this.job?.controller.abort();
    if (this.dir) this.host()?.setDraining(false);
    this.dir = undefined;
    const storageFailed = this.job?.storage?.aborted;
    this.job = undefined;
    if (phase === 'available' && !storageFailed) {
      this.state = this.at(phase, this.patch);
      return;
    }
    this.state = {
      ...this.at('error'),
      detail: storageFailed
        ? 'Update stopped. Copy your drafts and check project storage before reopening Hive.'
        : 'Update failed. Check your connection, disk space and write access to the Hive folder.',
    };
  }
  async cancel() {
    if (this.cancelling) return this.cancelling;
    if (!this.busy || this.state.phase === 'installing') return;
    this.cancelling = this.release().finally(() => {
      this.cancelling = undefined;
    });
    return this.cancelling;
  }
  private async release() {
    this.job?.controller.abort();
    this.state.phase = 'downloading';
    await this.active;
    if (this.dir) await this.discard(this.dir);
    this.finish('available');
  }
  async install(window: UpdateWindow, threadId?: string, canLeave = () => true) {
    if (this.status().phase !== 'ready' || !this.dir || !this.patch || !canLeave()) return;
    const dir = this.dir;
    this.state.phase = 'installing';
    let task;
    try {
      task = await this.source.prepareInstall({
        dir,
        digest: this.patch.digest,
        exe: process.execPath,
        parent: process.pid,
        window,
        threadId,
      });
      if (!this.host()?.readyToRestart() || this.job?.storage?.aborted) throw Error('Host busy');
      // A final input can arrive between the install IPC and the renderer
      // disabling its controls. Cancel before committing the patch helper.
      if (!canLeave()) {
        await task.cancel();
        return this.finish('available');
      }
      await task.commit();
      // Even after acknowledging the commit, the helper waits for this process
      // to exit. A fault during that exchange must keep the current window open.
      if (this.job?.storage?.aborted) throw Error('Project storage unavailable');
      await this.restart();
    } catch {
      if (task) await task.cancel();
      await this.discard(dir);
      this.finish('error');
    }
  }
  async close() {
    clearInterval(this.timer);
    await this.cancel();
  }
}

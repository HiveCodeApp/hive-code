import { setTimeout as delay } from 'node:timers/promises';
import { discard, downloadPage, InterruptedDownload, type Offer, type Patch } from './feed.ts';
import type { prepareInstall } from './install.ts';
import { PreviewError } from './preview.ts';
import type { UpdateWindow } from './updateWindow.ts';
import type { UpdateState } from '../../../packages/contracts/src/updates.ts';

type Host = { setDraining(value: boolean): void; readyToRestart(): boolean };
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
  private job?: AbortController;
  private active?: Promise<void>;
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
    if (this.state.phase !== 'available' || !this.patch || this.patch.build !== expectedBuild || !this.host())
      return;
    this.state.phase = 'downloading';
    const controller = (this.job = new AbortController());
    this.active = this.fetchPatch(this.patch, controller.signal);
  }
  private async fetchPatch(patch: Patch, signal: AbortSignal) {
    for (let attempt = 1; !signal.aborted; attempt++) {
      try {
        const dir = await this.source.download(patch, process.resourcesPath, signal, (p) => {
          this.state.progress = p;
        });
        const host = this.host();
        if (signal.aborted || !host) return await this.discard(dir);
        this.dir = dir;
        host.setDraining(true);
        this.state.phase = 'waiting';
        return;
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof InterruptedDownload)) return this.failed();
        if (attempt === 2) {
          this.state = this.at('available', patch);
          return;
        }
        // Request the same approved file and digest again.
        this.state.progress = 0;
        this.state.detail = 'Download interrupted. Retrying…';
        await delay(1000, undefined, { signal }).catch(() => {});
        delete this.state.detail;
      }
    }
  }
  private failed() {
    this.host()?.setDraining(false);
    this.state = {
      ...this.at('error'),
      detail: 'Update failed. Check your connection, disk space and write access to the Hive folder.',
    };
  }
  async cancel() {
    if (!this.busy || this.state.phase === 'installing') return;
    this.job?.abort();
    this.host()?.setDraining(false);
    this.state.phase = 'downloading';
    await this.active;
    if (this.dir) await this.discard(this.dir);
    this.dir = undefined;
    this.state = this.at('available', this.patch);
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
      if (!this.host()?.readyToRestart()) throw Error('Host busy');
      // A final input can arrive between the install IPC and the renderer
      // disabling its controls. Cancel before committing the patch helper.
      if (!canLeave()) {
        await task.cancel();
        this.dir = undefined;
        this.host()?.setDraining(false);
        this.state = this.at('available', this.patch);
        return;
      }
      await task.commit();
      await this.restart();
    } catch {
      if (task) await task.cancel();
      await this.discard(dir);
      this.dir = undefined;
      this.failed();
    }
  }
  async close() {
    clearInterval(this.timer);
    await this.cancel();
  }
}

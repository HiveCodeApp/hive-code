import { accountDrainage } from './account-drainage.ts';
import { hostInfo } from './host-info.ts';
import type { HostStatus } from '../../../packages/contracts/src/computers.ts';
import type { HostCapacity } from '../../../packages/contracts/src/placement.ts';
import { openLibrary } from './library.ts';
import { accountMark } from './library-copies.ts';
import { moveService } from './moves.ts';
import { moveStep } from '../../../packages/contracts/src/move-steps.ts';
import {
  agentUpdate,
  agentVisit,
  agentVisitStop,
  outgoingAgents,
} from '../../../packages/contracts/src/remote-agents.ts';
import { remoteAgentService } from './remote-agents.ts';
import type { extensionService } from './extensions.ts';
import { runtimeCheck } from './runtime-check.ts';
import { projectCheck } from './project-check.ts';
import { z } from 'zod';
import { machineControl, type DesktopUse } from './machine-control.ts';
import { machineUseMonitor } from '../../../packages/worker/src/machine-use.ts';
import { separatePython } from './task-handoff.ts';
import { cardLimits } from '../../../packages/contracts/src/machine-limits.ts';
import { gpuMonitor } from './compute.ts';
import type { Project } from './runtime.ts';
import { lstatSync, readFileSync, statfsSync, writeFileSync } from 'node:fs';
import { contextSettings, projectOverview } from './project-context.ts';
import { workspaceService } from './workspace-service.ts';
import { recentRepositories } from '../../../packages/core/src/recent-projects.ts';
import { openPhones, phoneAccess, PhoneFault, type PhoneProject } from './phones.ts';
import { privatePhoneFile } from './phone-trust.ts';
import { sharedMemory, sections, type GlobalMemory } from '../../../packages/core/src/personal.ts';
import { Profiles } from './profiles.ts';
import { AccountNameError } from '../../../packages/providers/src/accounts.ts';
import { usageReport } from './usage.ts';
import { CatalogError, type ProjectCatalog } from './project-catalog.ts';
import {
  hostProjectRequest,
  projectRoute,
  type HostProjects,
} from '../../../packages/contracts/src/host-projects.ts';
import { libraryPrefix } from '../../../packages/contracts/src/library.ts';
import { scratchProject } from '../../../packages/contracts/src/projects.ts';
import { openDeviceLink } from './device-link.ts';
import { openDeviceSync } from './device-sync.ts';
import { renderService } from './render-service.ts';
import { openMachinePool } from './pool.ts';
import { createServer, type ServerResponse } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { inventory, type Inventory } from '../../../packages/worker/src/inventory.ts';
import { hostname } from 'node:os';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  focusHeader,
  historyHeader,
  historyRequest,
} from '../../../packages/contracts/src/thread-history.ts';
import { accountTarget, draftTarget } from '../../../packages/contracts/src/draft-target.ts';
import { attachmentBytes } from '../../../packages/contracts/src/attachments.ts';
import { Engine, Conflict, visibleReviewers } from '../../../packages/core/src/engine.ts';
import {
  autoSettleSettings,
  concurrencySettings,
  permissionChange,
  projectStorageError as writeError,
  request,
  type Provider,
  type Snapshot,
  type Thread,
} from '../../../packages/contracts/src/index.ts';
import {
  coordinationSettings,
  defaultCoordination,
  isolatesByDefault,
} from '../../../packages/contracts/src/coordination.ts';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { redact } from '../../../packages/core/src/redact.ts';
import { chatImage } from './chat-image.ts';
import { secretService } from './secrets.ts';
import { changes } from './changes.ts';
import { demo } from '../../../packages/core/src/demo.ts';
import { runProvider } from '../../../packages/providers/src/index.ts';
import { openWorkspaces } from '../../../packages/worker/src/workspaces.ts';
import { admission, AdmissionGate } from '../../../packages/worker/src/admission.ts';
import { probeEncoders, type EncodeResult } from '../../../packages/worker/src/encoder.ts';
import { sampleHost } from '../../../packages/worker/src/host.ts';

// Defined only by package:host. The owner UI and its extension registry are
// optional as a unit. A headless service leaves an existing catalog untouched.
declare const __HIVE_HEADLESS__: boolean;

// Keep the opt-in time across restarts. Re-enabling must not revive timers
// from an earlier opt-in, including in projects that were closed at the time.
const autoSettlePreference = z.strictObject({
  since: z.number().int().nonnegative().nullable(),
  minutes: autoSettleSettings.shape.minutes,
});

// Whether a project can give this thread its own worktree on arrival.
async function destinationWorktrees(root: string | undefined, project: string, id: string) {
  if (!root || !lstatSync(join(project, '.git'), { throwIfNoEntry: false }))
    return { used: false, supported: false };
  // Never interpret a damaged or inaccessible ownership ledger as a
  // non-Git destination. It could already own a worktree with this ID.
  const ledger = openWorkspaces(root, project);
  try {
    return { used: ledger.used(id), supported: await ledger.supported() };
  } finally {
    ledger.close();
  }
}

type Workspace = {
  id: string;
  project: Project;
  cwd: string;
  scratchWorkspace: Project['scratchWorkspace'];
  engine: Engine;
  secrets: ReturnType<typeof secretService>;
  workspaces: ReturnType<typeof workspaceService>;
  projectRuntimes: ReturnType<typeof projectCheck>;
  hardware: (
    reservedGpu?: boolean,
    force?: boolean,
  ) => import('../../../packages/contracts/src/compute.ts').HardwareState;
  clients: Set<ServerResponse>;
  broadcast: () => void;
  workspaceScope: string;
  draftKey: Buffer;
  hasWork: () => boolean;
  close: (stopping?: Promise<void>) => Promise<void>;
};

export async function serve(
  opts: Project & {
    port: number;
    limit: number;
    available: Provider[];
    secret?: string;
    webRoot?: string;
    accountRoot?: string;
    /** Saved projects. With one, this service can run several of them at once. */
    catalog?: ProjectCatalog;
    desktopLogin?: (
      cmd: import('../../../packages/contracts/src/console-command.ts').ConsoleCommand,
    ) => Promise<void>;
    discover?: () => Promise<Inventory>;
    checkRuntimes?: Parameters<typeof runtimeCheck>[2];
    checkProjectRuntime?: Parameters<typeof projectCheck>[2];
    projectStampRuntime?: Parameters<typeof projectCheck>[3];
    desktopUse?: DesktopUse;
    sampleUse?: Parameters<typeof machineUseMonitor>[1];
    wakeOptions?: Parameters<typeof openDeviceLink>[1];
    sampleGpu?: Parameters<typeof gpuMonitor>[1];
    sampleHost?: typeof sampleHost;
    simulation?: ReturnType<typeof demo>;
    /** Encryption for saved keys, held by the desktop sign-in, such as Electron's safeStorage. */
    protector?: Parameters<typeof secretService>[0]['protector'];
    /** Runs as an always-on service, which the desktop app can update. */
    service?: boolean;
    /** Shorter waits for the chat library in offline tests. */
    library?: { busyMs?: number; settleMs?: number };
    /** How long a chat waits for a desktop that went away in the middle of a move. */
    moves?: { patienceMs?: number };
    /** Replaces the provider for one-off questions in offline tests. */
    ask?: (prompt: string) => Promise<string>;
  },
) {
  const { available, catalog } = opts;
  const open = new Map<string, Workspace>();
  // The updater belongs to the entire host, including projects opened while
  // the patch downloads. A storage fault stops only the affected project.
  let storageFailure = new AbortController();
  // The project Hive started with. Phones and paired tasks belong to it.
  let main: Workspace | undefined;
  const total = (count: (engine: Engine) => number) => {
    let sum = 0;
    for (const { engine } of open.values()) sum += count(engine);
    return sum;
  };
  const liveCount = () => total((engine) => engine.liveCount);
  const workspacesBusy = () => [...open.values()].some((w) => w.workspaces.busy);
  const web =
    typeof __HIVE_HEADLESS__ !== 'undefined' && __HIVE_HEADLESS__ ? undefined : await import('./web.ts');
  const concurrencyFile = opts.accountRoot && join(opts.accountRoot, 'concurrency.json');
  const limitLocked = process.env.HIVE_LIMIT !== undefined;
  let concurrency = { limit: opts.limit, shared: true };
  if (concurrencyFile) {
    try {
      concurrency = concurrencySettings.parse(JSON.parse(readFileSync(concurrencyFile, 'utf8')));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') concurrency = { limit: 1, shared: false };
    }
  }
  let limit = limitLocked ? opts.limit : concurrency.limit;
  // A separate file, so an older build still reads concurrency.json after a rollback.
  const coordinationFile = opts.accountRoot && join(opts.accountRoot, 'coordination.json');
  let coordination = defaultCoordination;
  if (coordinationFile) {
    try {
      coordination = coordinationSettings.parse(JSON.parse(readFileSync(coordinationFile, 'utf8')));
    } catch {
      /* Missing or unreadable: keep the defaults. Neither setting grants access. */
    }
  }
  const preference = opts.accountRoot && join(opts.accountRoot, 'permission');
  let permission: 'auto' | 'ask' = 'auto';
  if (preference) {
    try {
      permission = readFileSync(preference, 'utf8') === 'auto' ? 'auto' : 'ask';
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') permission = 'ask';
    }
  }
  const titlePreference = opts.accountRoot && join(opts.accountRoot, 'auto-titles');
  let autoTitles = true;
  if (titlePreference) {
    try {
      autoTitles = readFileSync(titlePreference, 'utf8') === 'on';
    } catch (e) {
      autoTitles = (e as NodeJS.ErrnoException).code === 'ENOENT';
    }
  }
  const settleFile = opts.accountRoot && join(opts.accountRoot, 'auto-settle.json');
  let autoSettle: z.infer<typeof autoSettlePreference> = { since: null, minutes: 5 };
  if (settleFile) {
    try {
      autoSettle = autoSettlePreference.parse(JSON.parse(readFileSync(settleFile, 'utf8')));
    } catch {
      // Missing or invalid settings leave threads in Working.
    }
  }
  const spentAccounts = new Map<string, number>();
  const readHost = () => {
    const sample = (opts.sampleHost ?? sampleHost)(opts.cwd);
    if (opts.sampleHost) return sample;
    // Projects can be on different drives. Judge disk space by the fullest one.
    for (const { cwd } of open.values()) {
      if (cwd === opts.cwd) continue;
      try {
        const { bavail, blocks, bsize } = statfsSync(cwd);
        if (blocks > 0 && bavail / blocks < sample.diskAvailable / sample.diskTotal) {
          sample.diskAvailable = bavail * bsize;
          sample.diskTotal = blocks * bsize;
        }
      } catch {
        /* One missing folder must not hold back the other projects. */
      }
    }
    return sample;
  };
  let host = readHost();
  const abort = new AbortController();
  let encoder: EncodeResult | 'testing' | null = null;
  let draining = false;
  let closed = false;
  let activeMoves = 0;
  let specs: Inventory | null = null;
  let inventoryStatus: 'collecting' | 'ready' | 'unavailable' = 'collecting';
  let phoneUpdate: (() => void) | undefined;
  // Machine settings and measurements reach every open project.
  const broadcast = () => {
    for (const w of open.values()) w.broadcast();
  };
  const render = renderService(opts.accountRoot, broadcast, (result) => {
    encoder = result;
  });
  let trialBusy = (): boolean => false;
  const runtimes = runtimeCheck(opts.cwd, broadcast, opts.checkRuntimes);
  const checkingProject = () => [...open.values()].some((w) => w.projectRuntimes.busy());
  const testing = () =>
    runtimes.busy() || checkingProject() || encoder === 'testing' || render.busy() || trialBusy();
  const monitor = gpuMonitor(abort.signal, opts.sampleGpu);
  const useMonitor = machineUseMonitor(abort.signal, opts.sampleUse);
  const controls = machineControl(opts.accountRoot);
  let inventoryAt = 0;
  const activity = () => {
    const power = specs?.battery?.pluggedIn;
    const sample = useMonitor.state();
    return controls.read(
      sample,
      opts.desktopUse,
      power != null && Date.now() - inventoryAt < 75_000 && Date.now() >= inventoryAt ? !power : null,
    );
  };
  const profiles = new Profiles(opts.accountRoot, available, broadcast, abort.signal, opts.desktopLogin);
  const drainage = accountDrainage(opts.accountRoot, profiles);
  const simulate = opts.simulation ?? demo();
  const gate = new AdmissionGate({ limit });
  let globalMemory: GlobalMemory | undefined;
  function memoryFor(project: Project) {
    if (!opts.accountRoot || project.scratchWorkspace) return;
    try {
      globalMemory ??= sharedMemory(privatePhoneFile(opts.accountRoot, 'shared-memory.sqlite'));
    } catch {
      /* A missing or unsafe private home must not prevent local project use. */
    }
    return globalMemory;
  }
  const info = opts.accountRoot ? hostInfo(opts.accountRoot, !!opts.service) : undefined;
  // Before any engine, because it knows which chats another computer runs now.
  const library =
    info &&
    openLibrary({
      root: opts.accountRoot!,
      host: info.host,
      draining: () => closed || draining,
      open: () =>
        [...open.values()].map((w) => ({
          id: w.id,
          cwd: w.cwd,
          db: w.project.db,
          engine: w.engine,
          folder: (thread) => w.workspaces.view(thread)?.path ?? null,
        })),
      changed: () => broadcast(),
      stop(thread) {
        void (async () => {
          for (const { engine } of open.values())
            if (engine.list.some((t) => (t.id === thread || t.parent === thread) && t.active))
              // Holding keeps its unfinished turn and queue, so nothing the owner wrote is lost.
              // Afterwards the library alone keeps the chat from running here.
              await engine.hold(thread).then(
                () => engine.letGo(thread),
                () => {
                  try {
                    engine.command(randomUUID(), { kind: 'stop', id: thread });
                  } catch {
                    // This project is closing, which stops the turn as well.
                  }
                },
              );
          moves?.tidy(thread);
        })();
      },
      accounts: () =>
        profiles.list().map(({ id, provider, email, billing, connected, mismatch }) => ({
          id,
          ...(email && connected && !mismatch && { mark: accountMark({ provider, email, billing }) }),
        })),
      async supply(thread, file) {
        const give = () => [...open.values()].some(({ engine }) => engine.supply(thread, file));
        if (give()) return true;
        const id = await library?.projectOf(thread);
        if (id && !open.has(id) && catalog) await openProject({ kind: 'open', id });
        return give();
      },
      arrived: (thread) => moves?.tidy(thread, { arrived: true }),
      ...opts.library,
    });
  const moves = library
    ? moveService({
        library,
        host: info.host,
        signal: abort.signal,
        available,
        accounts: () => profiles.list().filter((a) => a.connected && !a.mismatch),
        openProject: catalog && ((id) => openProject({ kind: 'open', id })),
        open: () =>
          [...open.values()].map((w) => ({
            id: w.id,
            cwd: w.cwd,
            scratch: !!w.scratchWorkspace,
            engine: w.engine,
            workspaces: w.workspaces,
            keys: w.secrets.names,
          })),
        ...opts.moves,
      })
    : undefined;
  const remoteAgents =
    library && info
      ? remoteAgentService({
          library,
          host: info.host,
          signal: abort.signal,
          available,
          accounts: () => profiles.list(),
          openProject: catalog && ((id) => openProject({ kind: 'open', id })),
          open: () =>
            [...open.values()].map((w) => ({
              id: w.id,
              cwd: w.cwd,
              scratch: !!w.scratchWorkspace,
              engine: w.engine,
              workspaces: w.workspaces,
            })),
        })
      : undefined;
  // Everything that belongs to one project. Limits, accounts, measurements and
  // settings above are shared, so several projects never add up to more work
  // than this machine allows.
  function openWorkspace(id: string, project: Project) {
    const { cwd } = project;
    const clients = new Set<ServerResponse>();
    const broadcast = () => {
      // The engine can report recovered work before it has finished starting.
      if (main?.id === id || catalog) phoneUpdate?.();
      library?.observe(id);
      for (const r of clients) r.write('data: ' + engine.revision + '\n\n');
    };
    const projectRuntimes = projectCheck(cwd, broadcast, opts.checkProjectRuntime, opts.projectStampRuntime);
    let pythonMarkers: { at: number; present: boolean } | undefined;
    // Many queued agents can ask for a preview on each scheduler tick.
    // Launch and handoff checks always bypass this short preview cache.
    function hasProjectPython(force: boolean) {
      if (project.scratchWorkspace) return false;
      const at = Date.now();
      if (!pythonMarkers || force || at < pythonMarkers.at || at - pythonMarkers.at >= 3000)
        pythonMarkers = { at, present: separatePython(cwd) };
      return pythonMarkers.present;
    }
    function hardware(
      reservedGpu = false,
      force = false,
    ): import('../../../packages/contracts/src/compute.ts').HardwareState {
      const { state: control, onBattery } = activity();
      return monitor.snapshot(
        host,
        specs,
        total((e) => e.providerCount),
        (!reservedGpu && engine.gpuBusy) ||
          [...open.values()].some((w) => w.engine !== engine && w.engine.gpuBusy) ||
          testing(),
        {
          ...runtimes.state(),
          projectCheck: project.scratchWorkspace ? undefined : projectRuntimes.state(force),
          control,
        },
        { onBattery, separatePython: hasProjectPython(force) },
      );
    }
    const secrets = secretService({
      root: opts.accountRoot,
      project: cwd,
      protector: opts.protector,
      engine: () => engine,
    });
    const engine: Engine = new Engine({
      keys: secrets.open,
      globalMemory: memoryFor(project),
      parallelShared: () => concurrency.shared,
      coordination: () => coordination.awareness,
      workspaceFacts: (keys) => workspaces.facts(keys),
      scratchWorkspace: project.scratchWorkspace,
      workspace: (id, signal, fromLead, expectedBase) =>
        workspaces.acquire(id, signal, fromLead, expectedBase),
      db: project.db,
      cwd,
      available,
      hardware: (reserved) => hardware(reserved, reserved !== undefined).local,
      workerPaused: () => !!activity().state.paused,
      completedTask: (provider, assignment, elapsed) =>
        main === workspace ? devices?.tasks.recordLocal(provider, assignment, elapsed) : undefined,
      autoTitles: () => autoTitles,
      autoSettle: () => autoSettle,
      projectOverview,
      permission: () => permission,
      released: library?.released,
      host: info?.host,
      notify: broadcast,
      // A sent turn starts at once. Only a running hardware test holds it back.
      blocked: () => (testing() ? 'Checking machine hardware' : null),
      peerBlocked: (n) => gate.evaluate(host, liveCount() - engine.liveCount + n),
      connected: (p, id) => profiles.connected(p, id),
      spentAccounts,
      drainage: () => {
        const { enabled, order } = drainage.read();
        return enabled ? { order, label: (id) => profiles.list().find((a) => a.id === id)?.label } : null;
      },
      run: async (input) => {
        if (input.provider === 'demo') return simulate(input);
        const profileEnv = await profiles.environment(input.provider, input.accountId);
        input.signal.throwIfAborted();
        input.confirmHardware?.();
        const projectPython =
          input.projectCheckedAt === undefined
            ? undefined
            : projectRuntimes.interpreter(input.projectCheckedAt);
        return runProvider({ ...input, provider: input.provider, projectPython, profileEnv });
      },
    });
    if (engine.writeFailed) storageFailure.abort();
    else engine.storageFailureSignal.addEventListener('abort', () => storageFailure.abort(), { once: true });
    const workspaces = workspaceService(opts.accountRoot, cwd, engine, undefined, () => broadcast());
    let closing: Promise<void> | undefined;
    const workspace: Workspace = {
      id,
      project,
      cwd,
      scratchWorkspace: project.scratchWorkspace,
      engine,
      secrets,
      workspaces,
      projectRuntimes,
      hardware,
      clients,
      broadcast,
      // Each opening is a fresh service for its tabs, even when it reuses the port.
      // Draft ciphertext only survives a tab reload within this lifetime.
      workspaceScope: randomUUID(),
      draftKey: randomBytes(32),
      hasWork: () =>
        workspaces.busy ||
        projectRuntimes.busy() ||
        engine.liveCount > 0 ||
        engine.list.some(
          (t) => t.active || t.schedule || t.wakeAt || t.queue.length || t.status === 'waiting',
        ),
      // Closing Hive can overlap with closing one project.
      close(stopping) {
        return (closing ??= (async () => {
          for (const client of clients) client.end();
          await Promise.all([
            stopping ?? engine.close(),
            secrets.close(),
            workspaces.close(),
            projectRuntimes.close(),
          ]);
        })());
      },
    };
    library?.opened({
      id,
      cwd,
      db: project.db,
      engine,
      folder: (thread) => workspaces.view(thread)?.path ?? null,
    });
    return workspace;
  }
  // A single read-only question in an empty folder, outside every thread.
  async function ask(
    engine: Engine,
    account: { provider: 'codex' | 'claude'; id?: string; model?: string },
    prompt: string,
    cancel?: AbortSignal,
  ) {
    const signal = AbortSignal.any([
      abort.signal,
      engine.storageFailureSignal,
      AbortSignal.timeout(60000),
      ...(cancel ? [cancel] : []),
    ]);
    signal.throwIfAborted();
    if (opts.ask) return opts.ask(prompt);
    const profileEnv = await profiles.environment(account.provider, account.id);
    signal.throwIfAborted();
    const dir = await mkdtemp(join(tmpdir(), 'hive-finder-'));
    try {
      signal.throwIfAborted();
      let answer = '';
      await runProvider({
        provider: account.provider,
        model: account.model,
        profileEnv,
        signal,
        cwd: dir,
        readOnly: true,
        prompt,
        approve: async () => false,
        onSteer: () => {},
        emit: (event) => {
          if (event.type === 'text' && answer.length < 512) answer += event.text;
        },
      });
      return answer;
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 2 });
    }
  }
  const naming = new Set<string>();
  async function regenerateTitle(engine: Engine, id: string) {
    const request = engine.titleRequest(id);
    const { provider, accountId, model, prompt } = request;
    if (naming.has(id) || naming.size >= 2) throw new Conflict('A title is already being written.');
    if (!opts.ask && provider !== 'demo' && !profiles.connected(provider, accountId))
      throw new Conflict('Reconnect this thread’s account to write a new title.');
    naming.add(id);
    try {
      let reply: string;
      try {
        reply =
          provider === 'demo' && !opts.ask
            ? 'Simulated thread title'
            : await ask(
                engine,
                { provider: provider === 'demo' ? 'codex' : provider, id: accountId, model },
                prompt,
              );
      } catch {
        throw new Conflict('Couldn’t write a new title. Check the account and try again.');
      }
      return engine.applyTitle(id, request, reply);
    } finally {
      naming.delete(id);
    }
  }
  const usage = usageReport(
    opts.accountRoot,
    () => [...open.values()].map((w) => w.project.db),
    () => [...open.values()].flatMap((w) => w.engine.usage),
  );
  const mainId = opts.scratchWorkspace ? scratchProject : basename(opts.db, '.sqlite');
  main = openWorkspace(mainId, opts);
  open.set(mainId, main);
  moves?.opened(main);
  const { cwd, engine, workspaces, hardware } = main;
  const phoneProject = (w: Workspace): PhoneProject => ({
    id: w.id,
    name: w.scratchWorkspace ? 'Scratch' : basename(w.cwd),
    engine: w.engine,
    isolable: () => w.workspaces.isolable(),
    view: (thread) =>
      thread.isolated
        ? (w.workspaces.view(w.engine.workspaceRoot(thread)) ?? undefined)
        : w.scratchWorkspace
          ? undefined
          : { path: w.cwd },
  });
  const phoneOptions = {
    root: opts.accountRoot,
    available,
    accounts: () => profiles.list(),
    permission: () => permission,
    draining: () => closed || draining,
    isolationEnabled: () => coordination.isolate,
  };
  const startedWith = main;
  const phones = phoneAccess(
    openPhones({ ...phoneOptions, cwd, projects: () => [phoneProject(startedWith)] }),
    catalog &&
      openPhones({
        ...phoneOptions,
        projects: () => [...open.values()].map(phoneProject),
        saved: () => catalog.list().filter((p) => !p.unavailable),
        open: (id, guard) => openProject({ kind: 'open', id }, guard),
      }),
  );
  phoneUpdate = phones.update;
  const pool = openMachinePool(opts.accountRoot);
  // Explicit allowlist only. Reports never include hostnames, paths, account data,
  // prompts, provider state or the inventory probe's free-form diagnostic messages.
  const report = () => {
    const { local, cards, runtime } = hardware();
    return {
      capabilities: {
        os: (specs?.os || host.platform).slice(0, 64),
        arch: (specs?.arch || process.arch).slice(0, 32),
        logicalCores: specs?.logicalCores ?? host.cores,
        memoryBytes: host.memoryTotal,
        gpus: (specs?.gpus ?? [])
          .slice(0, 16)
          .map(({ name, vramBytes }) => ({ name: name.slice(0, 128), vramBytes })),
        ...(!trialBusy() ? render.report() : {}),
        encoders: encoder && encoder !== 'testing' && encoder.status === 'verified' ? encoder.verified : [],
      },
      activity: {
        sampledAt: host.sampledAt,
        agents: local.agents,
        taskGrant: engine.writeFailed ? undefined : devices?.tasks.grant(),
        ...(runtime && { runtime }),
        ...(local.gpuBusy && { gpuBusy: true }),
        ...(local.onBattery !== null && { onBattery: local.onBattery }),
        ...(cards.some(Boolean) && { gpuLoad: cards }),
        cpuPercent: host.cpuPercent,
        memoryAvailable: host.memoryAvailable,
        diskTotal: host.diskTotal,
        diskAvailable: host.diskAvailable,
      },
    };
  };
  function pairing(root: string) {
    const link = openDeviceLink(root, opts.wakeOptions);
    try {
      const sync = openDeviceSync(root, link, report, cwd);
      const tasks = link.tasks({
        workspaceBase: (id) => workspaces.view(id)?.base,
        local: () => hardware(false, true).local,
        preferFaster: () => activity().state.limits.preferFaster,
        workerPaused: () => !!activity().state.paused,
        offerChecks: () => {
          const gpuLimits = cardLimits(activity().state.limits);
          const projectRuntime = hardware(false, true).projectCheck?.runtime;
          return { ...(gpuLimits && { gpuLimits }), ...(projectRuntime && { projectRuntime }) };
        },
        permission: () => permission,
        cwd,
        engine,
        folder: () => sync.status().folder,
        pool: () => pool.machines(),
        blocked: () => closed || draining || engine.writeFailed || testing() || workspaces.busy,
        notify: () => {
          broadcast();
          void sync.tick();
        },
      });
      const snippets = link.snippets(
        () => sync.status().folder,
        cwd,
        () => testing() || !!admission(host, liveCount(), limit),
      );
      const trials = link.trials(
        () => sync.status().folder,
        cwd,
        () =>
          draining ||
          closed ||
          runtimes.busy() ||
          checkingProject() ||
          encoder === 'testing' ||
          render.busy() ||
          workspacesBusy() ||
          snippets.busy() ||
          liveCount() > 0 ||
          !!gate.evaluate(host, 0),
        render.codec,
        broadcast,
        { predict: render.predict },
      );
      trialBusy = trials.busy;
      const checks = setInterval(() => snippets.tick(), 800);
      const timer = setInterval(() => void sync.tick(), 8000);
      void sync.tick();
      return {
        deviceId: link.deviceId,
        wol: link.wol,
        publish: () => void sync.tick(),
        tasks,
        snippets,
        trials,
        synced: () => !!sync.status().folder,
        request(body: unknown) {
          if (!body || typeof body !== 'object' || !('kind' in body)) throw Error();
          const configure = body.kind === 'sync';
          if (configure) {
            if (!('folder' in body) || typeof body.folder !== 'string') throw Error();
            sync.configure(body.folder);
          }
          const state = link.request(configure ? { kind: 'state' } : body);
          if (configure || body.kind === 'leave' || body.kind === 'revoke') {
            if (configure || (body.kind === 'revoke' && 'id' in body && body.id === tasks.state()?.peer))
              tasks.cancel();
            snippets.reset();
            trials.reset();
          }
          if (configure || body.kind === 'approve' || body.kind === 'join') void sync.tick();
          if (body.kind !== 'state') broadcast();
          return { ...state, sync: sync.status() };
        },
        async close() {
          clearInterval(timer);
          clearInterval(checks);
          snippets.reset();
          sync.close();
          await tasks.close();
          await trials.close();
          link.close();
        },
      };
    } catch (error) {
      link.close();
      throw error;
    }
  }
  let devices: ReturnType<typeof pairing> | undefined;
  if (opts.accountRoot) {
    try {
      devices = pairing(opts.accountRoot);
    } catch {
      /* Local work stays available if trust storage fails. */
    }
  }
  const benchmarkBlock = () =>
    draining || closed
      ? 'Update pending'
      : testing()
        ? 'A hardware test is already running.'
        : workspacesBusy() || devices?.snippets.busy() || liveCount() > 0
          ? 'Wait for active work to finish.'
          : admission(host, 0, limit);
  let extensions: ReturnType<typeof extensionService> | undefined;
  try {
    extensions = web?.extensionService(opts.accountRoot);
  } catch {
    // Failure of this optional library must not affect project or account access.
  }
  // Starting and stopping happen one at a time, so a project's database is
  // never open twice. Cloning waits outside this line.
  let changing: Promise<unknown> = Promise.resolve();
  function change<T>(run: () => T | Promise<T>): Promise<T> {
    const next = changing.then(run);
    changing = next.catch(() => {});
    return next;
  }
  async function openProject(request: Parameters<ProjectCatalog['resolve']>[0], guard?: () => void) {
    if (!catalog) throw new CatalogError('This Hive runs one project at a time.');
    const { id, project } = await catalog.resolve(request);
    return change(() => {
      guard?.();
      if (closed || draining) throw new CatalogError('Update pending');
      if (!open.has(id)) {
        const opened = openWorkspace(id, project);
        open.set(id, opened);
        moves?.opened(opened);
      }
      catalog.setOpen(id, true);
      broadcast();
      return { id };
    });
  }
  /** Returns why the project must stay open, or undefined once it stopped. */
  function closeProject(id: string, force = false) {
    return change(async () => {
      const project = open.get(id);
      if (project === main) return 'Hive started with this project, so it stays open.';
      if (project?.hasWork() && !force)
        return 'This project has running, queued or scheduled work. Closing it stops that work.';
      catalog?.setOpen(id, false);
      // Its turns hold their slots until they have really stopped.
      await project?.close();
      open.delete(id);
      if (storageFailure.signal.aborted && ![...open.values()].some((w) => w.engine.writeFailed))
        storageFailure = new AbortController();
      broadcast();
    });
  }
  const tally = (list: readonly Thread[]) => ({
    working: list.filter((t) => !t.parent && (t.active || t.queue.length)).length,
    waiting: list.filter((t) => t.status === 'approval').length,
  });
  const counts = () => tally([...open.values()].flatMap((w) => w.engine.list.filter((t) => !t.retired)));
  /** What this host can take on now, for choosing where a new chat runs. */
  const capacity = (): HostCapacity => ({
    accounts: profiles
      .list()
      .filter((a) => a.connected && !a.mismatch)
      .map(({ id, provider, email, billing }) => ({
        id,
        provider,
        ...(email && { email }),
        ...(billing && { billing }),
      })),
    projects: (catalog?.list() ?? [])
      .filter((p) => !p.unavailable)
      .map(({ id, name, repo }) => ({
        id,
        name,
        ...(repo && { repo }),
        ...(library && !library.shared(id) && { shared: false as const }),
      })),
    busy: draining || closed ? 'Update pending' : admission(host, 0, limit),
    running: liveCount(),
    limit,
    gpu: !!host.gpu,
    compute: hardware(false, true).local,
  });
  function hostProjects(current: string): HostProjects {
    const saved = catalog!.list();
    const running = [...open.values()].filter((w) => w.id !== current);
    const copies = library?.threads() ?? [];
    const copied = new Set(copies.map((t) => t.id));
    const threads = running
      .flatMap((w) => {
        const waiting = new Set(
          w.engine.list.filter((t) => !t.retired && t.status === 'approval').map((t) => t.parent ?? t.id),
        );
        return w.engine.list
          .filter((t) => !t.parent && !t.movingTo)
          .map((t) => ({
            id: t.id,
            project: w.id,
            title: redact(t.title),
            provider: t.provider,
            status: t.status,
            ...(waiting.has(t.id) && { waiting: true as const }),
            created: t.created,
            ...(t.settled !== undefined && { settled: t.settled }),
            ...(t.pinned && { pinned: t.pinned }),
            ...(t.snoozedUntil !== undefined && { snoozedUntil: t.snoozedUntil }),
            activityAt: t.activityAt ?? t.updated,
          }))
          .sort((a, b) => b.activityAt - a.activityAt)
          .slice(0, 200);
      })
      .concat(
        catalog!
          .threads(saved.filter((p) => !open.has(p.id)).map((p) => p.id))
          .map((t) => ({ ...t, activityAt: t.activityAt ?? t.created })),
      )
      // A chat that moved away shows up once, on the computer that has it now.
      .filter((t) => !copied.has(t.id))
      .concat(copies.map((t) => ({ ...t, activityAt: t.activityAt ?? t.created })))
      .sort((a, b) => b.activityAt - a.activityAt);
    return {
      machine: hostname(),
      folder: catalog!.folder,
      projects: saved.map(({ id, name, repo, unavailable }) => {
        const list = open.get(id)?.engine.list.filter((t) => !t.retired) ?? [];
        return {
          id,
          name,
          ...(repo && { repo }),
          ...(unavailable && { unavailable }),
          open: open.has(id),
          current: id === current,
          ...tally(list),
          ...(library && !library.shared(id) && { shared: false as const }),
        };
      }),
      threads,
    };
  }
  // Start with a different project each time, or the first one would always
  // take the next free slot.
  let turn = 0;
  function tick() {
    const all = [...open.values()];
    turn = (turn + 1) % all.length;
    for (let i = 0; i < all.length; i++) {
      const { engine } = all[(turn + i) % all.length];
      try {
        engine.tick();
      } catch (error) {
        // A failed dispatch leaves the committed queue in place. Keep serving
        // recovery requests and let other projects use the remaining slots.
        if (!engine.writeFailed) throw error;
      }
    }
  }
  function updateStatus(): NonNullable<Snapshot['service']>['update'] {
    if (![...open.values()].every((w) => w.engine.readyToRestart)) return;
    if (devices?.tasks.busy()) return 'paired';
    if (workspacesBusy() || library?.writing() || activeMoves) return 'workspace';
    if (testing()) return 'hardware';
    return 'ready';
  }
  const readyToRestart = () => updateStatus() === 'ready';
  const closeWorkspaces = () => Promise.all([...open.values()].map((w) => w.close()));
  const sessions = new Set<string>();
  const recoveryRequest = z.strictObject({
    scope: z.uuid(),
    keys: z.array(z.uuid()).max(64),
    tab: z.uuid().optional(),
  });
  const ownerCommand = request.extend({
    scope: z.uuid().optional(),
    target: z.string().max(32768).optional(),
  });
  let uploading = false;
  const createSession = () => {
    const token = randomBytes(32).toString('hex');
    sessions.add(token);
    return token;
  };
  let origin = '';
  const http = createServer(async (req, res) => {
    // A tab names its project in every request. Without one, use the project Hive started with.
    const route = projectRoute(req.url || '/');
    const path = route?.path ?? (req.url || '/');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      web?.contentPolicy ?? "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    // Separate loopback forwards can point at desktops with the same port.
    // Only the signed companion and its static dependencies permit a different
    // local port. An owner session, unlock and every owner route stay pinned.
    let addressOrigin = 'http://' + req.headers.host;
    if (addressOrigin !== origin) {
      const port = Number(/^127\.0\.0\.1:([1-9]\d{3,4})$/.exec(req.headers.host ?? '')?.[1]);
      const companion =
        !route &&
        ((req.method === 'GET' && (path === '/phone' || /^\/assets\/[\w-][\w.-]*$/.test(path))) ||
          (req.method === 'POST' &&
            ['/api/phone/join', '/api/phone/challenge', '/api/phone/request'].includes(path)));
      // A private HTTPS proxy on this computer, such as `tailscale serve`, at the
      // one address the owner entered. It reaches the companion and nothing else.
      const proxied = 'https://' + req.headers.host;
      if (companion && req.headers.host && phones.address() === proxied) addressOrigin = proxied;
      else if (!companion || !(port >= 1024 && port <= 65535)) return send(403, 'Invalid origin');
    }
    if (req.headers.origin !== undefined && req.headers.origin !== addressOrigin)
      return send(403, 'Invalid origin');
    let requested: Workspace | undefined;
    try {
      if (req.method === 'GET' && !path.startsWith('/api/')) {
        if (!web) return send(404, 'This Hive host serves the API only.');
        // `/?project=…` picks the tab's project. The page reads it, not the server.
        return await web.page(path.split('?')[0], opts.webRoot, res, send);
      }
      const session = req.headers.cookie?.match(/(?:^|; )hive=([a-f0-9]{64})(?:;|$)/)?.[1];
      const batchUpload = path === '/api/render-batch/source';
      if (req.method === 'POST' && (batchUpload || path === '/api/render-trial/source')) {
        if (!session || !sessions.has(session)) return send(401, 'Unlock Hive');
        if (req.headers.origin !== origin || req.headers['content-type'] !== 'video/mp4')
          return send(403, 'Invalid upload');
        const bytes = Number(req.headers['content-length']);
        const sizes = req.headers['x-hive-sizes'];
        if (batchUpload && (typeof sizes !== 'string' || !/^[1-9]\d{0,7}(,[1-9]\d{0,7}){0,4}$/.test(sizes)))
          return send(400, 'Choose up to five MP4s.');
        const lengths = batchUpload ? String(sizes).split(',').map(Number) : [bytes];
        if (
          !Number.isSafeInteger(bytes) ||
          lengths.some((n) => n < 1 || n > 10 * 1024 * 1024) ||
          lengths.reduce((a, b) => a + b, 0) !== bytes
        )
          return send(413, 'Choose MP4s up to 10 MiB each.');
        const peer = req.headers['x-hive-peer'];
        if (!batchUpload && (typeof peer !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(peer)))
          return send(400, 'Invalid peer.');
        if (
          !devices ||
          devices.trials.state() ||
          uploading ||
          draining ||
          closed ||
          testing() ||
          (batchUpload && devices.trials.batches.state().record)
        )
          return send(409, 'Wait for the machine to be ready.');
        uploading = true;
        const uploadDeadline = setTimeout(() => req.destroy(), 30_000);
        try {
          const chunks: Buffer[] = [];
          let total = 0;
          for await (const part of req) {
            total += part.length;
            if (total > bytes) return send(413, 'Invalid upload size.');
            chunks.push(part);
          }
          if (total !== bytes || closed || draining || !sessions.has(session))
            return send(409, 'Upload interrupted.');
          const data = Buffer.concat(chunks);
          if (batchUpload) {
            let offset = 0;
            devices.trials.batches.create(
              lengths.map((n) => {
                const start = offset;
                offset += n;
                return data.subarray(start, offset);
              }),
            );
          } else devices.trials.request({ kind: 'send', peer }, data);
          return send(202, true);
        } catch {
          return send(
            409,
            batchUpload
              ? 'Check disk space and wait for active work to finish.'
              : 'Check pairing, sync and available capacity.',
          );
        } finally {
          clearTimeout(uploadDeadline);
          uploading = false;
        }
      }
      // Copies and bundles can be large, so these read their own bodies, with their own limits.
      if (path.startsWith(libraryPrefix)) {
        if (route) return send(404, 'Not found');
        if (!session || !sessions.has(session)) return send(401, 'Unlock Hive');
        if (!library) return send(404, 'Not found');
        if (req.method === 'POST' && (draining || closed)) return send(503, 'Update pending');
        const type = req.headers['content-type'];
        if (
          req.method === 'POST' &&
          (req.headers.origin !== origin ||
            !['application/json', 'application/octet-stream'].includes(type ?? ''))
        )
          return send(403, 'Invalid request');
        const left = new AbortController();
        res.once('close', () => left.abort());
        const reply = await library.respond(
          req.method ?? '',
          path,
          req.method === 'POST'
            ? // Reading can stop early, and the refusal still has to reach the other side.
              { read: req.iterator({ destroyOnReturn: false }), json: type === 'application/json' }
            : undefined,
          left.signal,
        );
        if (!req.complete) req.resume();
        res.writeHead(reply.status, Object.fromEntries(reply.headers));
        await pipeline(reply.body, res).catch(() => res.destroy());
        return;
      }
      let body: unknown;
      if (req.method === 'POST') {
        if (req.headers.origin !== addressOrigin || req.headers['content-type'] !== 'application/json')
          return send(403, 'Invalid request');
        const maxBody =
          web?.packageLimit(path) ??
          (path === '/api/command' && session && sessions.has(session)
            ? 4 * Math.ceil(attachmentBytes / 3) + 200000
            : 160000);
        let size = 0;
        const chunks: Buffer[] = [];
        for await (const part of req) {
          size += part.length;
          if (size > maxBody) return send(413, 'Request too large');
          chunks.push(part);
        }
        try {
          body = JSON.parse(Buffer.concat(chunks).toString());
        } catch {
          return send(400, 'Invalid JSON');
        }
        if (path === '/api/unlock' && opts.secret) {
          if (
            typeof body !== 'string' ||
            Buffer.byteLength(body) !== Buffer.byteLength(opts.secret) ||
            !timingSafeEqual(Buffer.from(body), Buffer.from(opts.secret))
          )
            return send(401, 'Incorrect access key');
          const token = createSession();
          res.setHeader('Set-Cookie', 'hive=' + token + '; HttpOnly; SameSite=Strict; Path=/api');
          return send(200, true);
        }
      }
      // These endpoints always require their own proof, even in an owner tab.
      if (path.startsWith('/api/phone/')) {
        if (route) return send(404, 'Not found');
        if (req.method !== 'POST') return send(405, 'POST only');
        const disconnect = new AbortController();
        res.once('close', () => disconnect.abort());
        return send(200, await phones.remote(path, body, disconnect.signal));
      }
      if (!session || !sessions.has(session)) return send(401, 'Unlock Hive');
      if (path === '/api/host-info' && req.method === 'GET')
        return info ? send(200, { ...info, ...counts() } satisfies HostStatus) : send(404, 'Not found');
      if (path === '/api/placement' && req.method === 'GET') return send(200, capacity());
      if (path === '/api/move' && req.method === 'POST' && !route) {
        const parsed = moveStep.safeParse(body);
        if (!moves || !parsed.success) return send(400, 'Invalid move.');
        if (draining || closed) return send(503, 'Update pending');
        activeMoves++;
        try {
          return send(200, await moves.act(parsed.data));
        } finally {
          if (--activeMoves === 0 && draining) broadcast();
        }
      }
      if (path.startsWith('/api/agents/') && !route) {
        if (!remoteAgents || !info) return send(404, 'Not found');
        if (draining || closed) return send(503, 'Update pending');
        if (path === '/api/agents/out' && req.method === 'GET')
          return send(200, outgoingAgents.parse({ host: info.host, agents: await remoteAgents.outgoing() }));
        const seen = /^\/api\/agents\/visit\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/.exec(path);
        if (seen && req.method === 'GET') return send(200, remoteAgents.status(seen[1], seen[2]));
        if (req.method !== 'POST') return send(405, 'POST only');
        if (path === '/api/agents/visit') {
          const parsed = agentVisit.safeParse(body);
          return parsed.success
            ? send(200, await remoteAgents.visit(parsed.data))
            : send(400, 'Invalid agent.');
        }
        if (path === '/api/agents/visit-stop') {
          const parsed = agentVisitStop.safeParse(body);
          return parsed.success
            ? send(200, remoteAgents.stop(parsed.data.from, parsed.data.agent))
            : send(400, 'Invalid agent.');
        }
        if (path === '/api/agents/update') {
          const parsed = agentUpdate.safeParse(body);
          return parsed.success
            ? send(200, remoteAgents.update(parsed.data.agent, parsed.data.name, parsed.data.progress))
            : send(400, 'Invalid update.');
        }
        return send(404, 'Not found');
      }
      requested = route ? open.get(route.project) : main;
      const target = requested;
      // A tab whose project has closed still needs this list to move on.
      if (path.split('?')[0] === '/api/host-projects' && catalog) {
        if (req.method === 'GET') {
          const tab = route?.project ?? new URL(path, origin).searchParams.get('project');
          return send(200, hostProjects(tab ?? main!.id));
        }
        if (req.method !== 'POST') return send(405, 'Read or change projects.');
        const parsed = hostProjectRequest.safeParse(body);
        if (!parsed.success) return send(400, 'Check the project name, repository or folder.');
        if (draining || closed) return send(409, 'Update pending');
        try {
          if (parsed.data.kind !== 'close') return send(200, await openProject(parsed.data));
          const refusal = await closeProject(parsed.data.id, parsed.data.force);
          return refusal ? send(409, refusal) : send(200, true);
        } catch (error) {
          return send(409, error instanceof CatalogError ? error.message : 'Couldn’t open this project.');
        }
      }
      if (!target) return send(404, 'This project isn’t running.');
      const { cwd, engine, workspaces, projectRuntimes, hardware, workspaceScope, draftKey } = target;
      const { scratchWorkspace, clients, secrets } = target;
      const primary = target === main;
      if (req.method === 'POST' && path === '/api/recovery') {
        const parsed = recoveryRequest.safeParse(body);
        if (!parsed.success || parsed.data.scope !== workspaceScope)
          return send(400, 'Reopen the current project.');
        // This tab can recognize its own browser project after the owner
        // unlocks a restarted service. No previous key or draft is carried
        // across. The tag is never accepted as authorization for a request.
        const continuity =
          opts.secret && parsed.data.tab
            ? createHmac('sha256', opts.secret)
                .update(JSON.stringify(['hive/open-tab/v1', parsed.data.tab, cwd, target.project.db]))
                .digest('base64url')
            : undefined;
        return send(200, {
          continuity,
          key: draftKey.toString('base64'),
          receipts: Object.fromEntries(parsed.data.keys.map((key) => [key, engine.commandResult(key)])),
        });
      }
      if (
        engine.writeFailed &&
        req.method === 'POST' &&
        ([
          '/api/command',
          '/api/secrets',
          '/api/permission',
          '/api/account-drainage',
          '/api/regenerate-title',
          '/api/integration',
          '/api/project-context',
          '/api/specialist',
          '/api/agent-library',
        ].includes(path) ||
          path.startsWith('/api/personal/') ||
          (path === '/api/workspaces' &&
            !(body && typeof body === 'object' && 'kind' in body && body.kind === 'list')) ||
          (path === '/api/task-handoff' &&
            !(body && typeof body === 'object' && 'kind' in body && body.kind === 'stop')))
      )
        return send(503, writeError);
      // For the owner's own terminal on this computer. Pages show names instead.
      if (req.method === 'GET' && path === '/api/folder') return send(200, { cwd });
      // The reply never repeats the request, which can hold a key.
      if (path === '/api/secrets') {
        const result = secrets.request(req.method, body);
        if (engine.writeFailed && req.method === 'POST') return send(503, writeError);
        return send(result.status, result.body);
      }
      if (!primary && (path === '/api/transcription' || (path === '/api/phones' && !catalog)))
        return send(409, 'Open the project Hive started with to use this phone feature.');
      if (path === '/api/phones' && (req.method === 'GET' || req.method === 'POST'))
        return send(200, phones.owner(origin + '/phone', body));
      if (path === '/api/transcription' && req.method === 'POST') return send(200, phones.voice(body));
      if (req.method === 'GET' && path === '/api/usage') return send(200, await usage());
      if (req.method === 'GET' && path.startsWith('/api/chat-image?')) {
        const params = new URL(path, origin).searchParams;
        const thread = engine.list.find((t) => t.id === params.get('thread'));
        if (!thread || thread.retired) return send(404, 'Image unavailable');
        const id = engine.workspaceRoot(thread);
        const root = thread.isolated
          ? workspaces.view(id)?.path
          : thread.scratch
            ? scratchWorkspace && join(cwd, id)
            : cwd;
        const image = root && (await chatImage(root, params.get('path') ?? '').catch(() => undefined));
        if (!image) return send(404, 'Image unavailable');
        res.setHeader('Content-Type', image.type);
        res.end(image.data);
        return;
      }
      if (req.method === 'GET' && /^\/api\/attachments\/[a-f0-9-]{36}$/.test(path)) {
        const file = engine.attachment(path.slice('/api/attachments/'.length));
        if (!file) return send(404, 'Attachment not found');
        const image = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
        if (!image) return send(404, 'Image not found');
        res.setHeader('Content-Type', file.type);
        res.end(file.data);
        return;
      }
      if (req.method === 'POST' && (path === '/api/render-trial' || path === '/api/render-batch')) {
        if (!devices || closed) return send(409, 'Pair two machines first.');
        if (draining && !(body && typeof body === 'object' && 'kind' in body && body.kind === 'stop'))
          return send(409, 'Update pending.');
        try {
          if (path === '/api/render-batch') devices.trials.batches.request(body);
          else devices.trials.request(body);
          return send(202, true);
        } catch {
          return send(409, 'Check pairing, shared folder, machine capacity and trial details.');
        }
      }
      const reportPath = /^\/api\/render-batch\/([0-9a-f-]{36})\/report\.json$/.exec(path);
      if (req.method === 'GET' && reportPath) {
        const record = devices?.trials.batches.state().record;
        if (!record || record.id !== reportPath[1] || !record.items.some((item) => item.result))
          return send(404, 'Report unavailable.');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="Hive-' + record.id.slice(0, 8) + '.json"',
        );
        return send(200, { format: 'Hive video batch v1', ...record });
      }
      const output = /^\/api\/render-trial\/([0-9a-f-]{36})\/(local|remote)\.mp4$/.exec(path);
      const clip = /^\/api\/render-batch\/([0-9a-f-]{36})\/([0-4])\.mp4$/.exec(path);
      if (req.method === 'GET' && (output || clip)) {
        const file = clip
          ? devices?.trials.batches.output(clip[1], Number(clip[2]))
          : devices?.trials.output(output![1], output![2] === 'remote' ? 'remote' : 'local');
        const name = clip
          ? 'clip-' + (Number(clip[2]) + 1) + '-' + clip[1].slice(0, 8)
          : output![2] + '-' + output![1].slice(0, 8);
        if (!file) return send(404, 'Video unavailable.');
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': file.length,
          'Content-Disposition': 'attachment; filename="Hive-' + name + '.mp4"',
        });
        res.end(file);
        return;
      }
      if (req.method === 'GET' && path.split('?')[0] === '/api/changes') {
        const params = new URL(path, origin).searchParams;
        const file = params.get('file') ?? undefined;
        const id = params.get('workspace');
        const target = id === null ? { path: cwd, base: undefined } : workspaces.view(id);
        if (!target) return send(404, 'Workspace unavailable');
        const result = await changes(target.path, file, target.base).catch(() => null);
        return result ? send(200, result) : send(404, 'Preview unavailable');
      }
      if (path.startsWith('/api/personal/')) {
        const section = sections.find((s) => path === '/api/personal/' + s);
        if (!section) return send(404, 'Unknown setting.');
        if (req.method === 'GET') return send(200, engine.readPersonal(section));
        if (req.method === 'POST') return send(200, engine.savePersonal(section, body));
        return send(405, 'Read or save a setting.');
      }
      if (web?.ownerRoute(path))
        return await web.ownerRequest({
          path,
          method: req.method,
          body,
          threads: () => engine.list,
          extensions,
          updating: closed || draining,
          broadcast,
          res,
          send,
        });
      if (path === '/api/agent-library') {
        if (scratchWorkspace) return send(409, 'Open a project to manage agent roles.');
        if (req.method === 'GET') return send(200, engine.agentLibrary);
        if (req.method === 'POST') return send(200, engine.saveAgentLibrary(body));
      }
      if (path === '/api/specialist') {
        if (scratchWorkspace) return send(409, 'Open a project to use a specialist.');
        if (req.method === 'GET') return send(200, engine.specialist);
        if (req.method === 'POST') return send(200, engine.saveSpecialist(body));
      }
      if (req.method === 'GET' && path === '/api/project-context') {
        const overview = await projectOverview(cwd, abort.signal);
        return send(200, { ...engine.projectContext, overview, scratch: !!scratchWorkspace });
      }
      if (req.method === 'POST' && path === '/api/project-context') {
        const parsed = contextSettings.safeParse(body);
        if (!parsed.success) return send(400, 'Check the note length and remove any credentials.');
        return send(200, engine.saveProjectContext(parsed.data));
      }
      if (req.method === 'POST' && path === '/api/machine-limits') {
        if (draining || closed) return send(409, 'Update pending');
        const result = controls.save(body);
        if (result === 'invalid') return send(400, 'Check your machine limits.');
        if (result === 'stale') return send(409, 'Machine limits changed. Review the current settings.');
        if (result === 'storage') return send(503, 'Could not save machine limits.');
        devices?.publish();
        broadcast();
        return send(200, true);
      }
      if (req.method === 'POST' && path === '/api/peer-wake') {
        if (draining || closed || !devices?.wol) return send(409, 'Wake-on-LAN is unavailable.');
        const id = z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
        const action = z
          .union([
            z.strictObject({ kind: z.literal('set'), id, mac: z.string().trim().max(17) }),
            z.strictObject({ kind: z.enum(['forget', 'wake']), id }),
          ])
          .safeParse(body);
        if (!action.success) return send(400, 'Check the computer and MAC address.');
        const req = action.data;
        try {
          if (req.kind === 'set') devices.wol.set(req.id, req.mac);
          else if (req.kind === 'forget') devices.wol.forget(req.id);
          else await devices.wol.wake(req.id);
          broadcast();
          return send(200, true);
        } catch (error) {
          const msg = error instanceof Error ? error.message : '';
          return send(
            409,
            /^(Choose a trusted|Enter a valid unicast|A wake request|Set up Wake-on-LAN|Wait a minute|Wake-on-LAN requires|Could not send the wake)/.test(
              msg,
            )
              ? msg
              : 'Wake-on-LAN is unavailable.',
          );
        }
      }
      if (req.method === 'POST' && path === '/api/concurrency') {
        if (draining || closed) return send(409, 'Update pending');
        const parsed = concurrencySettings.safeParse(body);
        if (!parsed.success || (limitLocked && parsed.data.limit !== limit))
          return send(400, 'Check the simultaneous turn limit.');
        const next = { ...parsed.data, limit: limitLocked ? concurrency.limit : parsed.data.limit };
        if (concurrencyFile) writeFileSync(concurrencyFile, JSON.stringify(next), { mode: 0o600 });
        concurrency = next;
        limit = parsed.data.limit;
        gate.setLimit(limit);
        tick();
        broadcast();
        return send(200, true);
      }
      if (req.method === 'POST' && path === '/api/coordination') {
        if (draining || closed) return send(409, 'Update pending');
        const parsed = coordinationSettings.safeParse(body);
        if (!parsed.success) return send(400, 'Choose how new threads work together.');
        if (coordinationFile) writeFileSync(coordinationFile, JSON.stringify(parsed.data), { mode: 0o600 });
        coordination = parsed.data;
        broadcast();
        return send(200, true);
      }
      if (req.method === 'GET' && path.split('?')[0] === '/api/board') {
        // Titles, states and changed filenames for every active thread here.
        const thread = new URL(path, origin).searchParams.get('thread') ?? undefined;
        if (thread !== undefined && !/^[0-9a-f-]{36}$/.test(thread)) return send(400, 'Unknown thread.');
        return send(200, await engine.board(thread, abort.signal));
      }
      if (req.method === 'POST' && path === '/api/regenerate-title') {
        const parsed = z.strictObject({ id: z.uuid() }).safeParse(body);
        if (!parsed.success) return send(400, 'Choose a thread.');
        if (draining || closed) return send(409, 'Update pending');
        return send(200, await regenerateTitle(engine, parsed.data.id));
      }
      if (req.method === 'POST' && path === '/api/auto-titles') {
        if (typeof body !== 'boolean') return send(400, 'Choose whether to generate thread titles.');
        if (titlePreference) writeFileSync(titlePreference, body ? 'on' : 'off', { mode: 0o600 });
        autoTitles = body;
        broadcast();
        return send(200, true);
      }
      if (req.method === 'POST' && path === '/api/auto-settle') {
        if (draining || closed) return send(409, 'Update pending');
        const parsed = autoSettleSettings.safeParse(body);
        if (!parsed.success) return send(400, 'Choose when to settle finished threads.');
        const { enabled, minutes } = parsed.data;
        const next = { since: enabled ? (autoSettle.since ?? Date.now()) : null, minutes };
        if (settleFile) writeFileSync(settleFile, JSON.stringify(next), { mode: 0o600 });
        autoSettle = next;
        broadcast();
        return send(200, true);
      }
      if (req.method === 'POST' && path === '/api/account-drainage') {
        if (draining || closed) return send(409, 'Update pending');
        const result = drainage.save(body);
        if (result === 'invalid') return send(400, 'Choose the order to use accounts.');
        if (result === 'stale') return send(409, 'The accounts changed. Review the order before saving.');
        if (result === 'storage') return send(503, 'Could not save account preferences.');
        broadcast();
        return send(200, true);
      }
      if (req.method === 'POST' && path === '/api/permission') {
        const parsed = permissionChange.safeParse(body);
        if (!parsed.success) return send(400, 'Choose a permission mode.');
        const next = parsed.data;
        if (typeof next !== 'string') await engine.setTurnPermission(next.thread, next.turn, next.mode);
        const mode = typeof next === 'string' ? next : next.mode;
        if (preference) writeFileSync(preference, mode, { mode: 0o600 });
        permission = mode;
        broadcast();
        return send(200, true);
      }
      if (req.method === 'POST' && path === '/api/integration') {
        if (draining || closed) return send(409, 'Update pending');
        try {
          return send(200, await workspaces.integration(body, session));
        } catch {
          return send(
            409,
            'Review unavailable. Check that workspaces are idle and only contain supported text changes, then preview again.',
          );
        }
      }
      if (req.method === 'POST' && path === '/api/overlaps') {
        if (draining || closed) return send(409, 'Update pending');
        if (typeof body !== 'string') return send(400, 'Choose an isolated workspace.');
        try {
          return send(200, await workspaces.compare(body));
        } catch {
          return send(
            409,
            'Workspace comparison unavailable. Wait for other workspace operations to finish.',
          );
        }
      }
      // Keep storage inspection available while a failed update drains.
      if (req.method === 'POST' && path === '/api/storage') {
        if ((draining && !engine.writeFailed) || closed) return send(409, 'Update pending');
        try {
          return send(200, await workspaces.storage(body));
        } catch {
          return send(409, 'Storage unavailable. Refresh and try again.');
        }
      }
      if (req.method === 'POST' && path === '/api/workspaces') {
        if ((draining && !engine.writeFailed) || closed) return send(409, 'Update pending');
        try {
          return send(200, await workspaces.request(body, session));
        } catch {
          return send(409, 'Workspace action unavailable. Refresh and preview before cleanup.');
        }
      }
      if (req.method === 'POST' && path === '/api/task-handoff') {
        const requestedScope = req.headers['x-hive-workspace'];
        if (requestedScope !== undefined && requestedScope !== workspaceScope)
          return send(409, 'This project changed. Reopen the current workspace.');
        if (
          !devices ||
          !primary ||
          closed ||
          (draining && !(body && typeof body === 'object' && 'kind' in body && body.kind === 'stop'))
        )
          return send(409, 'Machine handoff unavailable.');
        try {
          if (body && typeof body === 'object' && 'kind' in body && body.kind === 'allow') {
            if (
              !('provider' in body) ||
              (body.provider !== 'demo' &&
                !profiles
                  .list()
                  .some(
                    (a) =>
                      a.connected &&
                      a.provider === body.provider &&
                      'accountId' in body &&
                      a.id === body.accountId,
                  ))
            )
              return send(409, 'Choose a connected worker account.');
          }
          return send(200, await devices.tasks.request(body));
        } catch (e) {
          const msg = e instanceof Error ? e.message : '';
          return send(
            409,
            /^(?:Open the same clean Git revision|Check the grant|Check that both computers|Another handoff|Task changed|Placement changed|Review the previous task|Wait for active handoffs|The task changed|Cannot verify the project task ledger|The original reply is unavailable|The Swarm round changed|The isolated lead|This round cannot accept)/.test(
              msg,
            )
              ? msg
              : 'Check the paired computer, clean project, account and hardware.',
          );
        }
      }
      if (req.method === 'POST' && path === '/api/snippet') {
        if (!devices || draining || closed) return send(409, 'Review unavailable.');
        try {
          return send(200, devices.snippets.request(body));
        } catch {
          return send(409, 'Check the pairing, shared folder, machine capacity and input.');
        }
      }
      if (req.method === 'POST' && path === '/api/pairing') {
        if (!devices) return send(503, 'Machine pairing unavailable.');
        if (draining) return send(409, 'Update pending');
        try {
          return send(200, devices.request(body));
        } catch {
          return send(409, 'Could not complete this pairing step.');
        }
      }
      if (req.method === 'POST' && path === '/api/accounts') {
        try {
          return send(
            200,
            await profiles.request(body, (id) =>
              [...open.values()].some((w) => w.engine.list.some((t) => t.accountId === id && !!t.active)),
            ),
          );
        } catch (error) {
          if (error instanceof AccountNameError) return send(409, error.message);
          return send(
            409,
            'Could not complete this step. Check that the CLI is installed and sign-in is complete.',
          );
        }
      }
      if (req.method === 'POST' && path === '/api/runtimes') {
        if (body === 'cancel') {
          runtimes.cancel();
          projectRuntimes.cancel();
          return send(200, true);
        }
        const project = body === 'check-trusted-project';
        if (body !== 'start' && !project) return send(400, 'Unknown check.');
        if (project && scratchWorkspace)
          return send(409, 'Open a trusted project to check its Python environment.');
        const block = benchmarkBlock() ?? gate.evaluate(host, 0);
        if (block) return send(409, block);
        if (inventoryStatus !== 'ready' || devices?.tasks.busy() || uploading)
          return send(409, 'Wait for hardware discovery or paired work to finish.');
        const { local, cards } = hardware();
        if (local.onBattery) return send(409, 'Connect this computer to power before testing.');
        if (local.gpuBusy || cards.some((c) => c && (c.utilization >= 0.9 || c.freeBytes < 256 * 1024 ** 2)))
          return send(409, 'Wait for GPU capacity before testing.');
        if (project ? !projectRuntimes.start(specs) : !runtimes.start(specs))
          return send(
            409,
            project ? 'Check for a local .venv and a supported GPU.' : 'No supported GPU inventory.',
          );
        return send(202, true);
      }
      if (req.method === 'POST' && path === '/api/render') {
        if (closed) return send(409, 'Service stopped.');
        if (body === 'cancel') {
          render.cancel();
          return send(200, true);
        }
        if (body === 'clear') return render.clear() ? send(200, true) : send(409, 'Stop the test first.');
        if (body !== 'start') return send(400, 'Unknown benchmark action.');
        const block = benchmarkBlock() ?? gate.evaluate(host, 0);
        if (block || !render.start()) return send(409, block ?? 'A test is running.');
        return send(202, true);
      }
      if (req.method === 'POST' && path === '/api/encoder') {
        if (draining) return send(409, 'Update pending');
        if (testing()) return send(409, 'Already testing');
        const block = gate.evaluate(host, 0);
        if (block || liveCount() > 0) return send(409, block ?? 'Wait for active turns to finish.');
        encoder = 'testing';
        broadcast();
        void probeEncoders(abort.signal).then((result) => {
          encoder = result;
          if (!closed) broadcast();
        });
        return send(202, true);
      }
      if (req.method === 'POST' && path === '/api/inventory') {
        if (runtimes.busy() || checkingProject()) return send(409, 'Finish the GPU check first.');
        if (inventoryStatus !== 'collecting') void refresh();
        return send(202, true);
      }
      if (req.method === 'GET' && path === '/api/state') {
        const { since, history, include } = historyRequest(
          workspaceScope,
          engine.revision,
          req.headers[historyHeader],
          req.headers[focusHeader],
          engine.list,
        );
        const uncertain = (primary && devices?.tasks.uncertainTasks()) || [];
        const held = new Set(uncertain.map((r) => r.worker));
        const machines = pool.machines().map((machine) => {
          if (!held.has(machine.id) || !machine.activity?.taskGrant) return machine;
          const activity = { ...machine.activity };
          delete activity.taskGrant;
          return { ...machine, activity };
        });
        return send(200, {
          revision: engine.revision,
          service: {
            live: engine.liveCount,
            ...(engine.writeFailed && { writeFailed: true }),
            update: updateStatus(),
          },
          ...(catalog && { hostProjectId: target.id }),
          ...(!primary && { secondaryProject: true }),
          workspaceScope,
          history,
          extensions: extensions?.snapshot(
            host,
            liveCount(),
            engine.writeFailed || draining || testing() || !!activity().state.paused,
          ),
          usage: engine.usage,
          machines,
          ...(devices?.wol && {
            wakeConfigured: devices.wol.configuredInPool(machines),
          }),
          hardware: hardware(),
          handoff:
            primary && devices && (devices.synced() || devices.tasks.state() || uncertain.length)
              ? {
                  deviceId: devices.deviceId,
                  state: devices.tasks.state(),
                  ...(uncertain.length && { uncertain }),
                  receiptOnly: devices.tasks.receiptOnly(),
                  placement: devices.tasks.previewPlacement(machines),
                }
              : undefined,
          host,
          encoder,
          render: render.state(benchmarkBlock()),
          trial: devices?.trials.state(),
          batch: devices?.trials.batches.state(),
          trialReady: !!devices?.synced(),
          specs,
          inventoryStatus,
          threads: engine.snapshotThreads(since, include),
          limit,
          limitLocked,
          sharedTurns: concurrency.shared,
          coordination: { ...coordination, isolation: workspaces.isolation },
          machine: hostname(),
          project: cwd,
          personal: engine.personalInfo,
          scratchWorkspace: !!scratchWorkspace,
          permission,
          autoTitles,
          autoSettle: { enabled: autoSettle.since !== null, minutes: autoSettle.minutes },
          drainage: drainage.read(),
          installed: available,
          accounts: profiles.list(),
          checkingAccounts: profiles.checking,
          desktopLogin: !!opts.desktopLogin,
          available: available.filter(
            (p) => p === 'demo' || profiles.list().some((a) => a.provider === p && a.connected),
          ),
        });
      }
      if (req.method === 'GET' && path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
        clients.add(res);
        res.write('data: ' + engine.revision + '\n\n');
        res.once('close', () => clients.delete(res));
        return;
      }
      if (req.method === 'POST' && path === '/api/command') {
        const parsed = ownerCommand.safeParse(body);
        if (!parsed.success) return send(400, 'Check your prompt, model name and schedule.');
        const { scope, target: draft, key } = parsed.data;
        if (scope !== undefined && scope !== workspaceScope)
          return send(409, 'This project changed. Reopen the current workspace.');
        const next = parsed.data.command;
        // A new thread that does not say where to work gets its own worktree
        // when the project can provide one. `isolated: false` keeps it shared.
        // The default travels beside the command, not inside it: the engine
        // fingerprints what the client sent, so a retry still matches after
        // the setting or the project's Git support changed. Git is asked only
        // when the answer can matter.
        const isolated = isolatesByDefault(next, coordination, true) && (await workspaces.isolable());
        // A retry for a committed command must still return the original
        // receipt, even when its destination has changed in the meantime.
        if (draft !== undefined && engine.commandResult(key) === null) {
          const thread = 'id' in next ? engine.list.find((t) => t.id === next.id) : undefined;
          if (next.kind === 'configure' || next.kind === 'resume') {
            if (!thread || accountTarget(thread) !== draft)
              return send(409, 'The account or queued work changed. Review the thread before switching.');
          } else {
            const visible = thread?.reviewers ? { ...thread, reviewers: visibleReviewers(thread) } : thread;
            const recipients =
              next.kind === 'broadcast' ? new Map(engine.list.map((t) => [t.id, t])) : undefined;
            if (draftTarget(visible, permission, recipients) !== draft)
              return send(409, 'The account, team or permissions changed. Review the draft before sending.');
          }
        }
        const id = engine.command(parsed.data.key, next, { isolated });
        return send(200, id);
      }
      return send(404, 'Not found');
    } catch (err) {
      if (err instanceof PhoneFault) return send(err.status, err.message);
      if (requested?.engine.writeFailed) return send(503, writeError);
      send(
        err instanceof Conflict ? 409 : 500,
        err instanceof Conflict ? err.message : 'Operation failed. Check service health.',
      );
    }
  });
  // A checkpoint of a large project can take longer than Node's five minutes on a slow line.
  http.requestTimeout = 60 * 60000;
  try {
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(opts.port, '127.0.0.1', resolve);
    });
  } catch (e) {
    await devices?.close();
    await useMonitor.close();
    await phones.close();
    pool.close();
    await render.close();
    await closeWorkspaces();
    moves?.close();
    await library?.close();
    extensions?.close();
    globalMemory?.close();
    throw e;
  }
  const address = http.address();
  if (!address || typeof address === 'string') throw Error('Invalid address');
  origin = 'http://127.0.0.1:' + address.port;
  const refresh = async () => {
    runtimes.reset();
    for (const w of open.values()) w.projectRuntimes.reset();
    inventoryStatus = 'collecting';
    broadcast();
    try {
      const found = await (opts.discover ?? inventory)();
      await monitor.refresh(found, true);
      specs = found;
      inventoryAt = Date.now();
      inventoryStatus = 'ready';
      host.gpu = specs.graphicsStatus === 'detected' || Boolean(host.gpuEvidence);
    } catch {
      inventoryStatus = 'unavailable';
      specs = null;
    }
    if (!closed) broadcast();
  };
  // A supplied discovery function represents an offline fixture. It can inject
  // its own power sampler without running native inventory commands.
  const refreshUse = () => {
    if (opts.sampleUse || !opts.discover) void useMonitor.refresh();
  };
  refreshUse();
  void refresh();
  void profiles.start();
  if (catalog) {
    // Save the starting project, then bring back the ones that were running.
    // One that can't open must not keep the others from working.
    if (!opts.scratchWorkspace) await openProject({ kind: 'folder', path: cwd }).catch(() => {});
    for (const { id, open: wanted } of catalog.list())
      if (wanted && !open.has(id)) await openProject({ kind: 'open', id }).catch(() => {});
  }
  const timer = setInterval(tick, 300);
  const collect = () => {
    if (closed || draining || testing()) return;
    for (const { engine, workspaces } of open.values())
      if (!engine.writeFailed && engine.liveCount === 0)
        void workspaces.sweep().catch(() => {
          /* Preserve uncertain resources for inspection. */
        });
  };
  const firstSweep = setTimeout(collect, 30000);
  const maintenance = setInterval(collect, 3600000);
  const meter = setInterval(() => {
    try {
      host = readHost();
      refreshUse();
      void monitor.refresh(specs);
      if (specs?.graphicsStatus === 'detected') host.gpu = true;
      gate.evaluate(host, 0);
    } catch {
      /* admission blocks stale samples */
    }
    broadcast();
  }, 3000);
  return {
    origin,
    createSession,
    get storageFailureSignal() {
      return storageFailure.signal;
    },
    /** Who this host is to the owner's other computers. */
    info,
    counts,
    capacity,
    threads: () => engine.list,
    /** Chats on the owner's other computers, as GET /api/host-projects lists them. */
    copiedThreads: () => library?.threads() ?? [],
    /** Shared chats: `side` for the sync, and who may run a chat. Absent without a private home. */
    library,
    async chooseProject(accountId: string, prompt: string, cancel: AbortSignal) {
      const account = profiles.list().find((a) => a.id === accountId && a.connected && !a.mismatch);
      if (!account || engine.writeFailed || draining || testing() || gate.evaluate(host, liveCount()))
        throw Error('Project search unavailable');
      return ask(engine, { provider: account.provider, id: account.id }, prompt, cancel);
    },
    /** Move an idle thread and its team to another saved project. Returns why it can't, or null. */
    async moveThread(id: string, target: Project): Promise<string | null> {
      if (engine.writeFailed) return writeError;
      if (closed || draining) return 'Update pending';
      if (target.cwd === cwd || target.scratchWorkspace) return 'Choose another project.';
      try {
        const thread = engine.list.find((t) => t.id === id);
        const blocker = engine.moveBlocker(id);
        if (!thread || blocker) return blocker;
        const there = await destinationWorktrees(opts.accountRoot, target.cwd, id);
        if (there.used)
          return 'This thread already had a worktree in that project. Start a new thread there.';
        return await workspaces.release(id, () => {
          // Git checks can yield. Recheck immediately before writing so a
          // concurrently opened engine never keeps a stale copy of this DB.
          if ([...open.values()].some((w) => w.project.db === target.db || w.cwd === target.cwd))
            throw new Conflict('Close the destination project before moving this thread.');
          engine.moveThread(id, {
            db: target.db,
            from: opts.scratchWorkspace ? 'Scratch' : basename(cwd),
            to: basename(target.cwd),
            isolated: thread.provider !== 'demo' && coordination.isolate && there.supported,
          });
        });
      } catch (error) {
        if (engine.writeFailed) return writeError;
        if (error instanceof Conflict) return error.message;
        return 'Couldn’t move this thread. Check that both project folders are available and try again.';
      }
    },
    recentRepositories(accountId?: string) {
      const account = profiles.list().find((a) => a.id === accountId && a.connected && !a.mismatch);
      if (!account || !engine.projectContext.enabled) return [];
      return recentRepositories(engine.list, { provider: account.provider, accountId }, Date.now());
    },
    setDraining(value: boolean) {
      if (value) {
        runtimes.cancel();
        for (const w of open.values()) w.projectRuntimes.cancel();
        if (devices?.tasks.state()?.phase !== 'running') devices?.tasks.cancel();
        devices?.snippets.reset();
        devices?.trials.cancel();
      }
      draining = value;
      if (value) phones.stopVoice();
      for (const w of open.values()) w.engine.setDraining(value);
      broadcast();
    },
    readyToRestart,
    hasWork: () =>
      testing() ||
      activeMoves > 0 ||
      !!library?.writing() ||
      !!devices?.tasks.busy() ||
      !!devices?.snippets.busy() ||
      [...open.values()].some((w) => w.hasWork()),
    /** Save unfinished turns and stop. The next start resumes them, as after a desktop update. */
    async suspend() {
      this.setDraining(true);
      // A worktree being prepared needs a moment to settle, but a reboot can
      // allow as little as five seconds in total. Saving comes first.
      for (const until = Date.now() + 1000; !readyToRestart() && Date.now() < until;) await delay(50);
      await this.close('suspend');
    },
    async close(reason?: 'update' | 'suspend') {
      // A desktop update can still be cancelled. Refuse a failed host or
      // propagate a failed desktop checkpoint before closing any service.
      if (reason === 'update') {
        if (storageFailure.signal.aborted) throw Error(writeError);
        if (!readyToRestart()) throw Error('Host busy');
        const restore: (() => void)[] = [];
        try {
          for (const w of open.values()) restore.push(w.engine.checkpointForUpdate());
        } catch (error) {
          for (const undo of restore.reverse()) {
            try {
              undo();
            } catch {
              // The engine has halted that project. Still restore the others.
            }
          }
          broadcast();
          throw error;
        }
      }
      devices?.tasks.cancel();
      // A service stop is unavoidable. Save each healthy project even if a
      // different database failed before or during shutdown. Only the failed
      // project's turns should come back as interrupted.
      function checkpoint(project: Engine) {
        if (reason !== 'suspend' || !project.readyToRestart) return;
        try {
          return project.closeForUpdate();
        } catch {
          return;
        }
      }
      const stopping = checkpoint(engine) ?? engine.close();
      const others = [...open.values()].flatMap((w) => (w === main ? [] : w.close(checkpoint(w.engine))));
      closed = true;
      abort.abort();
      await phones.close();
      profiles.close();
      const closingDevices = devices?.close();
      pool.close();
      clearInterval(timer);
      clearInterval(meter);
      clearTimeout(firstSweep);
      clearInterval(maintenance);
      const done = new Promise<void>((resolve) => http.close(() => resolve()));
      http.closeAllConnections();
      await Promise.all([
        done,
        main?.close(stopping),
        ...others,
        render.close(),
        runtimes.close(),
        useMonitor.close(),
        closingDevices,
      ]);
      moves?.close();
      await library?.close();
      extensions?.close();
      globalMemory?.close();
      open.clear();
    },
  };
}

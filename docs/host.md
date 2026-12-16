# Host sampling, admission, process control and placement

[Technical design](architecture.md)

`packages/worker` measures machine resources and evaluates the hardware needed by a task. The [task hardware guide](task-hardware.md) covers project checks, incoming work and authorized routing. The render example below has its own policy.

| File | What it does |
| --- | --- |
| `host.ts` | `sampleHost`, `hostReport`, `syntheticSample` |
| `inventory.ts` | System details, processor topology, memory, graphics adapters and Windows battery status |
| `machine-use.ts` | Time-limited battery samples on Windows, macOS and Linux |
| `gpu-load.ts`, `compute-fit.ts` | Live NVIDIA headroom and per-card CPU or GPU selection |
| `task-compute.ts`, `project-runtime.ts` | Execution intent and opt-in project interpreter checks |
| `peer-wake.ts` | One owner-requested LAN wake for a trusted machine |
| `encoder.ts` | Optional FFmpeg test using twelve generated frames |
| `admission.ts` | `admission`, `AdmissionGate`, `DEFAULT_ADMISSION_POLICY` |
| `process.ts` | `spawnManaged`, `ManagedSet`, `groupUsage` |
| `placement.ts` | `placeRender`, `PROFILES`, `syntheticCandidate` |

Run the scoped checks with `pnpm exec tsx --test --test-concurrency=2 tests/worker.test.ts tests/inventory.test.ts tests/encoder.test.ts`.

## API-only package

Use this build for an unattended host running existing schedules or serving a pre-paired native companion. On your development machine, run `pnpm install --frozen-lockfile`, then `pnpm package:host`. Copy the entire `release/Hive-host` directory to the target. Keep the service, Hive license, third-party notices and component inventory together. No checkout, package install, client assets or desktop runtime are needed there.

Run `node host.mjs` from that directory with the same [Node version, project and home settings](../README.md) as the regular service. Install any provider tools you use separately. Keep the service on loopback. The owner API still requires the private access key, and companion requests still require pairing. Stop with Ctrl+C.

The workspace, Arcade, extension library and browser companion are absent. To set up schedules, pair a device or change settings through a browser, stop the host and start the regular web build with the same private home and project. Only one process can use a home at a time. Switching back leaves the extension registry untouched.

Run `pnpm exec tsx tests/host-package.ts` after packaging to test the copied files with a disposable home and the demo provider.

## Sampling

`sampleHost(cwd)` is synchronous and cheap: a few procfs reads and one `statfs`, no subprocesses. Call it on each scheduler tick.

| Field | Source | Caveat |
| --- | --- | --- |
| `sampledAt` | `Date.now()` | Admission rejects samples older than 30 s |
| `cpuPercent`, `cpuSource` | Change in whole-machine CPU times since the previous call (`delta`) | The first call, and calls under 50 ms apart, fall back to the 1-minute load average over core count (`loadavg`), which is coarse |
| `memoryAvailable`, `memoryTotal` | Linux `MemAvailable` | Elsewhere it is free memory only, which understates what is available |
| `swapTotal`, `swapFree` | `/proc/meminfo` | Zero off Linux |
| `diskAvailable`, `diskTotal` | `statfs` on `cwd` | Space available to this user on that one filesystem |
| `memoryPressure10`, `ioPressure10` | Linux PSI, "some avg10" | `null` where the kernel does not expose PSI |
| `gpu`, `gpuEvidence` | A device node or driver file, cached | Presence only. It does not prove acceleration works |
| `errors` | | Measurements that failed. A failed disk read gives `diskTotal: 0`, which admission blocks |

All sizes are bytes. CPU and memory figures include other applications on the machine.

`hostReport(cwd)` is the slower, read-only report for the CLI. It takes two samples 250 ms apart for a real CPU figure, then adds the cgroup v2 state, battery, `nvidia-smi` and FFmpeg probes (3 s cap each, no shell), and a list of what this host cannot measure. It writes nothing and changes no configuration.

The service refreshes load every three seconds. Slower device discovery runs at startup and on request. On Windows this uses PowerShell and CIM with a 7.5 second timeout. NVIDIA tools can supply dedicated memory. Missing values remain unknown. On Linux, PCI addresses can reconcile adapter names across discovery tools and stay local. Separate samplers check GPU load roughly every 12 seconds and power every 30 seconds. Load expires after 20 seconds and charge readings after 75 seconds. Electron supplies current power and idle state at admission. A configured idle rule withholds offers without this signal. Idle duration and exact charge stay on the computer. Network throughput and per-device I/O remain outside this sample.

In Machine activity, **Test H.264 encoding** checks an idle machine with FFmpeg. A listed encoder must finish twelve generated frames for Hive to report success. This result establishes local codec support only. It does not predict render speed or authorize remote work.

## Admission

`admission(sample, active, limit, policy?, now?)` returns the reason a new job must wait, or `null`. It only declines new work. It never stops or signals a process.

Checks run in this order: job limit, sample age, memory headroom, memory stalls, disk headroom, I/O stalls, CPU.

| Default | Value |
| --- | --- |
| Maximum sample age | 30 s |
| Memory headroom | the larger of 10% of total and 1 GiB |
| Disk headroom | the larger of 5% of total and 2 GiB |
| CPU ceiling | 90% |
| Memory and I/O stall ceilings | 20% and 40% of the last 10 s |

`reserveMemoryBytes` and `reserveDiskBytes` add the new job's expected demand on top of the headroom. A stale, missing or non-finite measurement blocks: unknown is never treated as healthy.

`AdmissionGate` adds memory. After any pressure block it stays closed until it has seen three distinct clear samples spanning 15 s (both configurable), and a relapse restarts the count. Reaching the job limit is not pressure and needs no recovery. Feed it every sample, even when nothing is queued, so it can observe recovery.

At or above the CPU ceiling, **Start anyway** lets the selected message run despite the load. This can slow other work. During recovery the button skips the remaining wait. A click during recovery still respects a new CPU spike. Both overrides apply to one local dispatch attempt and leave the machine’s recovery window intact for other work. It also passes a full simultaneous-turn limit. Stale or unavailable readings, memory and disk pressure, stalls and hardware requirements still block the attempt, and blocked messages retry normally.

## Heavy tasks

Under **Settings → Machines → Heavy tasks**, choose **Auto** or use **−** and **+** to set how many demanding turns can run together. Hive saves the choice on this machine. A smaller limit applies to future starts and leaves current work alone. Return to **Auto** to clear a manual override.

Auto budgets one task per four logical processors and per 8 GiB of installed memory. It takes the smaller whole number, with at least one slot, and leaves one simultaneous turn for other work when possible. For example, 12 logical processors, 32 GiB and eight simultaneous turns yield three heavy slots. A manual setting can use the full simultaneous turn limit. Both modes require 1 GiB of available memory per active or proposed heavy turn beyond the usual protected headroom. This margin covers possible growth between samples. A pressure gate or unavailable hardware can still delay work.

The service checks live requests, Swarm focus labels and lead assignments for builds, test runs, simulations, graphics, training and similar tasks. GPU assignments always count and still share one GPU slot. A generated brief can increase the cost estimate without changing the user’s device selection. A team message requesting heavy work queues separately for each writable recipient. A read-only summary of independent worktrees requires only an ordinary turn.

Waiting leads and queued tasks hold no execution slot. A running task retains its slot through approvals and cancellation until the adapter returns. A paired worker uses the same checks and refuses a task that cannot start immediately. The sender holds no local execution slot. **Start now** and **Zerg** change ordering only.

These estimates use the request text. They can miss tool calls a model decides to make later or count a simple task as expensive. They cover Hive-managed turns in the active service. Other applications and provider-native agents affect the host measurements.

Limits are advisory. Nothing here enforces a memory or CPU cap on a running job. `hostReport` shows whether cgroup v2 is present and looks delegated, but creating bounded groups is untested, so jobs that need hard isolation should be declined.

## Managed process trees

`spawnManaged(command, args, options)` starts a job as the leader of its own process group and returns `{ pid, child, done, cancel }`. No shell is involved.

- **Cancel** sends `SIGTERM` to the group, waits `graceMs` (3 s), then sends `SIGKILL` and waits up to `killWaitMs` (2 s). `timeoutMs` and an `AbortSignal` do the same. `cancel` is idempotent.
- **Leader exit** with descendants still running stops them the same way, unless `keepOrphans` is set.
- **`done`** always resolves, including when the command cannot start (`error` is set).
- `ManagedSet` tracks running jobs and `cancelAll()` stops them at shutdown.

What keeps it from touching other processes:

- It signals only the group it created, by that group's id, and never id 0 or 1.
- Once the group is confirmed empty it is never signalled again, so a recycled id cannot be hit.
- A group it is not permitted to signal is left alone.

What the outcome does and does not claim:

- `groupGone: true` means no process was left in the group. `false` means that could not be confirmed, not that something is known to be running.
- A descendant that calls `setsid` or `setpgid` leaves the group and is not stopped or counted. Preventing that needs cgroups.
- On Windows only the direct child is stopped (`containment: 'single-process'`).

`groupUsage(pgid)` lists a group's members and resident memory from Linux procfs. It reads one small file per process on the host, so use it for periodic accounting, not on every tick. It assumes 4 KiB pages.

## Render placement

`placeRender(job, hosts, profile)` is a pure function. The caller supplies each candidate's state, link speeds and render history. It reserves nothing and moves nothing.

**Step 1: eliminate.** A host is ruled out, with a stated reason, when it is untrusted, not permitted to receive the assets, unreachable, reporting stale capabilities, missing a required capability, short of working disk, or refusing admission. It is also ruled out when a number needed for the estimate is unknown: no measured render time, or no link speed for bytes that must move. A job that needs a GPU accepts only hosts where acceleration was verified by a test encode.

**Step 2: estimate.**

    predicted = queue wait + wake and setup + missing input transfer
              + processing + output return + verification

Inputs already on the host are not counted as transfer. Uncertainty is the spread of past runs, plus 15% of transfer time on a measured link (50% on an assumed one), plus 25% of queue wait. With fewer than three past runs the processing uncertainty is widened to at least half the estimate. These percentages are starting values, not measurements. Tune them against M5 field data.

**Step 3: choose.**

- The shortest predicted time wins, except that a remote host must beat this machine by more than `uncertaintyWeight × (both uncertainties) + localMarginMs`. Otherwise the job stays local and no data moves.
- A job that is already running (`currentHostId`) moves only if the gain exceeds the uncertainty plus `switchCostMs`. Pass the time remaining as that host's processing estimate.
- `pinnedHostId` restricts the job to one host and overrides profile preferences (battery, interactive use, gaming, quiet hours, wake, local-only). It does not override trust, asset permission, compatibility, disk or admission.

| Profile | Remote | Wake | Interactive remote hosts | Battery | Uncertainty weight | Local margin |
| --- | --- | --- | --- | --- | --- | --- |
| `balanced` (default) | yes | no | no | 50% or more | 1 | 5 s |
| `fastest` | yes | yes | yes | 20% or more | 0.5 | 0 |
| `quiet` | yes | no | no | mains only | 1.5 | 10 s |
| `local-only` | no | no | no | any | 1 | 0 |

Remote hosts that are gaming or in quiet hours are excluded in every profile. `quiet` also keeps this machine free while it is in interactive use.

The result carries `chosen`, `decision`, per-host `estimates` with the full breakdown, `rejected` hosts with reasons, `moves` (bytes out and back), and an `explanation` written for the user. When nothing qualifies, `chosen` is `null` and `recovery` lists what the user can do, such as verifying an unverified GPU, benchmarking a sample or allowing a CPU render.

The caller must reserve the chosen host before transferring data, and call `placeRender` again if that host's admission fails.

## Status

Written for M0 and M5 without running the tests: the parent runs them. Still to do: verified GPU acceleration (a test encode per renderer), link-speed measurement, interactive-use detection, enforced cgroup limits, and tuning the uncertainty percentages from real runs.

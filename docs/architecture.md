# Technical design

[README](../README.md) · [Product behavior](product.md) · [Verification](verification.md)

This is a proposed starting design. Validate the provider, process and operating-system assumptions in M0. Record consequential changes as short decision notes with the evidence and migration cost.

## Execution boundaries

One TypeScript service per machine owns its providers, credentials, filesystem, terminals, jobs, schedules and local state. Begin as a modular Node.js application with isolated subprocesses for providers and workloads. Use a pnpm workspace, strict TypeScript, versioned runtime-validated contracts, SQLite with migrations, and authenticated RPC with a resumable event stream. Start with a browser UI on loopback. Add React and Vite for web, Electron for desktop and React Native with Expo for mobile. Use Three.js for the optional game if the device budget allows.

| Proposed location | Responsibility |
| --- | --- |
| `apps/server` | Host lifecycle, authentication, RPC, service composition and shutdown |
| `apps/web`, `apps/desktop`, `apps/mobile` | Views and platform integration. No direct access to provider credentials |
| `packages/contracts`, `packages/client` | Message schemas, capability negotiation, connection state, reconnect and selectors |
| `packages/core`, `packages/storage` | Command rules, thread and task state, durable transactions and migrations |
| `packages/provider-*` | Protocol adapters, account references, capability reporting and session recovery |
| `packages/scheduler`, `packages/worker` | Admission, reservations, host telemetry, execution, cancellation and cleanup |
| `packages/network` | Pairing, host discovery, leases, handoff, artifact transfer and verification |
| `packages/extensions` | [API 1](extensions.md) manifests, package proofs and consent, projected activity, worker protocol, pairs and parallel workload templates |

Create packages only as features arrive. Keep UI, agent tools, mobile actions and schedules on the same command and authorization path. Never let a renderer execute arbitrary shell calls directly. Keep privileged desktop operations behind narrow validated IPC.

## Data and recovery

| Record | Durable facts |
| --- | --- |
| Project and workspace | Owner, approved roots, repository identity, revision, dirty-state manifest, checkout and retention policy |
| Thread and run | Parent, goal, provider session reference, selected account, configuration snapshot, status and sequence |
| Task and attempt | Dependency edges, assignee, host, lease generation, retry count, inputs, result and failure category |
| Message, approval and event | Sender, target, request ID, version, sequence, payload restrictions, decision and expiry |
| Machine and reservation | Device identity, capability version, measurement age, resource grants and lease expiry |
| Job and artifact | Command profile, input hashes, progress, checkpoint, output manifest, validation and location |
| Resource record | Owning job, immutable identity, approved path or process handle, last use, pin and cleanup history |
| Agent, memory and schedule | Version, scope, provenance, time rule, next occurrence, permissions and retention |

Separate a conversation from a provider session. A task can have multiple attempts. A machine job, such as encoding a video, may outlive the provider turn that started it. The task stores a handle and waits for the job result without occupying a reasoning slot.

1. Validate caller, grant, expected version and request ID. Persist the accepted command, state change and pending side effect in one transaction.
2. Dispatch the effect, record progress and append ordered events. Send clients snapshots and deltas from a cursor. Batch high-rate text and telemetry, keep decisions and terminal events durable.
3. A repeated request returns the previous receipt. Use a unique decision per approval and a unique occurrence per schedule. Reject expired approvals and stale worker results.
4. After restart, reconcile active handles with the provider and OS. Reattach where supported. Mark unknown outcomes for inspection before any non-repeatable action. A network retry cannot guarantee exactly-once effects on external systems.
5. Treat a provider's finished turn, a validated result and a merged change as different facts. A failed test or unresolved conflict is visible even when the model reports success.

A task normally moves from proposed to queued, running, verifying and completed. It may wait for input, depend on a parent decision, sleep, enter recovery or fail. Cancellation first blocks new work, then drains or stops descendants, and finally records confirmed outcomes. Unreachable attempts stay visibly unconfirmed. A later resume creates another attempt linked to the previous one.

## Providers and identity

Each host discovers installed versions, supported sign-in routes, sessions, models, reasoning and speed options, tool calls, live steering, cancellation, resume and any reported usage windows. Represent unknown separately from unsupported. Keep credentials with their provider or an OS credential store. Store opaque references in Hive. Verify independent profiles before offering multiple accounts for the same provider. Never copy an existing login cache between machines.

| Integration | Initial investigation | Required evidence |
| --- | --- | --- |
| [OpenAI Codex App Server](https://learn.chatgpt.com/docs/app-server) | App Server over local stdio, supported ChatGPT sign-in | Session lifecycle, approval, active steering, model discovery and recovery |
| [Claude Code](https://code.claude.com/docs/en/legal-and-compliance) | User runs the unmodified official CLI and completes its own sign-in. Check applicable terms for the intended integration and distribution | Confirm allowed automation, stream semantics, delegation and account separation. Keep API credentials a distinct opt-in path |
| [Meta Muse Code](https://meta-models.github.io/muse-code-sdk/) | Official session protocol and TypeScript SDK | Validate actual subscription entitlement, tool access, cancellation and resume before advertising support |
| [Google Antigravity](https://antigravity.google/docs/cli/acp/) | CLI through Agent Client Protocol for Gemini workflows | Verify login, model access, streaming, decisions and session support with the installed CLI |
| Other ACP agents, OpenCode and local endpoints | Add only after the first two real integrations | Distinguish text generation from a coding agent with tools and enforceable permissions |

A provider call receives only the approved workspace, context and tool grants. The routing layer filters by project policy, supported features, available account and explicit cost class before ranking. Fail closed on missing authorization. A model name is a discovered option, never a stable implementation dependency.

## Swarm coordination

Expose Hive actions for delegating, reading status, requesting decisions, messaging, publishing artifacts and cancelling through supported provider tool interfaces. The lead proposes tasks. Hive validates the dependency graph, grants, budgets and placement before creating child work. Record a parent tree for accountability and a separate acyclic dependency graph for scheduling. Reject cycles, duplicate requests and repeated equivalent delegation. Limit depth, total attempts, active workers, elapsed time and retries per swarm.

Use Hive-managed delegation when control is required. Disable or bound native fan-out where possible. If a provider cannot expose or restrict its children, show limited control, count its entire process tree and exclude it from policies requiring individually managed children. Release execution slots while waiting for children to avoid a deadlock.

Start read-only reviewers on an approved snapshot. Give independent writers isolated Git worktrees based on an explicit commit. Local pending edits require an intentional patch or snapshot. Prefer one writer per checkout. Integrate returned changes in dependency order in a review workspace, run targeted checks and show diff, conflicts and evidence before applying. Keep failed merges recoverable. A worktree separates files but does not isolate processes or secrets.

## Machine admission and cleanup

Maintain a scheduler on each host across all projects. A remote request is a proposal. The host checks local policy and reserves capacity atomically before launch.

1. Sample CPU, available RAM, swap activity, disk space and stalls, I/O, GPU engines, VRAM, network, battery and interactive activity where supported. Count other applications in observed pressure. Timestamp measurements.
2. Classify reasoning, repository operations, builds, tests, browser sessions, GPU work and transfers separately. Keep provider quotas distinct from physical capacity. Measure process trees including tool children. Reserve future demand without double-counting running usage.
3. Enforce protected headroom, job-class limits and project priorities. Use fair queues and aging. Under pressure, stop admissions, reduce background work and checkpoint supported jobs. Require sustained recovery before ramping up. Never terminate unrelated processes.
4. Pilot conservatively on a shared Linux host with one heavy job at a time and up to three test workers, subject to stricter repository and host rules. Simulate load for validation. Do not generalize this pilot limit to every computer.
5. Use [Linux cgroups v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) when available to bound process groups. Probe each host's actual enforcement support. Without an enforceable limit, label the limit advisory, bound admissions and decline jobs requiring hard isolation. A managed spawn is easier to cap than arbitrary native tool activity.

Register every Hive-created temporary resource before use. A sweeper runs on startup, periodically and under pressure. Show an itemized preview with owner, age, size estimate, action and reason. First expire disposable temporary outputs, then safe rebuildable caches, then eligible merged worktrees after a configured grace period.

Before deletion, revalidate identity, canonical root, ownership, last use, pins, leases and references. Refuse symlink escapes, replaced paths, unrecognized processes and uncertain Git status. Check ignored user files as well as tracked changes, untracked files, unique commits, unpushed branches and nested projects. Use [Git worktree operations](https://git-scm.com/docs/git-worktree) without force. Protect sleeping work. If safe cleanup cannot recover space, block disk-heavy jobs and ask. Never silently erase code to meet a quota.

## Distributed scheduling

Pair devices through explicit approval with revocable device keys and encrypted, authenticated connections. Start over a trusted private network. Grant access per project, command class, data type and direction. An authenticated device is not automatically authorized for every operation. No public port, third-party relay or cloud account is required for the initial design.

Each machine runs independently. A swarm has one coordinator with a durable generation number. A host executes only accepted, leased attempts. On partition, finish only locally safe bounded work, stop issuing shared changes when authority expires, preserve outputs and reconcile after reconnect. Require a confirmed handoff or safe recovery before another coordinator can publish. Accept results only for the current attempt and generation. Never automatically rerun an ambiguous external side effect.

The current [project task protocol](task-hardware.md#send-one-task) uses a signed, one-use offer and encrypted messages in a private sync folder. Capability reports remain visible to that folder. The project ledger and the thread database commit separately. The worker stores its reply boundary with the completed turn. The sender stages a copy for inspection before it commits the lease digest and saves the answer. Only then does it send a receipt. A fresh recovery exchange can verify the same reply without executing a command or releasing a hold.

The [phone companion](companion.md) has a separate trust store per project. A private loopback tunnel supplies transport protection. The phone signs individual challenges, with Watch or Control access, and reconciles ambiguous writes through the original command receipt. Having Control does not authorize machine pairing or host settings. Optional alerts go through Expo with a fixed generic body.

**Location decision**

First eliminate machines lacking trust, compatible software, asset permission, storage, power or capacity. Respect pins, quiet hours, battery thresholds, CPU caps, gaming restrictions, interactive use and opt-in wake support. A stale capability report needs a fresh probe. Then estimate time to usable output.

    predicted finish delay =
        queue wait + wake and setup + missing input transfer
        + measured processing time + output return + verification

Benchmark representative samples when history is weak. Explain estimates and uncertainty. Prefer local execution when predicted gains are smaller than uncertainty. Reserve the chosen host before moving data. Recheck on admission failure. Avoid flapping between machines once work begins. For an existing job compare remaining local time with checkpoint, transfer, restart and validation costs.

**Task requirements**

[Task hardware](task-hardware.md) separates the need for accelerated execution from the machine that might supply it. Asking how CUDA works needs no GPU. Running an inference job can benefit from one. Explicit backend or device-memory requirements constrain eligible cards. Each worker retains admission control. A recommendation grants no authority over a peer.

A [paired project task](task-hardware.md#send-one-task) binds one selected sender to a worker account for a single turn. Both sides authenticate the other device and check a clean Git revision before the worker dispatches. Each transfer has fresh encryption keys. Signed control packets separate grant acceptance, start, heartbeat, result and receipt. The sender records the answer before acknowledging delivery. Restart interrupts outstanding handoffs and preserves the transfer ID to reject duplicate starts. A local digest ledger lets the publisher clean up its exact packets after restart.

**Example workload adapter for rendering**

Inspect the actual renderer, codecs, filters, fonts, asset versions and target quality. Hardware presence alone cannot prove acceleration. Check the [FFmpeg runtime](https://www.ffmpeg.org/ffmpeg.html) and, where applicable, [GPU codec support](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/ffmpeg-with-nvidia-gpu/index.html). Measure decode, effects, render, encode and transfer separately. A browser or CPU-bound stage may dominate.

Keep the lead thread on its original host. Send only allowed assets and a versioned job description to a compatible worker. Hash inputs, deduplicate and resume transfers, stage outputs, validate them and publish atomically. Give helper agents independent work such as metadata preparation, test cases or output inspection. When one long render cannot checkpoint, preserve it and optimize remaining independent work. Never imply a running process can be migrated without support from its renderer.

## References and limits

T3 Code's [host architecture](https://github.com/pingdotgg/t3code/blob/main/docs/internals/01_architecture.md), [delegation](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/mcp/OrchestratorMcpService.ts), [voice controls](https://github.com/pingdotgg/t3code/blob/main/docs/user/voice-input.md) and [project settings](https://github.com/pingdotgg/t3code/blob/main/docs/user/project-settings.md) informed the investigation. Implement Hive independently. Check current provider terms and versioned behavior before shipping an integration. Mobile background work remains subject to [iOS](https://developer.apple.com/documentation/backgroundtasks/performing-long-running-tasks-on-ios-and-ipados/) and [Android](https://developer.android.com/develop/background-work/background-tasks/persistent/how-to/long-running) scheduling.

# Testing Hive

[Contributing](../CONTRIBUTING.md) · [Architecture](architecture.md) · [Releasing](releasing.md)

## Commands

Run the ones that cover your change. Nobody expects the whole list.

```sh
pnpm typecheck
pnpm test
pnpm smoke
pnpm package:host
pnpm exec tsx tests/host-package.ts
pnpm build
pnpm release:pilot
pnpm release:source --head
pnpm exec playwright install chromium --only-shell
pnpm ui:test
pnpm exec tsx tests/theme-browser.ts
pnpm exec tsx tests/notices-browser.ts
pnpm exec tsx tests/secret-browser.ts
pnpm exec tsx tests/host-projects-browser.ts
pnpm exec tsx tests/computers-browser.ts
pnpm exec tsx --test --test-concurrency=2 tests/computer-projects.test.ts tests/thread-order.test.ts
pnpm exec tsx tests/host-live-browser.ts
pnpm exec tsx tests/thread-drag-browser.ts
pnpm exec tsx tests/thread-settle-browser.ts
pnpm exec tsx tests/thread-menu-browser.ts
pnpm exec tsx tests/rush-browser.ts
pnpm exec tsx tests/rush-browser.ts --aim
pnpm exec tsx tests/rush-browser.ts --pointer
pnpm exec tsx tests/rush-browser.ts --swarm
pnpm exec tsx tests/rush-browser.ts --midway
pnpm exec tsx tests/rush-browser.ts --vault
pnpm exec tsx tests/rush-browser.ts --floe
pnpm exec tsx tests/rush-browser.ts --rhythm
pnpm exec tsx tests/rush-browser.ts --stratos
pnpm exec tsx tests/rush-browser.ts --league-tokenwild
pnpm exec tsx --test tests/stratos-input.test.ts
node tests/stratos-performance.mjs
pnpm exec tsx tests/extensions-browser.ts
pnpm exec tsx tests/extension-revision-browser.ts
pnpm exec tsx tests/arcade-window-browser.ts
pnpm exec tsx tests/schedule-browser.ts
pnpm exec tsx tests/overnight-run.ts --quick
node scripts/desktop.mjs
pnpm exec tsx tests/chat-links-browser.ts
pnpm exec tsx tests/terminal-browser.ts
pnpm exec tsx tests/window-controls-browser.ts
pnpm exec tsx tests/account-session-browser.ts
pnpm exec tsx tests/providers-browser.ts
pnpm exec tsx tests/reconnect-browser.ts
pnpm exec tsx tests/daily-recovery-browser.ts
pnpm exec tsx tests/draft-recovery-browser.ts
pnpm exec tsx tests/draft-storage-browser.ts
pnpm exec tsx tests/draft-restart-browser.ts
pnpm exec tsx tests/team-draft-browser.ts
pnpm exec tsx tests/thread-move-drafts-browser.ts
pnpm exec tsx tests/draft-safety-browser.ts
pnpm exec tsx tests/changes-recovery-browser.ts
pnpm exec tsx tests/large-workspace.ts
pnpm exec tsx tests/large-workspace-browser.ts
pnpm exec tsx tests/long-chat-browser.ts
pnpm exec tsx tests/usage-browser.ts
pnpm exec tsx tests/account-drainage-browser.ts
pnpm exec tsx tests/timeline-browser.ts
pnpm exec tsx tests/attachments-browser.ts
pnpm exec tsx tests/compute-browser.ts
pnpm exec tsx tests/machine-limits-browser.ts
pnpm exec tsx tests/queue-browser.ts
pnpm exec tsx tests/steer-browser.ts
pnpm exec tsx tests/device-check-browser.ts
pnpm exec tsx tests/task-handoff-browser.ts
pnpm exec tsx tests/task-recovery-browser.ts
pnpm exec tsx tests/phone-browser.ts
pnpm exec tsx tests/phone-controls-browser.ts
pnpm exec tsx tests/phone-keyring-browser.ts
pnpm exec tsx tests/phone-machines-browser.ts
pnpm exec tsx tests/phone-projects-browser.ts
pnpm exec tsx tests/background-typing-browser.ts
pnpm exec tsx tests/specialist-browser.ts
pnpm exec tsx tests/personal-browser.ts
pnpm exec tsx tests/personal-swarm-browser.ts
pnpm exec tsx tests/dictation-browser.ts
pnpm exec tsx tests/shortcuts-browser.ts
pnpm exec tsx tests/phone-voice-browser.ts
pnpm exec tsx tests/voice-offer-browser.ts
pnpm exec tsx tests/agent-library-browser.ts
pnpm exec tsx tests/pairing-browser.ts
pnpm exec tsx tests/render-browser.ts
pnpm exec tsx tests/workspace-browser.ts
pnpm exec tsx tests/workload-browser.ts
pnpm exec tsx tests/projects-browser.ts
pnpm exec tsx tests/swarm-browser.ts
pnpm exec tsx tests/separate-workers-browser.ts
pnpm exec tsx tests/delegation-browser.ts
pnpm exec tsx tests/team-decisions-browser.ts
pnpm exec tsx --test --test-concurrency=2 tests/swarm-pilot.test.ts tests/separate-workers.test.ts tests/workspace-branches.test.ts
pnpm exec tsx tests/chat-modes-browser.ts
```

[Browser recovery and large projects](#browser-recovery) explains the fault injection, draft lifetime and response size checks. The [unattended workload](overnight.md#elapsed-time-run) also has an eight-hour option. Both options use disposable projects with scripted accounts.

See [phone and machine recovery](#phone-and-machine-recovery) for the separate Expo export and physical checks. You can [exercise the complete paired voice path offline](#offline-whisper-on-the-paired-path) with a local model and a synthetic WAV.

Use a machine with Chromium runtime libraries and a system font for browser checks. The default browser test uses simulated speech events. Set `HIVE_TEST_WAV` to an absolute WAV path containing “Hello world, this is a voice test” to exercise real in-browser Whisper with a virtual microphone. This downloads model assets. Test servers use random loopback ports and shut down on completion.

The following **optional live probes spend account usage** and require correctly authenticated CLIs. They use synthetic tasks with no project files. The individual provider probes permit an edit to a disposable file. The controls probe denies the edit. The Swarm probe denies approval requests. Its optional `--lead-decides` run asks each provider to assign one arithmetic check to the other and runs both adapters in read-only mode.

```sh
pnpm probe claude
pnpm probe codex
pnpm probe:controls
pnpm probe:swarm
pnpm exec tsx tests/swarm-live.ts --lead-decides
```

## Evidence to keep

For each demonstration record the revision, host class, available enforcement, provider and adapter versions, relevant configured limits, expected outcome, actual outcome and known gaps. Use generated artifacts and sanitized event traces. Record whether each test was simulated or live. A simulated success cannot validate a subscription path, GPU benefit or device guarantee.

Use deterministic unit tests for state transitions, budget arithmetic, routing, schedule occurrences and permissions. Use temporary repositories and process fixtures for integration tests. Run the same applicable adapter contract tests on each provider. Exercise browser and mobile flows with reconnects and real interaction. Check keyboard navigation, contrast, reduced motion and narrow screens. Run tests scoped to the change and keep heavy trials separate from ordinary checks.

## Hard invariants

- No unauthorized project access, broader child grant, silent paid fallback or cross-account session reuse.
- No duplicate accepted task, approval, schedule occurrence or output publication after a retry. Ambiguous external effects require reconciliation.
- No automatic loss of user changes, unmerged work, assets or unrelated processes.
- No newly admitted managed job beyond configured reservations. Hard enforcement claims require host support.
- No partial result shown as complete. Every failed or blocked task exposes a cause and a next action.
- A disconnected client, failed extension or lost game cannot stop the service or authorize an operation.

## Manual pilot

Use a small disposable project with a failing test and a second independent task. Use an artificial resource budget. Never fill the host disk or exhaust physical memory to trigger a test.

1. Start an implementation thread and assign a review to the other provider. Repeat with provider roles reversed.
2. Start a competing thread. Hold one heavy reservation and request another. Verify the queue explains the wait, a lightweight question can still be answered and the second job eventually runs.
3. In Swarm or Zerg set agent 2 to **After 1** and leave agent 3 on **Parallel**. Hold the first at an approval. Confirm the second waits without taking a slot and the third can start. Finish the first and confirm the second gets its report once. Then set agent 4 to **After 1, 3**. Release them in reverse order and check that agent 4 receives both reports in roster order. Repeat with a stopped first agent and confirm the dependent is skipped. Send a targeted steer, queue another message and broadcast a clarification. Check delivery on each recipient and verify unsupported live steering is clearly labeled.
4. Disconnect during approval. Reconnect from two clients and answer the same question twice. Accept a single decision.
5. Terminate the service after a managed edit. Restart, inspect the diff and ensure recovery does not repeat the effect.
6. Force a conflict between two isolated writers. Preserve both results and the original branch. Require a decision before integration.
7. Stop one swarm while another project is active. Confirm its descendants stop or are flagged unreachable. Check the unrelated process is still running.
8. Preview and run cleanup with clean, ignored, dirty, untracked, unmerged, nested, sleeping, pinned, symlink and path-replacement fixtures. Inspect the deletion log and retained work.

## Offline Swarm pilot

Run `pnpm exec tsx --test tests/swarm-pilot.test.ts` in a source checkout. After building, run `pnpm exec tsx tests/team-decisions-browser.ts` to exercise the lead’s approval list in Chromium.

- In both scripted directions (Codex leading Claude and Claude leading Codex), one writer holds the only slot at an approval. Raising the limit to two lets a competing question finish before another sibling. One approved edit survives a restart in a real temporary Git worktree. The sibling pauses on simulated quota, resumes and stalls. Stopping the lead interrupts that sibling while an unrelated turn finishes. The two-input worker makes zero calls. Cleanup refuses the dirty worktree and records the refusal. The original branch, commit and files stay unchanged.
- A separate process writes one edit and waits for permission. The test kills the process and reopens its database twice. Both opens show one edit, one expired request and zero new provider calls. The dependent still waits.
- The browser exercise uses two parallel demo agents. Approving one leaves the other pending. After a page reload, denying the second completes the round. Each decision targets its own worker and approval ID.

Run `pnpm exec tsx --test --test-concurrency=2 tests/separate-workers.test.ts tests/workspace-branches.test.ts` for isolated teams. The scripted Swarm and lead-selected Zerg cases use real temporary Git repositories. Check the separate worker paths, read-only summary, compatible review branch, same-file conflict and unchanged original checkout. Additional cases cover a moving project HEAD, cleanup, unavailable disk readings and retry after low space. After building, run `pnpm exec tsx tests/separate-workers-browser.ts` for the desktop and phone-width editor and selection of a prerequisite after its dependent. These checks use simulated accounts.

Run `pnpm exec tsx --test --test-concurrency=2 tests/workload-*.test.ts tests/integration.test.ts` for task limits and review. The fixtures hold a provider through an approval and a delayed stop, send expensive follow-ups, admit an independent question, and refuse a paired request when capacity runs out. A four-worker review checks ordering, a late conflict and a stale patch. Oversized reviews return no partial diff. Run `pnpm exec tsx tests/workload-browser.ts` after building to exercise automatic and manual limits, reduced motion, phone layout and a failed save.

**Recovery.** After unexpected service loss, inspect the worker’s timeline and worktree diff before retrying. An expired question cannot be answered. Retry interrupted work only after checking partial edits. Resume a quota-paused agent explicitly. Stop an unwanted branch and send the lead a fresh request if a skipped step is still needed. Review dirty work before cleanup.

These checks use scripted adapters, a synthetic admission limit and one host. Live provider behavior, real hardware pressure and simultaneous work in separate projects require additional validation. Workers on one team share their lead’s checkout. Exercise conflict review separately with isolated threads.

## Browser recovery

After building the web app, run `pnpm exec tsx tests/reconnect-browser.ts`. A Chromium tab connects to a loopback demo host. The check rejects the initial event stream, disconnects the snapshot feed, restores the page with a decision pending and drops the response to an approved action. The stored decision must appear once, a stale denial must fail and an unsent draft must survive the disconnect. A quick window restore must keep the chat steady without flashing an offline warning. A longer disconnect must show the warning in the upper left without moving the message box. The test also checks a missing thread link, the warning animation and a lost submission response followed by session expiry and unlock.

Use the following owner checks after building. They run on loopback with scripted providers. The tests distinguish a phone-width owner tab from a paired phone client.

- `draft-recovery-browser.ts` drops both replies after commit, then both requests before commit. Reload must query receipts without submitting work. Verify an explicit retry uses the same key and a changed request cannot silently become a second turn. Check the file warning and review after unlock.
- `draft-safety-browser.ts` changes permissions in a second session, checks the animated review notice on desktop and phone widths and replaces an attachment while a response is held. The desktop receives only the dirty flag.
- `queue-browser.ts` rejects a queue action and drops the connection while the CPU is busy. It checks card alignment and spacing at desktop and phone widths, countdowns, pausing on hover and keyboard focus, manual dismissal and automatic expiry. The queue controls, draft and transcript must stay in place.
- `changes-recovery-browser.ts` uses a disposable Git project. Inspect changes after a failed edit, recover an interrupted approval, stop and retry, and confirm the staged content is preserved.
- `computers-browser.ts` uses a mock desktop bridge and simulated library routes. It checks fingerprint confirmation, installation progress, switching, connection loss, project isolation, saved conversations and sharing in both themes, including a narrow window and reduced motion. It makes no SSH connection.
- `computers-ssh.ts` runs the real desktop app over the real OpenSSH. It needs Linux, `sshd` and an Electron for Linux in `HIVE_ELECTRON`, after `pnpm build && node scripts/desktop.mjs`. It starts a private `sshd` on loopback with temporary keys, installs the real server package in a temporary home and works there. It checks the fingerprint, a lost connection, a chat that moves in the middle of a turn, an update in place and a restart of the app. Only systemd is a stand-in. It doesn't use your SSH settings, your services or a Hive that is already running.
- `projects-browser.ts` covers delayed project responses, closing dialogs, Back and Escape. `browser.ts` exercises update deferral for unsent work.

- `draft-storage-browser.ts` denies browser storage, simulates a full store and checks recovery when writes resume. `draft-restart-browser.ts` restarts the host on the same port. Only the original owner and project can reveal text still in the open tab for copying. No old receipt query, submission, file contents or thread metadata may cross that boundary.
- `team-draft-browser.ts` changes worker accounts and returns to the first account. Select the recipients again. `thread-move-drafts-browser.ts` checks that unsent lead, worker, team and attachment drafts stay available.
- `account-drainage-browser.ts` checks explicit consent, account order, unsent drafts, failed saves and reduced motion. `account-drainage.test.ts` covers paid profiles, stale orders, shared usage limits, interrupted retries and failed storage reads. `phone-controls-browser.ts` checks that the activity row follows the end of the chat without moving a reader who scrolled up.
- `daily-recovery-browser.ts` exercises wake and retry, a restart paused by hidden drafts, clipboard failures, diagnostics privacy and a failed SQLite transaction. Check the warning and health panel at intermediate frames and with reduced motion enabled.

Run these scripts one at a time with `pnpm exec tsx tests/<name>.ts`. See [draft recovery](windows.md#recover-an-unsent-message) for what survives a restart and [workspace health](windows.md#check-workspace-health) for storage recovery. The storage and move tests inject failures in disposable databases. Never simulate a full disk by filling a real drive.

The update helper tests simulate extraction, replacement, a failed startup, rollback and a missing replacement window. On a disposable Windows installation, separately check a real patch, file locks, interrupted startup, preservation of the [previous archive](windows.md#if-the-workspace-does-not-reopen) and reopening saved work before relying on the installer.

## Large projects

Run `pnpm exec tsx tests/large-workspace.ts` followed by `pnpm exec tsx tests/large-workspace-browser.ts`. The service pilot measures serialized JSON response sizes, compares reconstructed histories to an ordinary full read and replays a command. One Linux run measured the following.

| Synthetic project | First full read | New chat | Selected chat | Unchanged refresh | Streaming refresh |
| --- | ---: | ---: | ---: | ---: | ---: |
| 72 chats | 4,264,747 | 20,064 | 79,043 | 20,215 | 24,649 |
| One long chat | 788,150 | 2,815 | 788,150 | 2,965 | 3,585 |

The last row opens the entire chat on first selection. Byte counts vary slightly with timestamps and provider state. The tests check content and broad size limits. Timing varies with machine load. Check the browser for the complete sidebar, a team approval, switching between chats during delayed reads and the reader’s position when activity arrives.

The owner asks for focused reads above 12 threads, 512 messages or 262,144 message characters. It keeps the selected family, running work and approvals available. A service-scoped cursor allows reuse of immutable prefixes. The engine keeps up to eight boundaries per thread and resends live messages that can still change. A missing or inconsistent prefix forces a fresh read. Large active teams, a single long conversation on first open and database writes of whole threads remain costs.

`tests/long-chat-browser.ts` opens 160 saved replies interleaved with status messages while another thread is streaming. It measures the time from selecting the chat to two frames after the last reply appears. It checks every paragraph and verifies that the typed follow-up targets the right thread. The two byte counts include the project database and any SQLite sidecar files. They are snapshots of a disposable project, so file growth can include uncheckpointed writes. Saved paragraphs that contain only plain text and soft line breaks can skip Markdown parsing. `plain-markdown.test.ts` compares the output to the existing parser and checks that formatting and links still use it.

`tests/steady-load.test.ts` drives three teams and two independent chats through an update with three slots. It accounts for a worker whose Stop is still unwinding. This tests admission and recovery using held adapters. It does not measure host CPU or enforce per-process memory limits.

## Failure cases after M2

| Injected condition | Required result |
| --- | --- |
| Account runs out with no known reset | Pause for a decision. Only new automatic requests with an approved subscription order can try another eligible account before work begins. Never infer a reset time or choose API billing. |
| Host restarts across a schedule, clock change or daylight-saving boundary | One documented occurrence or deliberate skip, never a burst of catch-up runs |
| Phone goes offline while answering | A stale decision cannot supersede the answer from another device |
| Worker loses the network or the coordinator changes | A stale lease cannot publish. Reconcile side effects before retrying |
| Account removed, device revoked or permissions reduced | New actions fail closed. Outstanding work is reviewed and the change is visible |
| Machine becomes busy, starts a game or unplugs | Enforce configured admission and supported checkpoint policy. Preserve partial work |
| Identical specialist used in two private projects | No cross-project memory, tools, assets or previous provider context leak |
| Microphone unavailable or local voice model missing | Text input remains usable. No unapproved audio transfer or paid fallback |
| Extension crashes or requests a new permission | Work continues. Additional access waits for consent |
| Agent asks during gameplay | The Arcade header links to the thread while play continues. An answer elsewhere resolves the same question. Game input cannot approve |
| Database migration interrupted | Recovery uses a verified backup or rollback. No silent reset to an empty project |

## Project storage and updates

Run these checks separately with disposable projects and simulated providers.

```sh
pnpm exec tsx --test --test-concurrency=2 tests/host-projects.test.ts tests/storage-failure.test.ts tests/store-storage.test.ts tests/update.test.ts
pnpm exec tsx --test --test-concurrency=2 tests/carried-thread.test.ts tests/move-storage.test.ts tests/moves.test.ts tests/library.test.ts tests/library-git.test.ts
pnpm exec tsx --test --test-concurrency=2 tests/runtime.test.ts tests/service-unit.test.ts tests/server-package.test.ts tests/server-setup.test.ts
```

The host checks interrupt a save in a later project during a desktop update. The update must cancel, keep the earlier approval live and restore its saved turn. If the restore itself fails, only that project stops accepting work. A move saving files and a library write must each delay restart. During an unavoidable service stop, healthy projects must still save independently.

The service tests use a simulated manager. On a disposable installation, also check that the real service has stopped before copying its databases. Exercise a failed migration and a failed restore. Follow the [recovery instructions](always-on.md) and verify the previous version can read every project before resuming work.

## Phone and machine recovery

Run the following from the repository root, one command at a time. The browser checks need the built client and local Chromium. The suites use test keys, temporary projects, simulated accounts, disposable Git repositories and loopback services. The push transport is replaced in tests.

```sh
pnpm build
pnpm exec tsx --test --test-concurrency=2 tests/phone-trust.test.ts tests/phone-forward.test.ts tests/phone-api.test.ts tests/phone-alerts.test.ts tests/phone-projects.test.ts tests/phone-transcription.test.ts tests/mobile-forward.test.ts
pnpm exec tsx --test --test-concurrency=2 tests/paired-checkout.test.ts tests/task-leases.test.ts tests/task-proof.test.ts tests/task-receipt.test.ts tests/task-handoff.test.ts tests/task-recovery.test.ts
pnpm exec tsx tests/phone-browser.ts
pnpm exec tsx tests/phone-controls-browser.ts
pnpm exec tsx tests/phone-keyring-browser.ts
pnpm exec tsx tests/phone-machines-browser.ts
pnpm exec tsx tests/phone-projects-browser.ts
pnpm exec tsx tests/background-typing-browser.ts
pnpm exec tsx tests/task-handoff-browser.ts
pnpm exec tsx tests/task-recovery-browser.ts
```

The phone projects check pairs a phone with a temporary service, edits its private address, opens closed projects and checks the thread filter, draft destination and remembered choice. It covers narrow screens, both color schemes, reduced motion and reversing a panel mid-transition. Set `HIVE_PHONE_SHOTS` to a temporary directory to save the main views.

The two-forward browser check routes each local port to its own service. It tests a switched destination, independent access during a disconnect, dual alert consent, a generic notification and unsubscription on key removal. The native bridge and push transport are simulated. The typing check compares an entire submitted prompt with the keystrokes received while other work moves in the sidebar.

Check for one decision after a lost response, one creation after a discarded page, stale account and permission refusal, an independent local turn during loss of the coordinator, one verified paired report, a retained hold on uncertain delivery and no rerun on reconnection. The recovery settings test uses synthetic state and actions. Separate two-service tests exercise the real ledger and exchange.

### Remaining physical checks

1. Follow the [Expo export and device setup](companion.md#native-companion). Install signed native builds on Android and iOS. Pair a Watch key and a separate Control key over private forwards. Test project switching, app suspension, storage after relaunch and the microphone.
2. Start a local demo with `/approval` from the phone. Break the link, reopen on the same question and answer once. Repeat with a disconnect while submitting. Check the history for one answer, then revoke the phone and confirm it cannot read or act.
3. Use two physical computers with matching disposable Git projects and a private sync folder. Verify real synchronization delays and loss of the coordinator. Confirm local work still runs. Inspect the isolated checkout with an opt-in connected provider before releasing any hold. Keep provider tests separate from the free demo.
4. With test push credentials, verify that both opt-ins are required. Check a locked device for the generic message alone. Test revocation and disabled alerts. Exclude names, codes, tokens and private messages from the test record.

## Hardware field trial

**Offline rehearsal**. Run `pnpm exec tsx --test --test-concurrency=2 tests/compute-pilot.test.ts tests/task-placement-service.test.ts tests/placement-speed.test.ts tests/project-check.test.ts tests/machine-limits-service.test.ts`. The paired pilot compares CPU results against the known matrix and stencil fingerprints `1121100536` and `3067460023`. It holds a 12 GiB task with only 8 GiB free and still completes a local CPU request. GPU readings, provider responses and the wake socket are simulated. After `pnpm build`, run `pnpm exec tsx tests/machine-limits-browser.ts`, `pnpm exec tsx tests/device-check-browser.ts` and `pnpm exec tsx tests/task-handoff-browser.ts` separately.

**Physical acceptance**. Use matching private builds and a disposable project. Record build numbers, OS, processors, installed and free GPU memory, driver, framework and device actually selected, observed load, task duration including transfers and output comparison. Use known reference data. Keep credentials, raw prompts, pairing codes and local paths out of the report.

Run [Check WebGPU](task-hardware.md#check-calculations-on-this-device) in the desktop window of each idle test machine. Record whether both calculations matched, whether the adapter was a software fallback and which device ran the test. The offline browser exercise runs the real compute shaders on Chromium’s software implementation. Verify any hardware claim separately with a physical adapter.

On each idle GPU worker run [Check GPU runtimes](task-hardware.md#check-gpu-runtimes-on-a-host) before granting a task. Record the per-card driver and PyTorch outcomes. Compare with the actual project interpreter. Repeat with a missing or CPU-only PyTorch installation. A required PyTorch GPU job should wait. Refresh hardware and verify the old check disappears locally and on the next signed report. With a fresh grant, automatic sends naming a backend must stay local until the worker has a matching pass. Verify manual sends show the unverified warning. Check that a request pinned to a device index stays local.

1. Pair a CPU-only computer with a GPU workstation. Compare their reports with local system tools. Check utilization and available memory under load, including after sleep and disconnect.
2. Try a code review that mentions CUDA, a CPU build and unit tests. Confirm each runs without a GPU. Try local model inference and a numerical simulation with and without explicit GPU requirements. Verify output against a known reference for each workload.
3. Check a backend mismatch, an unavailable runtime, insufficient free memory on one card, and a busy GPU. Confirm required work waits or reports the blocker, optional work can use CPU, and independent CPU work continues. Test a short follow-up and a change of topic.
4. Override a queued choice, restart the app and check a scheduled task against current capacity. Confirm a trusted peer recommendation sends no project, prompt or credentials.
5. Use [Paired tasks](task-hardware.md#send-one-task) with the same clean Git project on both computers. Try the demo first. With explicit live-account consent, compare a CPU calculation and an accelerated workload to known results. Confirm the actual device used in tool output, one worker execution and one saved sender reply. Check that a different revision, revoked access and an expired grant prevent dispatch.
6. Enable automatic placement for only one worker and restart. Confirm that the destination preview appears for an eligible GPU task, **Keep here** keeps it local, and opening a different project leaves it disabled. Compare reported setup time with observed connection time. Verify that a busy worker, a changed provider and an expired offer prevent automatic routing.
7. Stop the worker during a disposable task. Verify interruption, no automatic rerun and cleanup of the worker’s expired packets after restart. Check that an unrelated file in the shared folder survives.
8. Run at least three similar tasks on each of two granted workers at the same hardware tier. Compare total times with the interval from sending to saved reply. Confirm that noisy measurements keep the previous choice and a clear gap favors the faster worker. Change project or provider and check the old samples no longer apply.
9. Verify a host check alone cannot release a project .venv requirement. Run **Check project PyTorch** on a trusted disposable worker project, grant a task and confirm an unpinned PyTorch request uses that interpreter. Repeat after changing the installation. A stale pass must be refused. An explicit interpreter or system Python request stays local.
10. Collect three local and three paired results on comparable work. Confirm that a worker can win the preview despite usable local capacity only with measured improvement after setup. Disable **Prefer faster workers**, change the local workspace, select **Keep here** or introduce enough connection delay to erase the advantage. Verify no unexpected worker execution.
11. Tighten a GPU limit beyond current headroom and disconnect the laptop from power at its battery floor. Check that CPU work continues. Set the idle rule and verify activity withdraws a pending offer and prevents dispatch. Check recovery on power and idle state changes.
12. On an authorized private LAN with a supported, sleeping peer, save its MAC locally. Check that only the explicit **Wake** action sends a packet. Verify actual wake and a new signed report independently. Confirm that neither the wake nor the report starts work. Remove the address and repeat after revocation.
13. For each future remote executor, verify project authorization and measured total time including setup, transfers and verification. Interrupt a disposable job and confirm only safe work resumes. Reject stale results and keep work local when faster.

## Optional video example

Use disposable material and leave live jobs running.

1. Select an authorized representative sample, a short edge case and a batch of independent outputs. Record the renderer, project revision, source hashes, fonts, effects, target codec, quality and expected duration.
2. Run a local baseline. Measure queue, setup, decode, effects, encoding, disk and output validation separately. Identify the dominant stage.
3. Probe candidate machines for compatible runtimes and encoders. Test a short sample before transferring the batch. Compare the same settings or document quality-equivalent alternatives.
4. Measure end-to-end time including assets transferred, cache hits, warm-up, output return and verification. Compare local, remote and split-batch execution where available. Repeat stable samples and report variability.
5. Verify frame count, timing, resolution, audio sync, missing assets, representative frames and project-specific quality tolerances. Compare hashes for transport integrity. Different encoders can produce valid outputs with different hashes.
6. Drop a worker partway through a disposable batch. Keep completed artifacts, reject stale results, restart only eligible unfinished units and verify the final manifest.
7. Include a large-transfer, small-compute case. Hive should keep it local when faster. If no measured improvement is available, report the limiting stage and keep the original route.

Report baseline and candidate wall times, predicted versus actual finish, quality results, peak resources, bytes transferred and interruption cost. Approve automatic routing for a workload profile only after validating its correctness and recording the uncertainty. Use advisory estimates for unfamiliar jobs.

## Extensions and Arcade

Run from the checkout using the local demo and Playwright Chromium. Execute one command at a time. The desktop build includes the main UI, the detached player and its worker.

```sh
pnpm typecheck
pnpm exec tsx --test --test-concurrency=2 tests/extension-*.test.ts tests/arcade-bridge.test.ts tests/rush.test.ts tests/swarm-survival.test.ts tests/midway.test.ts tests/aim.test.ts tests/vault-tanks.test.ts tests/floe-fox.test.ts tests/rooftop-rhythm.test.ts tests/rhythm-import.test.ts
pnpm exec tsx scripts/extensions.ts check examples/extensions/constellations.json
pnpm exec tsx scripts/extensions.ts check examples/extensions/local-builds.json
pnpm desktop:build
pnpm exec tsx tests/extensions-browser.ts
pnpm exec tsx tests/extension-revision-browser.ts
pnpm exec tsx tests/arcade-window-browser.ts
pnpm exec tsx tests/rush-browser.ts
pnpm exec tsx tests/rush-browser.ts --swarm
pnpm exec tsx tests/rush-browser.ts --midway
pnpm exec tsx tests/rush-browser.ts --aim
pnpm exec tsx tests/rush-browser.ts --pointer
pnpm exec tsx tests/rush-browser.ts --vault
pnpm exec tsx tests/rush-browser.ts --floe
pnpm exec tsx tests/rush-browser.ts --rhythm
pnpm exec tsx tests/rush-browser.ts --stratos
pnpm exec tsx tests/rush-browser.ts --league-tokenwild
```

- **Task independence.** Revoke a game from another tab while the engine holds a demo approval. Compare the complete pending thread before and after. The original decision must still work once. Block worker replies, then complete another turn while the game times out. Corrupting a disposable extension database must leave the demo usable.
- **Owner decisions.** Verify that the inline player, Pulse Pairs and detached Signal Link stay playable while a decision is pending. Inspect the messages passed to the detached renderer. No question, identifier for the task or provider credentials may cross. Request review with Settings open and verify the editor survives. Deny from the owner, keep playing on the same board and follow the completion notice back to the thread. Stop relaying heartbeats and recover without reloading.
- **Package lifecycle.** Install, enable and update an Ed25519-signed package. Reject changed bytes and unknown capabilities. Require fresh consent for expanded access. Save the package and minimal report. Roll back once and remove the package. A stale confirmation from another tab must make no change. The planner must stop receiving samples after the last hardware grant is revoked.
- **Presentation.** Inspect intermediate disclosure and flip frames, keyboard navigation, touch, a narrow viewport, light and dark themes, reduced motion and the dock. Check the gallery art and all 32 Agent Roll course previews. In Floe Fox, watch the melting ice join the water, try stepping back, then undo. Verify the last lighthouse and the reduced-motion trail.

The two-context browser test replaces only the desktop message bridge. The manual [Windows checks workflow](releasing.md) exercises a real packaged window and worker. On a physical Windows desktop, move the pop-out between displays, enter and exit fullscreen, and check audio. With fresh settings, check that Aim Relay and Stratos use raw input by default only during drills. Compare turn distance at the same sensitivity and DPI. Verify mouse release on P, Esc, Alt+Tab, closing to the tray and results. Press Esc again while paused and confirm the mouse stays free. Turn off raw input in each game and check that the cursor can leave the game during play. Switch to Lock Shift, finish a round and close Arcade. Confirm the pointer can cross the former game area in both directions. Compare CPU and GPU load while playing and docked. Device checks are separate from the loopback tests.

## Operational measures

Track time to the first visible event, steering acknowledgements, reconnect delay, scheduler wait by job class and project, peak memory, storage reclaimed, stalled tasks, retry count and prediction error. Distinguish provider latency from Hive overhead. Keep diagnostics local and redact prompts, filenames and identities before export. Establish numeric responsiveness targets from the M1 baseline, then review regressions at each milestone.

## Personal agents and voice

Use the root build and browser commands in the [command list](#commands). The scripted paths need no subscription. Each scenario uses temporary data.

1. Run `tests/personal-engine.test.ts`, `tests/personal-isolation.test.ts` and `tests/personalization-store.test.ts`. Save the same specialist name in two projects and a convention in only one. Check recall, deletion before dispatch, stale saves, home-wide notes, access restrictions, account changes, quota retry, restart and backup. Only explicitly global notes may cross projects.
2. Run `tests/specialist-browser.ts`, `tests/personal-browser.ts` and `tests/personal-swarm-browser.ts`. Confirm the old project default, book overrides, model suggestions, manual model restoration, per-agent assignments, dictionary, local playback and narrow screens. Inspect intermediate motion and reduced motion.
3. Run `tests/dictation-browser.ts`. Tap and hold the shortcut, cancel during microphone startup and after Stop, and try optional quiet finish. Partial words must stay provisional. A late callback or timeout must release the device and leave unsent text intact.
4. Run `tests/phone-transcription.test.ts`, `tests/phone-voice-browser.ts` and `tests/voice-offer-browser.ts`. The paired fixture checks signed audio chunks, one phone, Control access, cancellation and expiry. The browser fixtures use synthetic audio and scripted recognition or transcription. Check that a changed worker never gets an old dictated draft. No paid speech or model account is needed.

### Offline Whisper on the paired path

To run the complete audio path without a paid account or an external connection, use a synthetic 16 kHz mono WAV containing “Hello world. This is a voice test.” Have the English `onnx-community/whisper-tiny.en` model files available locally. Put `config.json`, `generation_config.json`, `preprocessor_config.json`, `tokenizer.json` and `tokenizer_config.json` in the fixture directory, with `encoder_model_quantized.onnx` and `decoder_model_merged_quantized.onnx` under its `onnx/` subdirectory. Do not commit the recording or model.

```sh
HIVE_TEST_WAV=/absolute/path/sample.wav HIVE_WHISPER_DIR=/absolute/path/model \
  pnpm exec tsx tests/phone-voice-browser.ts
```

The optional step uses two Chromium contexts, a virtual microphone, actual MediaRecorder output and the computer’s WebAssembly inference worker. It serves the model from the fixture without contacting the network. It waits for a recognizable editable draft and checks that only the selected worker receives one reviewed instruction. The normal cancellation and stale-draft cases still run.

### Physical acceptance

On a test project with no provider subscriptions, use a real microphone and an installed local voice. Confirm the meter moves, the draft remains editable, and playback requires a click. Decline a download once and verify typing still works. Then verify real on-device recognition or consent to the local Whisper model and test an actual phrase.

Pair a physical Control phone through the private connection. In a demo Swarm open one worker, dictate locally, correct a word and choose **Steer**. Confirm it arrives only on that worker. Repeat with **Offer once** on the computer and **Record and send audio** on the phone. Revoke the offer mid-recording, try again after expiry and verify that Watch access cannot participate. Confirm that the host receives only the explicitly authorized recording and that no speech service is contacted during inference. Document the tested phone, browser, host, speech engine and any unsupported features.

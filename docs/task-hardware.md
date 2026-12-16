# Choosing task hardware

Type a request and select the CPU or GPU indicator by the composer. **Auto** shows what the current computer can run and why. **CPU only** and **Require GPU** override that task. You can change a queued task from its own indicator, including when it is waiting for a GPU. The same preference applies to recurring instances of a scheduled request.

| Example request | Auto decision |
| --- | --- |
| Explain CUDA memory use. Write a training script. | CPU |
| Build the app and run the unit tests. | CPU |
| Run local inference or simulate fluid flow. | Prefer a GPU, allow CPU fallback |
| Train with CUDA and at least 12 GiB of VRAM. | Require a matching NVIDIA card with enough reported memory |
| `python train.py --device cuda:0` | Require an NVIDIA GPU. The command selects the device index. |
| `python train.py --device cpu` | CPU |
| Run that again. | Carry forward the previous task’s requirements |
| Now update the README. | CPU |

## How Auto works

Hive applies local English-language rules to the first 4,000 characters of a task and uses the last task decision for short follow-ups. There is no extra provider call. Longer prompts stay on this computer unless you explicitly send them to a worker. This keeps an instruction beyond the reading limit from going unnoticed during automatic routing.

A single line beginning with a Python, torchrun or Accelerate command can count as an execution request. This shortcut skips quoted examples, help flags, common failure reports and multiline logs. Hive passes the prompt to the agent through the usual permission controls. The classifier never executes the command.

Indirect instructions, pasted code, unusual tools and ambiguous prompts can fool it. It does not inspect dependencies or profile the project to make this prediction. CPU and GPU refer to work the agent runs locally. They do not change where the provider runs its model.

The server rechecks capacity when a queued chat or planning turn is ready to start, including after retry or update. An eligible host needs a fresh report within 30 seconds, less than 90% CPU use, at least 5% and 2 GiB of disk free, and at least 10% of RAM free with a floor of 1 GiB for general work and 2 GiB for other workloads. Existing host and workspace limits still apply.

Hive reserves one GPU turn at a time in the local engine until the adapter exits, even on multi-card machines. Optional GPU work can use the CPU when on battery or the GPU is occupied. Required work waits in the queue until the hardware fits or you change the request. **Start now** starts the first queued message right away, past Hive’s simultaneous-turn and heavy-task limits. It preserves the task’s hardware requirements, so required GPU work still waits for a matching card. Account, project writer, memory and disk checks still apply.

On supported Windows and Linux machines, Hive checks NVIDIA load about every 12 seconds. A recent sample excludes cards at 90% utilization or above, or with under 256 MiB free. Samples expire after 20 seconds. With no live reading Hive uses inventory capacity, which can overstate what is free. An explicit memory constraint must fit a single card with known memory. Hive uses the reported GPU name to identify a candidate backend. A separate runtime check tests the host installation. Actual speed still depends on the workload.

The provider receives instructions to check the command and project configuration before resource-intensive work. The reservation controls Hive dispatch. It cannot enforce which device an external program uses or limit other applications.

## Machine limits

Open **Settings → Machines → Machine limits** on the computer you want to control. Choose **Save limits**. The settings apply across that machine’s projects and take effect on new starts. Already running commands continue. **Use defaults** fills in the original values for review before saving.

| Control | Effect |
| --- | --- |
| GPU load limit and minimum free GPU memory | Set 25–90% and 256–131072 MiB. The same card must be below the load limit and have enough free memory. A stricter choice requires fresh readings. If the adapter list conflicts with live readings, use **Machine activity → Refresh hardware** and repeat runtime checks. |
| Battery floor | Set 1–100% to hold new GPU and incoming paired work on low or unknown battery power. Local CPU work can continue. Set 0 to disable. |
| Worker idle time | Set 1–5 minutes of desktop inactivity before receiving paired work. At 0, an offer is available immediately. With this rule on, a headless worker without an idle signal withholds offers. The ten-minute offer still expires on time. |
| Prefer faster workers | On by default. Allow a [measured speed advantage](#comparing-total-times) to move GPU work from this computer's own GPU. Turning it off keeps automatic placement available when this computer lacks capacity or would use its CPU for GPU work. Each route still needs project permission and a worker offer. |

A damaged limits file puts GPU and incoming work on hold until you save reviewed settings. If another window changed the limits, load the latest values before editing again.

## Check GPU runtimes on a host

On each supported worker, open **Settings → Machines → Hardware checks → Check GPU runtimes**. This checks the computer running Hive, even from a phone. Do this before granting a paired task. The button is enabled for a recognized NVIDIA, AMD or Apple adapter. Run it while idle and plugged in. Choose **Cancel GPU check** to stop.

Hive runs fixed checks with an installed Python 3 outside the project. It does not install packages, execute your prompt, open your dataset or make a provider call. Only run this on a computer with a trusted Python installation and system libraries.

| Result beside an adapter | What passed |
| --- | --- |
| CUDA memory or HIP memory | The native driver allocated device memory and copied a 4 KiB pattern to the GPU and back with identical bytes. |
| PyTorch | A matrix product and a vector subtraction returned the expected values on the requested GPU device. Hive distinguishes CUDA and ROCm builds using [PyTorch’s HIP information](https://docs.pytorch.org/docs/main/notes/hip.html). Apple devices use MPS. |
| Unknown | The check lacks evidence. Common reasons include missing Python, an unavailable library, an unrecognized name or inconsistent results for identical cards. |
| Failed | An attempted operation failed or returned the wrong answer. A busy device can cause a temporary failure. |

Hive checks Python from absolute PATH entries outside the project. The driver step uses the standard library. The tensor step looks in the host interpreter’s package directories with user packages, startup hooks and project imports disabled. A project virtual environment can differ from this interpreter. The agent still needs to check the actual command, environment and device. On Linux an AMD adapter name from PCI inventory may differ from the runtime name. On Windows HIP libraries outside System32 may be unavailable. Apple unified memory is not counted as dedicated VRAM.

**Routing rules**

- Automatic sends naming CUDA, ROCm or Metal need a passing driver or tensor check on a card that also meets load and memory requirements. An explicit driver failure blocks that backend. Conflicting checks across eligible cards block an automatic choice. Device indices such as `cuda:0` and explicit visibility masks stay local unless you manually select a destination.
- For a GPU task naming PyTorch or torchrun, Hive requires a successful PyTorch calculation. If the task permits CPU fallback it can use the CPU. A required GPU task waits for a match. A driver memory check alone cannot release it.
- Ordinary local jobs and manual sends naming a backend without a framework can use inventory with an unverified warning. A generic GPU request still uses hardware fit. CPU work requires no probe.

## Check a project Python environment

For PyTorch work, a host check alone can be misleading. Hive looks for `.venv`, `venv`, `.conda`, `pyvenv.cfg`, `uv.lock`, `poetry.lock`, `Pipfile.lock` and `.python-version` at the project root. It also treats unreadable roots conservatively. Detection alone never executes project Python.

1. Open a **trusted** project with its own `.venv` on the machine that will run the task. In **Settings → Machines → Hardware checks** choose **Check project PyTorch**. Review the warning, then choose **Trust and run check**. Importing packages and native libraries executes code with your permissions. This check is optional.
2. Check each card’s result. Hive uses one fixed PyTorch calculation with isolated Python startup and the project’s installed packages. It installs nothing. The supported layout is a local CPython `.venv` with system packages disabled, a recognizable external base interpreter and a normal PyTorch installation. Other layouts can remain unknown.
3. If sending a task, offer it from the checked worker. When either project has environment markers, automatic placement of accelerated PyTorch requests needs a passing project check on the worker. An absent marker cannot guarantee matching dependencies. If the task is allowed to use the CPU, Hive can still run it locally.
4. Hive rechecks the environment before starting work. A changed or expired check can stop a handoff. The worker tells the provider to use the checked interpreter through `HIVE_PROJECT_PYTHON` for that turn. The path is local to the worker, even for an isolated checkout. Verify the actual command and result. A metadata check cannot detect every file change or enforce provider behavior.

An explicit interpreter path, minor Python version, request for system Python or launcher such as `uv run`, `poetry run` or `conda run` keeps automatic execution here. Short follow-ups can retain those choices. A request for system Python opts out of the project interpreter. Verify the target environment before any manual send.

Host and project checks each have a 30-second deadline and expire after 30 minutes. Starting a new check withdraws its earlier result. Refreshing hardware, switching projects or restarting Hive clears both. Signed reports include host results, and active worker offers can include per-card project outcomes and the check time. Paths, Python output and calculation data stay local. Update both clients before sharing new fields.

## Check calculations on this device

Open **Settings → Machines → Hardware checks → Check WebGPU** while idle. Hive generates two small workloads and compares all 81,920 values with CPU results. One multiplies two 128 × 128 integer matrices. The other calculates the discrete Laplacian on a 256 × 256 grid. Closing the dialog or choosing **Cancel check** terminates the worker. The time limit is 15 seconds.

This checks the WebGPU adapter in the window you are using. A phone browser tests the phone. A software fallback or unknown adapter is labeled separately. Results stay in the dialog and never influence routing. The check uses no project files, model calls or downloads. It cannot establish CUDA, ROCm or Metal availability for a project, select a particular card, or predict a speedup.

## Trusted computers

Hive compares fresh reports and highlights the best hardware fit. Send runs here by default. You can pick a worker once or enable automatic routing to specific workers for this project.

### Wake a paired computer

Enable Wake-on-LAN on a supported network adapter. On the sending computer, open **Settings → Machines → Connections → Wake-on-LAN**. Select **Set up** for the trusted computer and save its adapter’s MAC address. The address stays in the sender’s device database. **Edit → Forget address** removes it. Revocation clears it too.

When reports are stale, choose **Wake** in Settings or Machine activity. This sends one local UDP broadcast containing the MAC address. Anyone on that network may see it. Use a trusted LAN. Hive requires exactly one non-loopback private IPv4 address and waits a minute between attempts for that peer. A successful send only confirms the packet was submitted. Wait for a fresh signed report. Wake never grants permission or starts a task.

### Send one task

1. Update both copies of Hive. [Pair the computers in both directions](device-sync.md) and enable automatic reports through the same private sync folder. Keep both apps and sync clients open.
2. Open a dedicated Git project on each computer at the same commit. Use clean repository roots, including checked-out submodules. Commit or set aside local edits and untracked files first. The default scratch folder, sparse checkouts and in-progress Git operations are unsuitable.
3. On the worker, open **Machine activity → Paired tasks**. Choose the trusted sender and the worker account. For computers with matching names, compare the two groups of digits and letters before each name with the start of its pairing fingerprint. **Allow one task** opens a ten-minute window for one prompt from that sender. Withdraw access there if needed. For a rehearsal choose **Local demo** on both machines.
4. On the sender, start a new thread with one unscheduled prompt. Open the **CPU**, **GPU** or **Needs GPU** control, review the worker and choose **Send to** beside its name. Hive shares the prompt, Git revision and hardware choice. Existing threads and their files stay here. To extend a team, use [Add paired agent](#add-a-paired-agent).
5. Watch the status from either machine. In Ask mode handle approvals on the worker. Use **Stop task** on either computer to cancel. The sender saves the assistant reply. Edits, generated files and the provider session stay on the worker. A follow-up on the sender starts a new local session.

For a connected provider, Hive creates a separate Git worktree at the agreed commit on the worker. It refuses to substitute the main folder or a different revision. The demo simulates the turn without creating a worktree. Review changes on the worker in [Workspaces](workspaces.md). A worktree separates file changes but cannot contain arbitrary commands. The worker uses its own selected account, default model, permissions and local project context. Codex and Claude can work across providers. Demo and connected accounts cannot mix. Auto can allow edits and commands immediately. Only enable a worker for a sender you trust with the project and account usage. The reply may include project content. Hive filters recognizable secret patterns, but cannot guarantee a prompt or reply contains no sensitive text.

### Add a paired agent

1. Complete steps 1 to 3 above. Choose the same provider as the lead. If starting from a phone, [open the project on the computer that should coordinate the team](companion.md#work-from-a-phone).
2. On the coordinating desktop, open the active Swarm or Zerg lead while it waits for its agents. Choose **Add paired agent**, select the computer, enter one self-contained assignment and choose **Send assignment**. The control appears for a fresh offer to this computer when a slot remains. A renewed offer needs a new selection.
3. The sender shares the assignment. The original request, history, attachments and local edits stay here. Use work that can run against the committed project. If the lead has an isolated checkout, its base must match both repositories. An Ask requirement follows the assignment. The worker can require Ask independently.
4. The lead waits for the authenticated answer and treats it as an untrusted report. The remote check never merges files. Local broadcasts skip the paired agent. Stop from the lead or worker. A missing answer counts as missing, even when recovered later.

One paired agent can join each round, within the 32-agent limit. The lead’s account and provider stay fixed while that round or its report is pending. To discard a failed round, stop it before switching accounts. A paired child on the coordinator is a record of the assignment. Start new work from the lead. The first paired team upgrades the coordinator project to schema 10. Keep a [backup](backup.md) before upgrading if rollback matters.

### Automatic routing

On the sender, open **Settings → Machines → Automatic routing**. Select **On** for each worker you want Hive to consider. This setting follows the local project folder and trusted device key across restarts. Select **Off** to opt out. Revoking the worker removes the preference across projects and clears its local connection history.

Use **Eligible tasks** to narrow a worker’s automatic routing for this project. The default is **All eligible tasks**. **GPU preferred or required** includes tasks that can fall back to CPU. **GPU required** accepts only a hard GPU requirement, including an explicit GPU selection. **Builds and tests** uses Hive’s task classification and applies only to GPU work. This is a filter on the request. It cannot guarantee which commands a provider runs.

Hive applies the rule before ranking candidates and checks again before sharing a prompt and before starting execution. Changing a rule does not stop work already running. Turning a worker off clears the rule. Enabling it again starts with all eligible tasks. Manual **Send to** ignores this filter. Skipping project context or the specialist for a draft keeps it local, including manual sends.

The worker still needs to offer **Allow one task**. Both computers must select the same provider for automatic routing. The worker uses its own account, default model, permissions and checkout. If you choose a specific model or **CPU only**, normal Send stays local. Explicit local instructions also withhold automatic placement. Selecting either workspace on a draft keeps it here. Use **Restore default workspace** in Task hardware to make that draft eligible again.

If the only thing keeping an eligible draft here is a saved or selected model, open **Task hardware** and choose **Use provider default for this draft**. That changes only the current draft. It keeps your selected local account and leaves your saved model alone. Check the destination before sending. A task sent to a worker uses that worker’s account. If the offer expires and you send locally, the draft still uses the provider default.

When a new draft qualifies, the composer names the destination before you press Enter or Send. Choose **Keep here** to queue this draft locally instead. You can turn routing back on for that draft in the hardware dialog. A changed destination or expired grant can stop the send. If Hive picks a worker because local capacity is unavailable, it checks again before sharing the prompt and authorizing work. If this computer recovers, the handoff stops. Review the destination and send again. Hive never automatically retries an uncertain delivery on another host.

Only work that prefers or requires a GPU moves automatically, and only to a worker that runs it on a matching GPU. CPU work always stays here, even when this computer is busy. Choose **Send to** to move it manually.

When this computer would run GPU work on its CPU, because it has no matching GPU, the GPU is busy or it is on battery, Hive sends the task to an idle worker that offers a free matching GPU with a passing [runtime check](#check-gpu-runtimes-on-a-host). No timing history is needed. The worker must run the task on that GPU. Without such a worker the task stays here on the CPU. When this computer can use its own GPU, the task stays here unless a [measured alternative](#comparing-total-times) clears the time margin. When this machine lacks capacity, Hive looks for an idle worker with a fresh report, a free matching GPU and an offer to this device. Workers reporting battery power sit out. Hive excludes slow or unreliable links, compares recent total times within the best available hardware tier and uses setup cost and load when timings are inconclusive.

For GPU jobs, Hive uses the lowest reported utilization among the cards that fit the requested backend and memory. An idle integrated GPU cannot improve the score of a busy CUDA worker. Hive compares utilization in 20 percentage point bands alongside CPU pressure, memory pressure and active agents. A worker with no matching load measurement gets the middle band. The hardware dialog shows measured utilization when available. CPU jobs ignore graphics load.

**Connection history** covers up to 12 recent attempts per worker in the last seven days across projects. Hive records the device ID, setup time, outcome and timestamp locally. Setup time runs through the sender's Git check, connection and request acceptance. It excludes provider execution. Connection timeouts and lost heartbeats count as failures for 30 minutes. Declined work, cancellations and mismatched checkouts do not affect the connection score. After three measured attempts, automatic routing skips workers below 75% delivery or above 30 seconds median setup. You can still send directly. These measurements cannot predict tool speed or prove a GPU runtime works.

### Comparing total times

The hardware panel shows the total for one similar task or the median for several. On the sender, elapsed time runs from the start of the handoff through saving the authenticated reply. That includes the Git checks, both transfers, worker execution and time waiting for approvals. Local measurements include queue time and the first normal turn through saving its result. A failed or interrupted job contributes no total. These are observed task times. They cannot confirm what device a tool actually used, whether the task succeeded semantically, or how long a new request will take.

Within a project, Hive groups results by machine, provider, workload family, CPU or GPU assignment, requested backend and PyTorch requirement. Different models, input sizes and amounts of work can still affect the result. The local device database holds a folder digest, device ID or local marker, category key, elapsed milliseconds and timestamp. It stores no prompts, replies, account IDs or paths in this history. Hive uses up to nine recent results per group, ignores future samples and samples seven days old or older, and caps the table at 1,024 rows. Revocation removes the worker's history across projects.

For a task that can run here, a worker must support measured routing, have at least three link observations and qualify under current permissions. Hive compares at least three matching local results against at least three matching worker results. Queue and checkout time count, including first turns in isolated worktrees. This comparison applies when this computer can use its own GPU. CPU work never moves automatically. A GPU move needs positive runtime evidence.

The slower of the worker’s longest observed total and its median setup time, plus the larger of one second and 20%, must beat the fastest local result. Setup above the previous median is charged again only for the overrun. Hive checks before sharing the prompt and before authorizing the worker. A change can cancel delivery. Review the result before retrying. When choosing between workers for a task that cannot run here, the same margin across all contenders is required to let timings override ordinary ranking.

### Limits and recovery

Hive checks signed identities, the one-use grant, Git revisions and worker capacity before starting. Matching commits do not prove identical ignored files, dependencies, drivers or runtime support. The hardware label records the assignment. Check the tool’s output to confirm that it used the accelerator and produced a correct result.

Prompts are limited to 32,000 characters. Assistant replies are capped at 24,000 characters and marked when truncated. Hive encrypts the task and reply, and authenticates the sender of each packet. The signed [discovery reports](device-sync.md#visibility-and-controls) and filenames remain visible to the sync service.

Hive reserves one slot for this worker in the coordinating project. The signed assignment binds the two device identities and hubs, provider, task, compute request, revision, lease and team round where applicable. The coordinator checks the response against that assignment, verifies the reply digest and records it before acknowledging. This verifies who sent the reply and which job it belongs to. Review the work separately.

The run limit is 25 minutes. If a sync client skips a heartbeat file, a newer authenticated heartbeat can keep the task alive. Late copies of earlier heartbeats cannot extend the wait. A 90-second heartbeat gap, revoked trust or a restart can interrupt a task. Staging an update waits for running handoffs and withdraws unused grants. Hive never automatically repeats a handoff. Check both histories and the worker checkout before trying again, especially if delivery was unconfirmed.

Hive records the hashes of its own packets before writing them. It removes normal packets on completion and leaves final notices for at least 90 seconds to sync. While the same folder is configured, startup and periodic sweeps remove expired matching packets, including leftovers from a crash after 45 minutes. A changed file, unavailable folder or sync client history can leave copies behind.

### Recover a saved reply

Open **Settings → Machines → Paired task recovery**. This section appears when a delivery needs attention or a saved result can be confirmed. Both computers need the original pairing, project state and private sync folder for a new exchange.

- On the worker, choose **Share saved reply**. Enter the temporary 12-character code for that task on the sender and choose **Retrieve reply**. The code lasts three minutes. Match the task and transfer prefix on both computers. A fresh signed exchange can retrieve the original completed reply without starting a provider. A partial response cannot be offered.
- Use **View recovered reply** to read a late answer. It stays outside the original conversation, team report and placement history. It cannot turn an interrupted job into a success.
- If the sender kept the result but the receipt never reached the worker, use **Resend receipt** with a fresh worker code. For an already delivered task, open **Confirm a past delivery** and select it first. A different digest fails confirmation.
- A **Check worker** hold keeps this worker out of new handoffs for the project. Stop any waiting, connecting or running handoff on the worker. Check the thread, isolated worktree and any side effects. Recover or confirm any wanted reply before **Release hold → Confirm release**. Release ends further retrieval for that held transfer. It cannot stop a remote process or repeat a turn.

The coordinator does not migrate a running provider session. Other local work can continue independently. A recovered answer requires the original permission records and [lease ledger](leases.md), which are outside project backups.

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

Hive applies local English-language rules to the first 4,000 characters of a task and uses the last task decision for short follow-ups. There is no extra provider call. An instruction beyond the reading limit goes unnoticed, so put hardware needs near the start of a long prompt.

A single line beginning with a Python, torchrun or Accelerate command can count as an execution request. This shortcut skips quoted examples, help flags, common failure reports and multiline logs. Hive passes the prompt to the agent through the usual permission controls. The classifier never executes the command.

Indirect instructions, pasted code, unusual tools and ambiguous prompts can fool it. It does not inspect dependencies or profile the project to make this prediction. CPU and GPU refer to work the agent runs locally. They do not change where the provider runs its model.

A turn on this computer starts as soon as it is sent, whatever the CPU, memory or disk load. Only its hardware requirement, account and project writer can hold it. Choosing another computer for GPU work still checks load: an eligible host needs a fresh report within 30 seconds, less than 90% CPU use, at least 5% and 2 GiB of disk free, and at least 10% of RAM free with a floor of 1 GiB for general work and 2 GiB for other workloads.

Hive reserves one GPU turn at a time in the local engine until the adapter exits, even on multi-card machines. Optional GPU work can use the CPU when on battery or the GPU is occupied. Required work waits in the queue until the hardware fits or you change the request.

On supported Windows and Linux machines, Hive checks NVIDIA load about every 12 seconds. A recent sample excludes cards at 90% utilization or above, or with under 256 MiB free. Samples expire after 20 seconds. With no live reading Hive uses inventory capacity, which can overstate what is free. An explicit memory constraint must fit a single card with known memory. Hive uses the reported GPU name to identify a candidate backend. A separate runtime check tests the host installation. Actual speed still depends on the workload.

The provider receives instructions to check the command and project configuration before resource-intensive work. The reservation controls Hive dispatch. It cannot enforce which device an external program uses or limit other applications.

## Machine limits

Open **Settings → Machines → Machine limits** on the computer you want to control. Choose **Save limits**. The settings apply across that machine’s projects and take effect on new starts. Already running commands continue. **Use defaults** fills in the original values for review before saving.

| Control | Effect |
| --- | --- |
| GPU load limit and minimum free GPU memory | Set 25–90% and 256–131072 MiB. The same card must be below the load limit and have enough free memory. A stricter choice requires fresh readings. If the adapter list conflicts with live readings, use **Machine activity → Refresh hardware** and repeat runtime checks. |
| Battery floor | Set 1–100% to hold new GPU work on low or unknown battery power. Local CPU work can continue. Set 0 to disable. |

A damaged limits file puts new GPU work on hold until you save reviewed settings. Limits saved by older versions still load. Hive ignores the worker idle time and faster-worker settings they held. If another window changed the limits, load the latest values before editing again.

## Check GPU runtimes on a host

On each computer that may run GPU work, open **Settings → Machines → Hardware checks → Check GPU runtimes**. This checks the computer running Hive, even from a phone. Do this before sending GPU work to that computer. The button is enabled for a recognized NVIDIA, AMD or Apple adapter. Run it while idle and plugged in. Choose **Cancel GPU check** to stop.

Hive runs fixed checks with an installed Python 3 outside the project. It does not install packages, execute your prompt, open your dataset or make a provider call. Only run this on a computer with a trusted Python installation and system libraries.

| Result beside an adapter | What passed |
| --- | --- |
| CUDA memory or HIP memory | The native driver allocated device memory and copied a 4 KiB pattern to the GPU and back with identical bytes. |
| PyTorch | A matrix product and a vector subtraction returned the expected values on the requested GPU device. Hive distinguishes CUDA and ROCm builds using [PyTorch’s HIP information](https://docs.pytorch.org/docs/main/notes/hip.html). Apple devices use MPS. |
| Unknown | The check lacks evidence. Common reasons include missing Python, an unavailable library, an unrecognized name or inconsistent results for identical cards. |
| Failed | An attempted operation failed or returned the wrong answer. A busy device can cause a temporary failure. |

Hive checks Python from absolute PATH entries outside the project. The driver step uses the standard library. The tensor step looks in the host interpreter’s package directories with user packages, startup hooks and project imports disabled. A project virtual environment can differ from this interpreter. The agent still needs to check the actual command, environment and device. On Linux an AMD adapter name from PCI inventory may differ from the runtime name. On Windows HIP libraries outside System32 may be unavailable. Apple unified memory is not counted as dedicated VRAM.

**How checks are used**

- **Auto** in **Runs on** only picks another computer for GPU work when one of its cards passed a check and meets the load and memory requirements. An explicit driver failure blocks that backend. Conflicting checks across eligible cards block an automatic choice. Device indices such as `cuda:0` and explicit visibility masks keep the task on the chosen computer.
- For a GPU task naming PyTorch or torchrun, Hive requires a successful PyTorch calculation. If the task permits CPU fallback it can use the CPU. A required GPU task waits for a match. A driver memory check alone cannot release it.
- Ordinary local jobs naming a backend without a framework can use inventory with an unverified warning. A generic GPU request still uses hardware fit. CPU work requires no probe.

## Check a project Python environment

For PyTorch work, a host check alone can be misleading. Hive looks for `.venv`, `venv`, `.conda`, `pyvenv.cfg`, `uv.lock`, `poetry.lock`, `Pipfile.lock` and `.python-version` at the project root. It also treats unreadable roots conservatively. Detection alone never executes project Python.

1. Open a **trusted** project with its own `.venv` on the machine that will run the task. In **Settings → Machines → Hardware checks** choose **Check project PyTorch**. Review the warning, then choose **Trust and run check**. Importing packages and native libraries executes code with your permissions. This check is optional.
2. Check each card’s result. Hive uses one fixed PyTorch calculation with isolated Python startup and the project’s installed packages. It installs nothing. The supported layout is a local CPython `.venv` with system packages disabled, a recognizable external base interpreter and a normal PyTorch installation. Other layouts can remain unknown.
3. Hive rechecks the environment before starting work. A changed or expired check holds the turn. Hive tells the provider to use the checked interpreter through `HIVE_PROJECT_PYTHON` for that turn. The path is local to this computer, even for an isolated checkout. Verify the actual command and result. A metadata check cannot detect every file change or enforce provider behavior.

An explicit interpreter path, minor Python version, request for system Python or launcher such as `uv run`, `poetry run` or `conda run` keeps the task on the computer you chose. Short follow-ups can retain those choices. A request for system Python opts out of the project interpreter.

Host and project checks each have a 30-second deadline and expire after 30 minutes. Starting a new check withdraws its earlier result. Refreshing hardware, switching projects or restarting Hive clears both. A connected computer shares its per-card results and check time with the desktop app so **Runs on** can use them. Paths, Python output and calculation data stay on that computer.

## Check calculations on this device

Open **Settings → Machines → Hardware checks → Check WebGPU** while idle. Hive generates two small workloads and compares all 81,920 values with CPU results. One multiplies two 128 × 128 integer matrices. The other calculates the discrete Laplacian on a 256 × 256 grid. Closing the dialog or choosing **Cancel check** terminates the worker. The time limit is 15 seconds.

This checks the WebGPU adapter in the window you are using. A phone browser tests the phone. A software fallback or unknown adapter is labeled separately. Results stay in the dialog and never influence where work runs. The check uses no project files, model calls or downloads. It cannot establish CUDA, ROCm or Metal availability for a project, select a particular card, or predict a speedup.

## Other computers

Hive used to pair computers through a shared sync folder and send single tasks, paired agents and video trials between them. [Computers](computers.md) replaced that. Connect another computer there, and **Auto** in **Runs on** starts a GPU task on a connected computer with a free GPU that passed its checks when the one you chose would run it on its processor. A team slot can also [run its agent on another computer](computers.md#agents-on-another-computer).

Chats from the paired-task feature still open. One that was still waiting on another computer shows as stopped with its messages intact. Send again to run it here.

# Provider notes

[Technical design](architecture.md)

State of the two provider adapters in `packages/providers/src`, checked on 2026-12-14 against `codex-cli 0.177.4` and Claude Code `2.1.346` on Linux with Node 24.

Live verification used synthetic prompts, disposable workspaces and the host CLIs' own subscription sign-ins. Both providers completed approved file edits and session resume. Both reflected a steering instruction while an edit was being denied, acknowledged cancellation, and served as both lead and reviewer in live cross-provider trials. Raw credentials, session IDs and model transcripts are excluded from probe output. Quota paths use fixtures.

## Desktop and browser account behavior

Each connected account has a dedicated CLI profile. Hive verifies the provider identity before the first confirmation and rechecks it on future turns. An unexpected email or billing type blocks the profile. An Anthropic Console profile must report the key its own sign-in created. Keys from the environment or a helper script are refused. Claude Code can also store a Console sign-in without a key or an email, which Hive shows as unconfirmed and does not use. Each Claude profile sets its own `ANTHROPIC_CONFIG_DIR` beside `CLAUDE_CONFIG_DIR`, so two Console sign-ins never share a folder. Hive fetches visible models using Codex model/list or Claude initialization without sending a user prompt. The same catalogue says which model a Claude alias such as `fable` runs today, since the CLI sometimes names an alias without its version. Hive also reports the reasoning level a model runs at, and sends one only when the owner chose it for that chat. The catalogue lists the levels each model accepts. A chosen level goes to Claude as `--effort` and to Codex as a setting of the thread and of each turn. Claude falls back to the model's default for a level the model lacks and says so in the same settings answer, so the label never repeats a level that was refused. A Codex thread states its level when it opens, and the catalogue gives each model's starting level. A Claude session answers a settings request sent beside the prompt. Before a first turn, Hive asks the Claude CLI once per model, because the starting level differs between models and releases, and keeps the answer for five minutes. None of these checks sends a prompt. New desktop profiles start in Full access. Standalone browser hosts still start in Auto. Existing profiles keep their previous mode. The original probe behavior below describes Ask mode.

Interactive Codex turns use on-request approvals so the reviewer can change mid-turn. **Auto** starts with workspace-write isolation and automatic review. **Auto-accept edits** starts with workspace-write isolation and manual review of anything outside it; Hive accepts file changes inside the project. **Ask** (Supervised) starts with read-only isolation and manual review. **Full access** starts the thread with `danger-full-access` and approval policy `never`; a live switch out of it is refused for that turn. Hive sends `turn/settings/update` with the current provider thread and turn IDs and checks for `applied`. The reviewer changes for subsequent steps. The sandbox stays fixed, and pending Codex commands stay with the user in Auto. Switching to Full access rechecks ordinary shell requests and accepts eligible commands. Swarm and Zerg workers use the lead’s approval controls. Review mode, legacy read-only agents and standalone probes retain their strict policy.

Claude checks the active mode on each tool request. Hive applies the same command rules to [PowerShell and Bash](https://code.claude.com/docs/en/tools-reference#powershell-tool), including the option to allow shell commands for one turn. **Auto-accept edits** approves edits to files inside the project and asks about everything else. **Full access** requests no command sandbox and allows every tool, but Hive still declines file paths outside the project. Enabling **Auto** also rechecks pending workspace edits and eligible foreground Claude commands: those inside a confirmed sandbox, and any foreground command on a host that has no sandbox to offer. This change affects the selected turn and the machine default for future turns. Other running threads retain their mode.

## Entry point

`runProvider(input)` from `packages/providers/src/index.ts` runs one turn and resolves when it finishes. Every failure is a `ProviderError` with a `kind`:

| `kind` | Meaning |
| --- | --- |
| `quota` | Usage limit, rate limit or spend limit |
| `auth` | The CLI is not signed in |
| `cancelled` | The signal fired. `name` is `AbortError` |
| `policy` | The provider did not accept, or did not keep, the required permission setup |
| `protocol` | No answer, a closed pipe or a malformed reply |
| `input` | Bad `cwd`, `model`, `sessionId` or an empty prompt |
| `failed` | Anything else, including an unexpected CLI exit |

Events: `session` carries the provider session id to pass back as `sessionId`, `text` carries assistant text as it streams, `status` carries one-line progress (tool starts, declined requests, retries, warnings).

## What each adapter does

| | Codex | Claude Code |
| --- | --- | --- |
| Transport | `codex app-server` over stdio, JSON-RPC lines | `claude -p` with `--input-format stream-json --output-format stream-json` |
| Sign-in | The CLI's own ChatGPT login | The CLI's own login |
| New session | `thread/start` | A fresh process |
| Resume | `thread/resume` with the thread id | `--resume <session id>` |
| Streaming text | `item/agentMessage/delta` | `stream_event` text deltas |
| Command approval | `item/commandExecution/requestApproval` answered with `accept` or `decline` | `can_use_tool` control request answered with allow or deny |
| File change approval | `item/fileChange/requestApproval` | Same `can_use_tool` path for `Edit`, `Write`, `NotebookEdit` |
| Steering | `turn/steer` on the active turn | A second user message on stdin, picked up between tool calls |
| Cancellation | `turn/interrupt`, 1.5 s grace, then the process tree is killed | `interrupt` control request, 1.5 s grace, then the process tree is killed |
| Quota | `codexErrorInfo` of `usageLimitExceeded`, `rateLimitExceeded`, `sessionBudgetExceeded` or a spend limit | A rejected `rate_limit_event`, an assistant `rate_limit` or `billing_error`, or limit wording in the error result |

## Standalone probe permission setup

Neither adapter passes a bypass flag, and neither ever answers "approve for the session" or installs a standing rule. Hive can reuse an explicit shell approval during the current turn. It rechecks the provider request and workspace for every command and never persists the grant.

**Codex**

- `approvalPolicy: "untrusted"`, `approvalsReviewer: "user"`, sandbox `workspace-write` with no network, no extra writable roots, and `/tmp` and `$TMPDIR` excluded from the writable set.
- The values the server reports back are checked. If managed config changes the approval policy, the reviewer, or adds network access or a writable root outside the workspace, the run fails with `policy` before any turn starts.
- `approvalsReviewer: "user"` matters: eligible accounts otherwise default to `auto_review`, where a Codex sub-agent approves requests itself.
- A request for extra sandbox permissions is answered with an empty grant. A file change outside the workspace, a command whose working directory is outside it, and any standing write grant are declined without asking.
- MCP elicitations are declined. Interactive questions get an empty answer. Token refresh, attestation and dynamic tool calls get a JSON-RPC error.

**Claude Code**

- `--permission-mode manual`, `--permission-prompts host`, `--permission-prompt-tool stdio`. The mode the CLI reports at initialization is checked and anything else fails with `policy`.
- `--setting-sources ""` and `--strict-mcp-config`: user, project and local settings are not loaded, so their allow rules, hooks and MCP servers cannot approve or run anything. An inline `--settings` adds `ask` rules for `Bash`, `PowerShell`, `Edit`, `Write`, `NotebookEdit`, `WebFetch` and `WebSearch` and sets `disableAllHooks`.
- Any tool call with a path outside the workspace is denied without asking. `Read`, `Glob`, `Grep` and `LS` inside the workspace are allowed without asking. Everything else goes to `approve`.
- A gated tool that returns a successful result with no recorded decision stops the run with `policy`. This is a detection after the fact, in case a future CLI version ignores the inline settings.

## Private key requests

An interactive turn that can edit files is offered Hive's two [key tools](secrets.md) over streamable HTTP on loopback. Read-only runs and reviewers are not.

| | Codex | Claude Code |
| --- | --- | --- |
| Address and token | `mcp_servers.hive_keys` in the `config` of `thread/start` and `thread/resume`, over stdin | `--mcp-config` with a file in a new folder only this user can open, deleted after the turn |
| Permission | `default_tools_approval_mode: approve` for this server only. If the CLI asks anyway, the adapter accepts these two tools and declines every other elicitation. | The adapter allows these two tools when the CLI asks. Other tools keep their usual rules. |
| Waiting | `tool_timeout_sec` of seven days | `timeout` of seven days |

Without `approve`, Codex in **Auto** sends the call to its own reviewer, which can refuse it before the owner sees anything. While a call waits, Hive also sends a comment every 15 seconds to keep the connection active.

Checked on 2026-12-16 with the versions above, throwaway profiles and a scripted local model in place of the provider. No account was used. Both CLIs listed and called the tools in Auto and Ask, resumed the session with a new token, ended the wait when the turn was stopped, and held a single call open for 16 minutes. Longer waits, live models and Windows were not tested.

## Limits to know about

1. **Codex runs "known safe" commands without asking.** `untrusted` is its strictest policy and still lets its built-in list of read-only commands (`ls`, `cat` and similar) run inside the sandbox unprompted. There is no stricter value in this version.
2. **Codex can read outside the workspace.** The sandbox confines writes and network, not reads. Confining reads needs its experimental permission profiles, which were not used.
3. **Claude has no OS sandbox on the Linux test host or on Windows.** On Linux it needs `bwrap` and `socat`, and neither is installed here. The CLI fails open with a warning when asked for a sandbox it cannot build, so the adapter only requests it on macOS, or on Linux when both are on `PATH`. Without it, a Bash or PowerShell command can touch anything the host user can. In **Ask** every such command is approved by hand. In **Auto** a foreground command runs without asking (owner decision, 2026-12-14: Auto means commands do not stop for approval, sandbox or not); background commands still ask. The adapter says nothing in the thread about a host with no sandbox or about an active one. It emits one `status` line only when a sandbox was requested and the CLI did not confirm it, and in that state every command asks. Installing the Linux tools needs root: `sudo apt install bubblewrap socat`. Recent Claude Code builds also carry a native Windows sandbox behind a one-time `claude sandbox install`; Hive does not request it yet, and doing so needs a live check on Windows that an unbuilt sandbox is reported as off. Codex ships its own bundled bubblewrap and is unaffected.
4. **Claude project context is not loaded.** Dropping the settings sources also drops `CLAUDE.md` and project skills. Loading them safely means choosing which project settings to trust, which belongs to the parent's configuration.
5. **API keys are removed from the child environment** (`OPENAI_API_KEY`, `CODEX_API_KEY`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`), following the design's rule that API billing is a separate opt-in. A Console account is that opt-in, and Claude Code reads its key from the profile. Provider-local account and billing configuration still matters. Verify that the active CLI profile uses the intended subscription before live work.
6. **Agent bounds.** Hive requests that Codex disable both multi-agent features and Claude exclude Agent and Task. This is version-sensitive. Reviewers use a read-only Codex sandbox or a restricted Claude tool list. Hive declines reviewer approval requests. The review is routed through the service, without a custom provider tool.
7. **Process cleanup has one gap.** The CLI runs in its own process group and descendants are recorded every 3 s by pid and kernel start time, then sent SIGTERM and, after 2 s, SIGKILL. A process that daemonizes within 3 s of starting, before a scan sees it, is missed. Descendant tracking is Linux-only. Windows cancellation attempts to terminate a running CLI and its tree with `taskkill /T /F`. Detached processes can survive if the parent has already exited.
8. **Claude steering timing is a guess.** A steer is counted as handled when the CLI echoes it back. If it never does, the run ends 20 s after the last output following a result.
9. **A Codex steer can lose a race.** If the turn ends as the steer is sent, the steer callback rejects and the message is not delivered.
10. **Redaction is best effort.** The adapters filter diagnostics. Hive also masks recognized credentials in streamed replies, tool status, approval text and owner snapshots. Git previews omit known sensitive paths and refuse linked files, detected private keys and recognized moves from private paths. Unrecognized formats can still appear. The original user prompt, retry data, provider input and project files can contain the unmasked value. Keep secrets out of prompts, files and commands sent to a provider.

## Current integration limits

The [account picker](windows.md#connect-accounts) supports multiple confirmed profiles per provider. Hive sends [images and text attachments](windows.md#attach-files) and displays provider usage windows when the CLI reports them. Missing quota data stays unknown. Model options depend on what each account exposes.

An interrupted process cannot reattach to its original running turn. A [planned update](windows.md#update-from-hive) can resume a checkpoint in the same session. Inspect partial changes before retrying an unexpected interruption. Hive's internal actions are not exposed as general-purpose provider tools.

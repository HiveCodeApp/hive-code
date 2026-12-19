# Hive for Windows 11

## Install

1. Download [Hive-Setup.exe](https://github.com/HiveCodeApp/hive-code/releases/latest/download/Hive-Setup.exe) and open it. Hive goes into `%LOCALAPPDATA%\Programs\Hive` for your Windows account, with Start menu and desktop shortcuts. It needs no administrator rights and 64-bit Windows 11.
2. If Windows shows **Windows protected your PC**, choose **More info → Run anyway**. The installer isn't signed yet, so Windows doesn't know the publisher. Only do this for a file from the [releases page](https://github.com/HiveCodeApp/hive-code/releases/latest). PCs with Smart App Control turned on can block it completely.

Each release lists its checksums in `SHA256SUMS.txt`. To check a download, run `Get-FileHash .\Hive-Setup.exe` in PowerShell and compare.

Quit Hive before running a newer setup file over an older one. Remove it under **Windows Settings → Apps**. Projects, chats and settings stay in their own folders after an upgrade or removal.

**Without the installer:** download [Hive-Windows-x64.zip](https://github.com/HiveCodeApp/hive-code/releases/latest/download/Hive-Windows-x64.zip), extract all of it into a new folder you can write to and run **Hive.exe**. The smaller patch ZIP is for the updater only.

The desktop app includes its own runtime. Press Ctrl+O to open the project picker. Already cloned the project? Choose **Open folder** and select the folder that contains your files, such as **Desktop → MyProject**. You can open it without GitHub sign-in. If the files are in OneDrive, make sure they are available offline.

To download a project from GitHub for the first time, follow these steps.

1. If Git isn't installed, install [Git for Windows](https://git-scm.com/download/win) with Git Credential Manager and restart Hive.
2. On the repository page, choose **Code** then **HTTPS** and copy the link. Paste it into Hive and choose **Clone & open**.
3. Choose a location such as Documents and select **Clone here**. Hive creates a folder named after the repository and never overwrites an existing folder.
4. If Git asks you to sign in, use a GitHub account that can open the repository. For a private project, accept the owner's invitation first. Never paste a password or token into Hive.

**Repos from recent chats** suggests GitHub repositories from up to 20 eligible chats in the current project over the last 30 days. Select a connected account to see its suggestions. Turning off **Settings → Project context → Use in new threads** disables suggestions. Selecting a suggestion asks where to clone it. Nothing is cloned while browsing.

Beside **Find a thread**, the pencil starts a **New thread** and the folder opens **Projects**. Select a saved project to start a thread there. To save a new project, choose **Create project**, enter a folder name, click **Create & open** and select the parent folder. Use **Open folder** for a folder that already exists.

**New thread** opens a chat in the current project with the message box ready for typing. Other conversations keep their drafts. To work somewhere else, select the project name in the welcome question and choose another project or **Return to scratch**. Hive asks before switching if you have unsent drafts or work in progress.

**Open project** searches local folder names as you type. It checks up to three levels of Desktop, Documents and common code folders in your home directory. It skips hidden folders, links, dependency folders and the contents of Git checkouts. Choose **Open folder** on Windows to browse elsewhere. Type a new name and choose **Create folder** to start an empty project.

**Ask agent** sends your search and a shortlist of names to the selected connected agent for a read-only recommendation. This can use subscription quota. The agent can suggest a match or name a new folder. Select the suggestion and choose a parent folder to create it. A new folder stays local and does not create a GitHub repo.

**Saved projects** reopens the same local folder with its files, chats and project notes. Reopening does not pull or reset changes. Opening a GitHub checkout automatically moves matching conversations and attachments out of scratch. Hive matches a single GitHub owner and repo across the whole conversation and its reviewers. Mixed, unbound, active, queued, scheduled, isolated and transferred conversations stay in scratch. Disable project context in either location to prevent automatic moves. **Return to scratch** opens the remaining chats. Files created by earlier scratch runs stay in their original folders.

A moved chat keeps its full visible history. Its next turn starts a fresh session in the project folder. With project context enabled, the original account gets a bounded excerpt of the latest ten user and assistant messages to help continue the work. No attachment bytes or tool logs are included in that excerpt.

The last project reopens on launch. If its folder is missing, Hive falls back to scratch. Changing projects unloads the previous project and its schedules. By default, closing the window quits Hive. It asks before interrupting active work or an open terminal.

Every message you send starts right away, however many turns are already running and however busy the computer is. Click your computer in the sidebar to open **Machine activity** and see what is running.

In a Git project each new thread starts in its [own worktree](coordination.md), so threads do not overwrite each other. Threads you move to the project folder share its files. Turn off **Run threads together in the same folder** to let only one of those write at a time. Each new Codex or Claude scratch thread works in its own folder under `%LOCALAPPDATA%\Hive\state\scratch\<thread-id>`. Older scratch threads keep their original shared folder. Follow-ups wait for the current turn in that thread and reuse its files.

Look in the upper-left corner of the chat for errors, draft warnings and queue updates. A small ring counts down eight seconds before a temporary notice closes. Hover over a notice or move keyboard focus to it to pause the stack and reveal its close button. On a touchscreen, tap the ring to dismiss the notice. Queue controls and requests for a decision stay available.

When you return to the window, Hive briefly pauses commands while it refreshes the conversation. If the connection stays down, you can keep typing while Hive reconnects. Closing the warning leaves commands paused until Hive has a fresh copy of the conversation.

A thread queues only when something must finish first: a connected account, another thread writing the same folder, a GPU the task requires, a hardware check or an update. The upper-left corner shows the reason, and Hive starts the message as soon as it clears.

Hive opens in dark mode. Use the sun or moon in the top bar or open **Settings → Theme** to switch modes. Under **Chat text**, choose a font and adjust its size with **−** and **+**. The preview updates as you go. Hive remembers your choices on this device. **Reset** restores Inter at 14 px without changing the color mode.

Drag an empty part of the top bar to move the window, or double-click it to maximize or restore Hive. The buttons in the upper-right corner stay available while a dialog is open. On Windows 11, press **Windows + Z** to open Snap layouts.

## Terminal

Click the terminal icon in the top bar or press **Ctrl + backtick**. The bottom panel runs Windows PowerShell in the **project folder**. Switching threads keeps that same session, even if the thread works in a separate Git worktree. In scratch, the shell starts in the shared scratch folder. Check the prompt before editing. Commands you type run with your Windows permissions, independently of agent Auto or Ask settings.

Click an HTTP or HTTPS address in the terminal to choose **Open in Hive** or **Default browser**. **Ctrl + click** opens it in a panel on the right. **Ctrl + Shift + click** opens it in your default browser. Close the browser panel with its **×** or hide the terminal. For remote shells, `localhost` refers to the computer running Hive Desktop.

Use the down arrow or the shortcut to hide the panel without ending the session. A dot on the icon means a hidden session is still running. Use the trash button or type `exit` to end it. The panel asks before pasting text containing line breaks or control characters. Hive keeps up to 3,000 lines of scrollback in memory. PowerShell and tools you run can maintain their own history.

ChatGPT, Claude and GitHub sign-in use a separate terminal in this panel. Finish or end the current sign-in before starting another one. A successful login closes its panel automatically. Reopen the project terminal with the same shortcut. Browser authentication can still open a browser tab. Chat, the local web client and paired phones have no terminal input or output API.

An update waits for terminal sessions to end before restarting. Project changes and quitting stop them after the leave prompt. Hive does not restore interactive shell processes after quitting.

## Background and notifications

In **Settings → General → Desktop**, turn on **Keep Hive running when closed** to hide the window in the Windows system tray. The current project, its schedules and its terminal stay active while the PC is awake. Closing to the tray cancels dictation. Click the tray icon or launch Hive again to restore it. Right-click the icon and choose **Quit Hive** to shut down. Windows sleep suspends work. This setting does not start Hive at Windows login.

**Desktop notifications** is a separate opt-in. While Hive is out of focus, alerts cover approval requests, usage limits, interruptions and failures. They omit project names, account details, prompts and output. Alerts are grouped and limited to one per 30 seconds. Successful scheduled work stays quiet. Windows notification permissions and Do Not Disturb still apply.

## Recover an unsent message

After refreshing the workspace, open the conversation marked **Editing**. A new chat has its own Editing entry. Hive keeps separate message drafts for each thread and its team. Select team recipients again. If settings or permissions changed, check the destination before choosing **Review complete**. Reattach files and check the text before sending. A recovered new chat stays on this computer until you choose a worker again.

When a reply to Send goes missing, Hive checks the host for a receipt. A confirmed message can reopen its existing thread. An unconfirmed draft stays in the editor. Check the thread before trying the same message again. If a send to another computer was interrupted, check both computers. Clearing the draft starts a new message. If 64 messages are still unconfirmed, check the threads and resolve a draft before sending a new one. Stop and approval controls remain available.

Hive encrypts draft text in the current tab with a key held by the running service. This covers a reload or an unlock in that tab while the service is still running. A reload during a save can lose the latest keystrokes. Recovery excludes file contents and recorded audio. If storage is unavailable, keep the tab open until you send or copy your work.

If the service restarts, **leave the original browser tab open**. Unlock the same project at the same address with the original access key. On **Hive restarted**, copy the text still in memory before choosing **Reopen workspace**. Reopening discards those drafts. Hive never submits them for you. Check for existing messages and reattach any files before sending.

**Workspace changed** keeps the text hidden. Reconnect to the original project, choose **Check again** and unlock it. Closing or reloading the tab after a restart can lose the remaining text.

Quitting or switching projects warns about unsent messages. Hiding the app in the tray keeps the workspace open. A downloaded update waits while you have unsent messages, a send in progress or active dictation.

## Check workspace health

Open **Settings → General → About → Workspace health**. Check running and queued work, sleeping threads, schedules, pending decisions, account status and anything holding up a restart. Offline information can be out of date.

Under **Unsent drafts**, select a draft to return to its editor or copy the text if the thread is unavailable. A missing or retired thread can leave a draft behind. Move it to an empty **New thread** and review the destination before sending. Check team and worker drafts before moving a thread to another project.

**Copy diagnostics** puts a short report on the clipboard. It includes counts, build and connection status, update state and machine readings. It excludes draft text, thread titles, paths, account identifiers, files and logs. Hive uploads nothing.

### If Hive cannot save changes

Hive stops starting work in this project and asks running agents to stop. A tool or an agent on another computer may already have made changes.

1. Copy unsent text and keep the original attachments. Check the free space and write permissions for the project and Hive state folders.
2. Quit Hive fully from the tray, or stop the browser service. Keep the database and its companion files together. If a move was interrupted, preserve **both** project databases. Hive checks the copied history, team and attachments before removing the original.
3. Correct the storage problem before reopening. Saved queued work can start again. If Hive still cannot verify a move, preserve both copies and get help before changing either one.
4. Inspect the thread, changed files and any other computer that ran an agent before retrying an interrupted turn. Pending approvals expire. Waking a failed turn brings it back for review.

## Attach files

Place the cursor in **Message** and press **Ctrl+V**, click the paperclip or drop files onto the composer. Each attachment appears as a white chip with an icon. Attach first to put it at the front. Keep typing after it, or place the cursor between two sentences to insert another file. Click a thumbnail to enlarge it. Use the X on a preview to remove it.

Hive sends PNG, JPEG and WebP images as image inputs in message order. It inserts UTF-8 text files inline up to a shared 128 KiB budget. Other files get a temporary local path at the reference for the provider to inspect during that turn. Model support, file limits and tool permissions vary. The local demo displays attachments without interpreting them.

You can attach up to eight nonempty files totaling 12 MB per message. Queued follow-ups keep their files when you steer them. Swarm agents receive the task attachments. Sent files are stored in the local project database and backups. After the first attachment, use a version of Hive with attachment support to reopen that project.

## Connect accounts

1. On the first screen, click **Add provider** and choose **ChatGPT** or **Claude**. You can also try the local demo without an account. Hive remembers that choice. On later launches, the bees appear while Hive checks saved accounts, then your workspace opens. You can connect an account later in **Settings → Providers**. Install the corresponding official CLI if prompted and restart Hive.
2. For Claude, choose **Claude subscription** or **Anthropic Console**. Console charges your Console organization per token, separately from any subscription. Optionally name the profile, then click **Sign in**. Complete the provider’s login in the browser or terminal with your own account. If the built-in login fails, end it, choose **Show manual command** and run the displayed command in PowerShell.
3. Check the email and any plan information the provider returns, then click **Use this account**. Back in the account list, choose **Add provider** again to sign in to another account, even with the same provider. Choose **Continue to workspace** when you’re ready. Every profile has its own CLI directory. Your existing terminal login is separate. A profile keeps the email and billing type you confirmed. If a later sign-in differs, Hive stops using the profile. Some Console sign-ins give Claude Code no email. Hive can’t confirm whose account that is, so it won’t use it.
4. Choose a model in the composer. Use the ChatGPT or Claude icon to switch lists, search across providers, or star frequent choices. Hive combines matching choices across connected accounts. Select the badge next to a model to view available accounts, email addresses and plans in the side panel. In a narrow window, use the back arrow or Escape to return to your filtered list. The button names the model with its version and the reasoning level it runs at, such as Fable 5.2 Extra High. Under the list, the **Reasoning** slider has a stop for each level the selected model accepts and marks the one it starts at. Drag it or use the arrow keys, and the level applies to this chat when you let go. Hive remembers your last level per model on this device for new chats, and an existing chat keeps its own. After a turn, the button shows the level the provider reports, which can differ if the provider declined your choice. The CLI supplies the list, but the provider makes the final entitlement decision. If it rejects a model, select another or switch accounts before retrying. A switched account starts a fresh provider session. The old history remains visible locally. Review queued work before switching.
5. Use **Open project** to choose a trusted project. Install Git for Windows and choose a repository root for Git previews.

Open **Settings → Providers** to see all saved accounts on this computer. Select a row to finish signing in, change the local **Account name** and choose **Save name**, or choose **Remove from Hive** and confirm with **Disconnect**. Renaming keeps the same sign-in, billing type and threads.

Upgrading from the first build keeps your projects and threads. For a previous live thread, use **Select account** before continuing. Existing scheduled and queued work waits for a binding. Disconnecting removes the Hive link but leaves the CLI profile on disk. Keep the state folder private.

Each thread runs in one of four modes:

| Mode | What it does |
| --- | --- |
| **Supervised** | Asks before commands and file changes. |
| **Auto-accept edits** | Approves file edits in the project and asks before anything else. |
| **Auto** | Supported providers approve routine actions. Others still ask. |
| **Full access** | Allows commands and edits without prompts. Claude runs commands without its sandbox. Codex runs the turn with no sandbox and no approvals. File tools still stay inside the project folder. |

Choose the mode new threads start in under **Settings → Threads → Default mode**. A new chat also shows the mode below the message box, next to **Runs on**, so you can pick one for that chat before sending. Once the chat starts it keeps its mode, even if you change the default later. To change a running chat, use the mode beside the model picker. That changes the chat from now on and, where the provider allows, its current turn. Other chats keep their mode. Reviews stay read-only. The demo approval exercise always asks.

For a shell request, **Approve once** covers just that request. **Allow shell commands this turn** also covers other eligible commands already waiting and any that follow from this agent in the same turn. These commands can run outside the sandbox with your permissions. The choice expires when the turn ends, Hive restarts or you change modes. Separate network grants, private key requests and other agents are excluded.

Switching to **Auto** leaves pending Codex command requests for you to decide. Switching to **Full access** also approves eligible pending shell commands. Changing modes keeps the turn’s original sandbox. Codex turns started in **Supervised** use a read-only sandbox so writes require review. Turns started in **Auto-accept edits** or **Auto** keep workspace write access if you switch to **Supervised**. A Codex turn started in **Full access** can't get a sandbox back, so a stricter mode starts with the next turn.

**Full access** is the default on a fresh desktop installation. Only use it with projects you trust. Upgrading keeps your previous mode, even if you never changed it.

**Auto** allows project edits and ordinary commands. Claude commands run inside Claude’s command sandbox on a computer that has one. Hive does not request that sandbox on Windows, so in this app an Auto Claude command runs with your Windows account’s full access and without asking first. Codex uses [automatic review](https://developers.openai.com/codex/config-reference/#approvals_reviewer) for eligible escalations. On an unconfigured, unmanaged Windows profile, Hive requests the [unelevated Windows sandbox](https://developers.openai.com/codex/windows/) for the session. This fallback has weaker network isolation than the elevated sandbox. Hive keeps existing sandbox settings. The lead may still ask about actions that require manual review, including Claude commands that run in the background. **Supervised** routes provider approval requests to you.

Replies appear a paragraph at a time. Long passages and code arrive in smaller batches. Scroll up to pause automatic scrolling, then choose **Scroll to end** to follow the reply again.

Chat groups the lead’s tool calls by model between replies, even when subagents run commands at the same time. Expand a summary for individual calls, approvals and exit codes. Unknown models are omitted from summaries.

Each identified subagent has one row in the turn. Its provider logo, name, elapsed time and status stay together as it works. Open that row or the provider icons at the top right to read the subagent’s chat, including the lead’s instructions, replies and tool calls that the provider shares. **Parent thread** returns to your draft. Native subagent chats are read-only. Swarm agents open in their own threads.

The timer stops when the provider reports completion. **Turn ended** means Hive received no final status. Older chats group anonymous activity by provider and request because they lack individual agent IDs. Hive can only show messages it recorded.

Pending decisions appear above the composer. Expand **Decision needed** to inspect a request. Hive declines manual approval requests from nested agents and groups them with tool activity. If you send a follow-up while the agent is working, it waits in the queue. Choose [**Steer ↗**](coordination.md#steer-a-queued-message) above that message to send it to the running agent. If the agent is waiting for another thread, this ends the wait and runs your message first.

## Update from Hive

Hive checks for a new release when it opens and every four hours while it runs. It only tells you: an amber dot on the circular arrows at the lower left means an update is available. Hover over them to see the versions, then click once to download and install it. You can also click the arrows to check right away. A green check appears for two seconds if Hive is already current or after the updated workspace reopens.

Checking needs no account and sends nothing about you beyond the web request itself. The [update feed](../apps/desktop/src/feed.ts) reads a small file from the latest release that names the version, size and SHA-256 of the patch. That file is signed with a key only the release workflow holds, and Hive refuses anything that doesn't match. The signature covers updates from inside Hive. It doesn't cover a setup file you download by hand.

An update replaces the application archive and keeps the same Electron runtime. When a release needs a newer runtime, the arrows open the download page instead. Run the new setup file there once. If a download is interrupted or receives no data for 15 seconds, Hive retries it once. If that also stalls, the arrows return to their first state.

You can update while threads are running or waiting for approval. Hover over the moving bars to see download progress or what Hive is waiting for. After download, Hive pauses new dispatches while running threads continue. Finish dictation and send or clear drafts in all threads. Workspace operations and hardware checks finish before installation. Clicking the bars has no effect.

After a successful patch, Hive checks the installed Codex and Claude Code tools before resuming work. This can update the same tools you use in a terminal. Hive updates npm installations in place and uses the built-in update command for supported native installations. It skips missing tools. Launching Hive normally or just checking for a build leaves providers alone.

Hover over the arrows after restart to see provider versions. **Update unverified** means Hive could not confirm a provider update, for example because of a timeout or an older CLI that needs a manual upgrade. Hive still opens your workspace.

Hive reopens the selected conversation as soon as its local history loads. You can read earlier messages while Hive checks saved accounts. If you scrolled up, Hive restores your scroll position. If you were at the end, it keeps following new replies. **Resuming after update** marks unfinished work whose original prompt is already in the chat.

Once the installer verifies the patch, Hive saves all unfinished turns together before stopping their processes. After restart, each thread resumes ahead of its queued follow-ups, using its original account, workspace and saved provider session when available. The sidebar timer keeps counting from when work first started, including time spent updating. A queued follow-up gets its own timer when it starts.

Hive supplies the original task and recent progress and asks the agent to check existing results before doing more work. A continuation uses a new provider turn and may consume subscription usage. If the account is unavailable, reconnect it to continue. Pending approvals expire and require a fresh decision if the action is still needed.

During installation, a separate Hive window keeps the bees flying while the workspace restarts in the background. It stays open until the new workspace is visible. Hive checks startup with a disposable profile and restores the previous build if that check fails. Windows animation preferences control the bees. Queues, Swarm assignments and schedules continue from the saved state. A crash or forced close mid-turn still requires manual inspection. Older versions that wait for active turns must finish those turns to install this change.

### If the workspace does not reopen

If Windows blocks a rollback or the replacement window never opens, the update helper keeps the previous app archive in `resources/.hive-stage-…/previous.bin` under the affected installation. It contains app code. It cannot restore your chats, and the new version may already have upgraded the database.

Close Hive completely, preserve the state folder and check free space. Extract the latest full ZIP from the [release page](https://github.com/HiveCodeApp/hive-code/releases/latest) into a fresh folder. Open Hive there and verify your chats and files before retrying any work. Keep the old installation until these checks pass.

## Continue after a usage limit

By default Hive holds the affected turn until you choose **Resume**, set a wake time or switch accounts. [Sleep until reset](schedules.md#wait-for-a-usage-reset) offers a single retry when the affected profile has a usable reset time. For a standalone thread, **Switch to** lists other connected profiles, including those on the same provider. Confirming sends queued prompts to that profile in a fresh session using its default model. The existing chat stays visible in Hive. Scheduled runs on that thread also use its selected profile. Swarm participants and unfinished turns saved by the updater stay on their assigned accounts.

**Settings → Providers → Account drainage** is optional. Review the verified subscriptions on this computer, enable the setting and use the arrows to order them within each provider. Only use accounts you have permission to use for that project. A change to the list requires a fresh review. Console accounts with API billing are always excluded.

For a new Normal chat with automatic account selection, the composer shows the subscription order. Choose **Keep selected account** to stay on one account. Hive can start with an available subscription or retry the initial request if a quota rejection arrives before an approval, a reply, a tool call or token use. The CLIs name a session before the provider accepts a turn, so a new session by itself does not stop the retry, and that session is never passed to the next account. A retry on another account starts fresh. Earlier messages, approvals and project notes stay with the first account. If all subscriptions are full, the request waits for your decision.

Choosing an account or a saved model keeps that selection. Existing chats, restored drafts, phone requests, schedules, attachments, specialists and teams keep their assigned accounts. If Hive restarts during an automatic retry, review the queued request before resuming.

If the first request is rejected before any work begins, retrying can include the same project notes only on the same profile with unchanged settings. The retry leaves a single copy of the user prompt in the thread. See the [overnight rehearsal](overnight.md) for the tested scenarios.

## Run a Swarm

Use the [chat mode picker](swarm.md) to select Swarm or Zerg for parallel work in one checkout, Review for an independent check after work, or Persistent for repeated attempts. Expand the agent row to check accounts, models and focus before sharing a task.

## Work on independent changes

A new thread in a Git project starts from the current Git commit in a separate checkout. The main checkout keeps its uncommitted edits. Turn the worktree control beside the clock off to work in the project folder instead. Each thread sees [what the others are changing](coordination.md). Threads in separate checkouts can edit the same files in parallel. Use **Settings → Isolated workspaces** for paths, pins and cleanup. Open **Project changes → Compare workspaces** to see potential file overlaps. Choose **Review integration** to [combine up to three compatible workspaces](workspaces.md#review-integration) in a new local branch for testing before you merge. The first isolated thread upgrades the project database, which older builds cannot open. See [ownership, recovery and cleanup](workspaces.md).

## Play while agents work

Open the gamepad and choose **Pop out Arcade** from the gallery. The separate window has its own temporary game session. Close it to return to the inline gallery. Click **Waiting for you** or **Thread finished** in the header to bring Hive forward and open the thread. You can keep playing while a request is pending. If you were editing Settings, your draft stays open behind the decision panel.

Choose **Settings → Extensions** for the optional Pulse Pairs game, workload planner, file sharing and permission controls. See [Agent Arcade](hive-rush.md) and [Local extensions](extensions.md).

## Check usage

Open **Usage** from the small chart in the lower-left corner. Under **Tokens**, compare Claude Code and Codex across Hive projects on this machine. Pick a single account or **This project** to narrow the charts. Choose **7 days** or **30 days** and hover, focus or tap a day for its UTC breakdown.

**Breakdown** groups activity by model or day. Sort by tokens to see the most work by volume or turns to see the most frequent choices. If a provider switches models mid-turn, Hive counts the turn once and attributes subsequent tokens to the new model. Older readings without a model still count toward the totals.

Processed tokens include all input and output. Cached input counts cache reads. Uncached input includes writes, which **Tokens by type** breaks out separately when reported. Historical input totals retain any writes that were collected before separate tracking began.

Dollar values estimate the API equivalent in USD using [OpenAI](https://developers.openai.com/api/docs/pricing/) and [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) standard short-context text rates checked December 14, 2026. Subscription charges are separate. Estimates assume short cache writes unless Claude reports an hour-long write. Cache savings measure the discount on reads compared with regular input. Partial estimates include only models with known prices.

**Through Hive** counts tokens reported for that account across local projects, including the **This project** subtotal. These figures exclude other apps, other machines and turns without token readings. Hive reads only local metering records for this comparison. If a project is unavailable, Hive flags the totals as partial.

**Limits** shows how much of each account allowance remains, including usage outside Hive. The solid bar marks the remaining allowance. The vertical line marks the fraction of the window’s time remaining when Hive knows its duration and reset time. Hover for the exact reset time. The providers do not supply an account-wide token count here.

**Refresh** updates Hive totals and checks limits for all connected, verified Codex and Claude accounts from either tab, even when you’ve selected one account. It sends no prompts. If a provider can’t return a reading, Hive keeps the previous reading and reports the failed refresh.

## What Hive discovers

When you type a request, select the [task hardware indicator](task-hardware.md) beside the composer controls. Check why Auto picked CPU or GPU, or change the hardware choice. For a safe preview, type “Explain CUDA” and then “Train the model with CUDA” without sending either request. Locally queued GPU tasks wait until this computer qualifies or you change the task's preference.

To run work on another computer, add it in **Settings → Computers**. With **Auto** in **Runs on**, a new GPU task this PC would run on its CPU starts on a connected computer with a free GPU that passed its checks. See [other computers](task-hardware.md#other-computers) and [one Hive on several computers](computers.md).

Select your computer name at the bottom of the sidebar to open **Machine activity**. Hive asks the computer for system and processor details, memory, graphics adapters and battery information where available. It samples CPU, free memory and project drive space during execution. On supported NVIDIA cards, Hive also shows current utilization and free GPU memory. Select **Test H.264 encoding** to try compatible FFmpeg hardware encoders against twelve generated frames. The result applies only to that test, with no estimate of real project speed. Select **Render planner → Run benchmark** to [estimate render times](render-planning.md). This requires FFmpeg on PATH. Windows detection reads local CIM data and uses NVIDIA tooling where available. Hive leaves VRAM unknown when it lacks a reliable measurement.

This app runs on the PC itself. Installing it does not pair the PC with another computer, import credentials, expose a port on your network or move projects to the PC. To work with another computer, add it in **Settings → Computers**. See [one Hive on several computers](computers.md).

## Licenses and removal

Go to **Settings → General → About → Licenses and notices**. The reader opens with Hive’s Apache 2.0 license. Pick a dependency or type its name with the picker focused. Tab into the text to scroll with the keyboard. Notices load from the installed app. The portable directory also includes the Electron and Chromium notices.

Before removing Hive, preserve project files and worktrees, revoke connections and back up state. Follow [Stop or remove Hive](removal.md). A patch can leave older terminal files next to the app archive. Keep those files for rollback.

## Development

With Node 24.22 and pnpm 12.16.1 installed, run these commands from PowerShell in the cloned repository.

```powershell
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm desktop
```

Use `pnpm hive:doctor` to inspect local capabilities, `pnpm package:win` to produce the x64 folder, and `pnpm start` after `pnpm build` for browser-only mode. The desktop service uses loopback port 4318. The browser service uses 4317 by default. Use one service per state directory. The default Windows profile stores Hive state under `%LOCALAPPDATA%\Hive\state`. Keep that directory private and out of shared or synced folders. The browser unlock file is only created by browser mode.

See [testing](verification.md) and [how releases are made](releasing.md).

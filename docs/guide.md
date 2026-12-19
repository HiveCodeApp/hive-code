# Using Hive

[README](../README.md) · [Hive for Windows](windows.md) · [Teams](swarm.md) · [Architecture](architecture.md)

## Try it

1. Choose **Try the local demo** on the first screen and try **Try an approval**. Refresh before deciding. The same question should be waiting. Try `/key` for a [private key request](secrets.md), `/quota` for a pause or `/crash` for simulated interruption.
2. Use the [chat mode picker](swarm.md) beside the model to choose **Swarm**, **Review**, **Zerg** or **Persistent**. Select the active mode again to return to Normal. In Swarm or Zerg, choose **Edit agents → Lead decides** to let the lead solve a task alone or select a team. To wait for several agents, open **Parallel** on a later assignment and check each prerequisite. To give each writer a separate checkout, start a live Git thread with **Own worktree** and select [**Edit agents → Separate Git worktrees**](swarm.md#separate-git-worktrees). Review individual worker approvals from the lead chat. The sidebar shows the mode on each thread.
3. Use the clock to [schedule a prompt](schedules.md) once or on a repeating schedule. Select its next run to pause, edit or run it early. Open machine activity for load and running work. The Git button previews workspace changes, including changes made outside Hive. It filters common secret filenames, skips untracked directories and caps the list at 150 entries.

   Open **Thread details** in the upper right or press **Ctrl+Shift+B** (**Command+Shift+B** on Mac) for status, permissions, recaps and Git totals.

   Use the separate **Browser panel** beside it for a live website preview. Enter a local HTTP address such as `localhost:3000`. Drag the left edge to resize the preview or double-click to reset its width. Choose **Annotate** to pin feedback and add it to your draft. On Windows x64, you can also enter a web address or choose **Open in Hive** on a link to browse in the same right-hand space.
4. Press the microphone or hold **Ctrl+Shift+D** to dictate. Choose **Review** to edit the transcript or **Send** to submit the draft when transcription finishes. Open **Settings → General → Voice** for pause detection, project spellings and optional local playback. See [voice and model downloads](voice.md).
5. For live work, use **Settings → Providers** to create an isolated CLI sign-in. In browser mode run the displayed login command on the host. Confirm the email and plan, then choose a model and its reasoning level from the composer. New desktop profiles start in **Full access**, which allows commands without approval or a command sandbox. New standalone browser hosts start in **Auto**. To approve actions yourself, choose another [mode](windows.md) in **Settings → Threads → Default mode** or below the message box before you send. See [accounts and updates](windows.md).
6. In a Git project a new thread starts in its own worktree, from a committed snapshot, with its edits kept apart. Turn the worktree control off in the composer to edit the project folder directly, or change the starting choice in **Settings → Isolated workspaces**. Threads see [what the others are working on](coordination.md). Separate checkouts can edit the same files in parallel. See [isolated threads](workspaces.md) for ownership and cleanup. Choose **Project changes → Review integration** to combine compatible edits in a [local review branch](workspaces.md#review-integration). Manage pins, preview cleanup or enable seven-day retention in **Settings → Isolated workspaces**.
7. To start and steer work from a phone, open **Settings → Machines → Connections → Phone access**. [Pair a project](companion.md) over a trusted private tunnel. Open a worker to dictate, review and steer. A Control phone can also accept a [one-time computer transcription](voice.md#transcribe-one-message-on-the-computer). To work across computers, see [Using Hive on several computers](#using-hive-on-several-computers).
8. In **Machine activity → Render planner**, [benchmark H.264 and estimate render times](render-planning.md) using generated footage. The estimate leaves your media in place.

### Using Hive on several computers

In the desktop app, choose **Add a server** during account setup on **This PC**, or open **Settings → Computers**. Enter an SSH destination such as `user@server` or a name from your SSH config and choose **Check**. Compare the fingerprint with one you trust from the server or its administrator. If they match, confirm, name the computer and choose **Add server**. Choose **Install Hive** or **Update Hive** if prompted. If the server is newer, update the desktop app.

Select the computer at the bottom of the sidebar to switch computers or see machine activity. **Make preferred** chooses where Hive opens. Removing a connection leaves everything on the server. [Computers](computers.md) replaced the older machine pairing in **Settings → Machines**, which sent single tasks through a sync folder.

In a new chat, **Runs on** remembers your last choice on this device. **Auto** starts on your preferred computer unless it’s busy or can’t run the chat. You can also pick a connected computer. With attachments, choose **Auto** or the computer you’re viewing to send there. The first chat in a project can take a few minutes while Hive gets the files ready.

To move a chat and its agents, right-click the chat or open **Thread actions** in its header. Choose **Continue on…** and a computer. Hive stops safely, copies the chat and files, then opens the chat there. You can follow the move in the sidebar or the chat. If the connection drops, Hive can wait for it to return. If the move fails, choose **Try again** or **Dismiss**.

Each chat lists the computer that runs it. Select a chat to open it there. While that computer is offline, you can read the last saved copy. If you lose the connection during a turn, work continues on the server and Hive tries to reconnect. The project filter groups chats from the same GitHub repository.

In a saved copy, choose **Open on** followed by the computer’s name to return to the live chat, or **Continue here** to move it. If the computer is offline, check the saved time before confirming. When the other computer returns, Hive keeps its newer work there as a separate chat.

During account setup, select the computer name next to **Accounts on** to switch computers. To sign in on another computer, select the account during setup or in **Settings → Providers**, choose **Sign in** and follow the prompts in the terminal.

To stop sharing a project’s chats, open that project and choose **Settings → Computers → Keep on this PC** (on a server, **Keep on this computer**). Hive removes existing copies on the other computers. See [how shared chats work](computers.md).

### Keyboard shortcuts

When project selection is available, **New thread** lets you choose a saved project, open a folder, create a project or start a **General chat (no project)** in Scratch. Use General chat for questions or to sketch a plan. The usual agent permissions still apply.

On desktop, to keep planning in a new folder, finish any running work and send or clear drafts in the chat. Choose **Open project** then **Create project**, enter a folder name and choose **Create & move chat**. Hive moves the conversation and its team into the new project. Files stay in Scratch. **Create & open** starts fresh.

Press **Ctrl+N** for a new thread, **Ctrl+K** to find a thread or **Ctrl+,** to open Settings. On Mac, use Command in place of Ctrl. Some browsers reserve shortcuts such as Ctrl+N for their own windows.

In **Settings → Keyboard shortcuts**, click an action, press up to three keystrokes in order and choose **Save**. For example, press **Ctrl+J**, release it, then press **G** and **N**. Start with a modifier such as Ctrl or Alt, or a function key. When using a sequence, press each next key within 1.5 seconds. Hive flags conflicting sequences before you save.

Choose **Clear** to disable a shortcut or **Reset** to restore its default. Changes stay on this device. You can search Settings by action or key combination.

### Finding settings

In **Settings**, choose a category or press **/** to search across categories. Change a setting directly in the results. **Esc** clears the search first. On narrow screens, use the category menu at the top.

In **Settings → Providers**, choose **Add provider** and select **ChatGPT** or **Claude**. You can add multiple accounts for the same provider. Select a saved account to rename it, finish signing in or disconnect it. **Settings → Threads** holds the default model, task preferences and the mode new threads start in.

**Account drainage** starts off. Turn it on only if you want [new automatic chats to use a reviewed subscription order](windows.md#continue-after-a-usage-limit). Check the order above the model picker before sending. **Keep selected account** limits the request to the account shown in the picker.

Open **Settings → Theme** to switch between light and dark mode or change the chat font and size. Preview Inter, System sans, Serif or JetBrains Mono from 12 to 24 px. Hive remembers your choices on this device. **Reset** restores Inter at 14 px and keeps your color mode. On narrow touchscreens, the message box stays at least 16 px to prevent zooming while you type.

Open **Settings → Storage** for the drive’s free space, this project’s database and attachment sizes, and an estimate for each isolated workspace. [Workspace cleanup](workspaces.md#project-storage) is opt-in per project. Pin any checkout you need to keep.

### Project context

Open **Settings → Project context** to preview what Hive sends, edit up to 1,200 characters of project notes or turn off **Use in new threads**. Choose **Save context**. Each project keeps its own setting and notes in its local Hive database. Clear the notes and save to remove them. Keep credentials out of notes and commit subjects.

Under **Saved specialists**, save instructions, preferred methods, optional account and model requirements, tool access and a lead’s agent limit. Pick a specialist from the book in the composer or a local Swarm worker’s assignment menu. The original **Project specialist** remains an optional default for new local Normal chats.

Under **Saved memories**, choose Project, Global, Specialist, Thread or Swarm. Review or forget individual conventions and export a scope. Global is shared by projects in this Hive home. See [who receives each memory](specialist.md#save-and-review-a-memory).

In **Settings → Threads → Task preferences**, opt into suggestions by task type or phrase. A new Normal chat can suggest a model offered on your chosen account. Manual and saved model choices take priority.

For a new, unscheduled Normal chat, use the book in the composer to skip the specialist or all project context for that chat. Both choices leave your defaults alone. In **Settings → Project context → Agent library**, save [reusable assignments](swarm.md#reuse-agent-roles) for Review, Swarm and Zerg.

When enabled (the default), Hive adds context to the first live request in a new thread. It checks for common guide names, manifests and source directories, and includes up to three recent local Git commit subjects. It uses the actual checkout at dispatch, including for scheduled and isolated work. The preview estimates tokens at roughly four characters each. Hive makes no additional model calls, reads no guide contents for the preview and never copies other conversations into it. The separate [thread board](coordination.md#what-each-thread-is-told) adds the titles, states and changed filenames of other active threads to each turn, and has its own setting.

In scratch, Hive also ranks GitHub projects from the last 20 eligible chats in the past 30 days on the same provider and account. It looks for project references, clones and build links, then weighs topic overlap, repeated work and recency. Even if a feature has a new nickname, the agent gets likely projects to check by reading their documentation and following the behavior into source before searching broadly. These are suggestions only. They never switch folders, grant access or start a clone automatically. Only up to three repository names and their chat counts go to the model. These request-specific suggestions are outside the preview. Turn off **Use in new threads** to disable them along with the rest of project context.

The context stays out of the visible chat. It becomes part of the lead provider’s session, so changes apply to new threads. Hive skips the demo, follow-ups and reviewer requests. In Review mode the reviewer receives the lead’s result, which may refer to project details.

### Chat text, links and Markdown

In Hive desktop, right-click selected chat text for **Copy** and **Select All**. Right-click in the message box for **Undo**, **Redo**, **Cut**, **Copy**, **Paste**, **Delete** and **Select All**. The web app uses your browser’s menu.

Click a chat link or focus it and press Enter. On Windows x64, choose **Open in Hive** for a side panel or **Default browser** for your system browser. As in the terminal, **Ctrl+click** opens in Hive and **Ctrl+Shift+click** opens in your default browser. Middle-click also uses the default browser. In the web app, links open in a new tab. Hover over a link or focus it with Tab to check the destination first.

Chat recognizes plain web addresses, Markdown links and reference links, including in agent replies. It also renders tables, task lists and strikethrough. Code samples stay literal. Only HTTP and HTTPS links open.

Click an image to enlarge it and press Escape to return to the conversation. Markdown images embedded in replies and PNG, JPEG or WebP files in the thread’s workspace can appear inline. Local files must be at most 12 MB and still present in that workspace. For an external HTTPS image, choose **Load image** to contact the displayed site. HTTP images open as links.

### Attachments

Paste a screenshot or files into the message, drop files on the composer or use the paperclip. A white chip with a file or image icon appears at the cursor. Click a thumbnail to inspect an image, or remove its reference to detach it. Each message can include up to eight files totaling 12 MB. [How attachments reach the model](windows.md#attach-files)

### Follow-ups and permissions

While a thread is active, the empty composer shows a **Stop** square in place of **Send**. Type a message or finish dictating to bring back the Send arrow. Sending queues the follow-up. Use **Steer** above a queued message to deliver it to the current turn immediately when live steering is available. Each chat keeps the [mode](windows.md) it started in. Change it with the mode beside the model picker. Other running chats keep their mode.

### Thread names and sidebar order

Click the pencil beside a thread name to edit it. Press Enter to save or Escape to cancel. Manual names take precedence, even while a reply is streaming.

Right-click a thread, press the Menu key or **Shift+F10**, or touch and hold the row. Choose **Rename** to edit it in place or **Write a new title** to have Hive suggest and apply a name. You can keep working while it writes. The menu also lets you stop active work.

**Pin** keeps a thread at the top of **Working**. Pinning a settled thread brings it back, and settling a thread removes its pin. You can reorder pinned and unpinned threads separately.

On desktop, use **All projects** below search to narrow the list to one project. Hive remembers your filter on this device until you open a project it would hide. Opening a thread from another project or Scratch switches the conversation in the same window. Runs, queues and schedules keep going across projects while Hive stays open. Hive still warns before discarding drafts or closing a terminal. Use **Move to project** on an idle thread to move its conversation to another saved project. A thread with changes in its own worktree can’t move. Files and saved memories stay with the old project. Your next message starts a new session in the destination project.

Within each part of **Working**, active threads appear first, newest request first. Queued work and threads waiting for approval or review keep their place as replies stream. Finished threads appear below active ones, most recently finished first. **Settled** stays at the bottom. Click a heading to expand or collapse its list independently. Hive remembers these choices on this device and opens the lists temporarily during search.

Scroll anywhere in the thread list to move through all groups. **Settled** shows the first 12 threads. Select **Load more** to see the rest, or search to find any thread.

Drag a thread above or below another card to reorder it. Drop it on a group heading to put it first. To return a settled thread to Working, drop it anywhere in the open space between the groups. It goes below the visible Working cards. Use **Move to Settled** when Settled is empty. With a thread card focused, press **Alt+Up** or **Alt+Down** to move it within its group. Hive remembers the order for this project on this device. New arrivals appear above the arranged threads. Moving a card leaves running work and queue priorities unchanged.

An [empty scheduled check](schedules.md#quiet-checks) can move to Settled automatically. Its next run returns to Working. Hover over a thread or focus its controls to select the checkmark and move it to Settled. This leaves running work alone. Use the return arrow or send a follow-up to move it back. An unsent new message appears at the top as **Editing**. Select it to resume typing after switching threads. Drafts stay in the open workspace until you send or clear them, reload, or quit Hive.

Turn on **Settings → Threads → Auto-settle threads** to move chats to Settled five minutes after their last queued reply finishes successfully. You can also choose **Immediately**, 1, 15 or 30 minutes, or 1 hour. The setting starts off and applies to new completions on this machine. Chats with an upcoming or paused schedule, unfinished work or a decision pending stay in Working. A follow-up resets the timer. Moving a thread back manually keeps it in Working until the next request. Turning the setting off cancels pending moves and remembers your delay.

**Settings → AI thread titles** is on by default for this machine. Hive asks for a short summary in the first live turn and removes the title line from the displayed conversation. The instruction and title are part of the provider session. They add about 40 tokens on that turn, estimated from the instruction and sample English titles. Actual usage varies by model and language. Turning this off keeps the local name derived from your prompt. Demo threads always use local names.

## Choose the hardware

Type a task and open the [CPU or GPU indicator](task-hardware.md) to see why Hive chose that hardware or change the choice. Set GPU and battery limits in **Settings → Machines**. With more than one computer, **Auto** in **Runs on** can start GPU work on a [connected computer](task-hardware.md#other-computers) with a free, checked GPU.

## Agent Arcade

Open the gamepad to search [Agent Arcade](hive-rush.md). Guide a fiery fox across melting ice in [Floe Fox](hive-rush.md#floe-fox). Classic and Slide each have 24 puzzles. Roll a robot through 32 floating 3D courses in Agent Roll, wire up a network in Signal Link or time 100 taps in Lock Shift. Build drills and race your best pace in [Aim Relay](hive-rush.md#aim-relay). Bank shots through 20 tabletop missions in [Vault Tanks](hive-rush.md#vault-tanks), solo or with a second local player. All games work in the local demo. When a thread finishes or needs your input, click **Thread finished** or **Waiting for you** in the Arcade header to open it. You can keep playing until you’re ready.

Play [Rooftop Rhythm](hive-rush.md#rooftop-rhythm) with the arrow keys or tap the four lanes. Three original songs work offline. In **My videos**, add a local music video or paste a link into **Ask an agent** to prepare an editable request for a video and a timed arrow map.

Open **Settings → Extensions** to enable **Pulse Pairs**, estimate capacity with **Parallel planner** or install a [local JSON package](extensions.md). The desktop can pop Arcade into a separate window. Use **Dock activity** to keep a status indicator above the chat without rendering the game.

## Back up and remove

See [offline project backups](backup.md) for verified snapshots and recovery from a checkout. The [removal guide](removal.md) covers projects, profiles, worktrees and computers.

## Run from source in a browser

Use Node 24.22 and pnpm 12.16.1. The demo requires no provider account.

```sh
git clone https://github.com/HiveCodeApp/hive-code.git
cd hive-code
pnpm install --frozen-lockfile
pnpm build
pnpm smoke
pnpm hive:doctor
pnpm start
```

Open **http://127.0.0.1:4317**. The service reports the path to a private access file. Use its contents as the unlock key. Keep it out of chat, browser URLs, logs and Git. Unlocking grants control over the workspace. The key persists across restarts. To revoke active sessions and rotate it, stop the service, remove only the access file, then restart.

Choose **Try the local demo** and send a message before connecting an account. Try `/approval` to see a simulated decision. The demo stays local. [Check workspace health](windows.md#check-workspace-health) for pending work, unsent drafts and storage warnings. Copy any drafts before stopping the service.

On Windows the default state directory is `%LOCALAPPDATA%\Hive\state`. The default project is a scratch directory under the private Hive home. To work on a trusted project instead, stop the service and choose its root explicitly.

```sh
HIVE_PROJECT=/absolute/path/to/repo pnpm start
```

For a machine that only needs to run work, build the [API-only host](host.md#api-only-package) with `pnpm package:host`. Copy just `release/Hive-host` and run `node host.mjs` inside it with Node 24. This omits all web pages, Arcade, the extension library and Electron.

For a remote host where you want to open the full web interface, use the regular build above and a private tunnel preserving the same port. Replace `user@your-private-host` with your SSH destination, run this command on your computer and open the same loopback URL there.

```sh
ssh -N -L 127.0.0.1:4317:127.0.0.1:4317 user@your-private-host
```

Retrieve the access file privately with your usual secure file transfer method. Leave the service on loopback. No web server, firewall, SSH or Tailscale configuration changes are needed. Stop Hive with Ctrl+C. Keep the host running for schedules.

On a Linux server, [install Hive as a service](always-on.md) to keep it running after you log out and bring it back after a reboot.

| Setting | Default | Meaning |
| --- | --- | --- |
| `HIVE_HOME` | `~/.local/share/hive` | Private directory with mode 0700, one access file and a separate database per canonical project path |
| `HIVE_PROJECT` | `<HIVE_HOME>/scratch` | One trusted directory. Select a repository root for Git previews |
| `HIVE_PROJECTS` | `~/projects` | Where a host without the desktop app puts projects it clones or creates. Made on first use |
| `HIVE_PORT` | 4317 | Loopback HTTP port |
| `HIVE_LIMIT` | 8 | Optional fixed limit of 1 to 32 running turns before this machine holds hardware checks, benchmarks and project search. Your own turns always start |

Independent threads can run together in the same project. In a Git project each new thread starts in its [own worktree](coordination.md) and sees what other threads are changing. Only threads editing the same project folder can ask to wait for each other. In **Machine activity**, turn off **Run threads together in the same folder** to limit threads that use the project folder to one writer. The setting applies across projects on this machine. Hive doesn't limit how many turns run at once or hold them back when the computer is busy. Provider limits can still delay work.

In scratch, each new Codex or Claude thread gets its own folder under `<HIVE_HOME>/scratch/<thread-id>`. Follow-ups and reviewers reuse that folder. Older chats keep their original shared scratch folder. Threads sharing files can overwrite each other's changes. Keep overlapping edits in separate Git worktrees, which is where new threads in a Git project start.

A sent message starts right away. It queues only for a connected account, another thread writing the same folder, a required GPU, a hardware check or an update. Open a queued thread to see the wait time and reason in the upper-left corner of the chat. Hive starts it as soon as the reason clears. Choose [**Steer ↗**](coordination.md#steer-a-queued-message) above a queued message to send it into a running turn or end a wait for another thread and run that message first.

## Trust boundary

Use trusted projects and approved prompts only. The access key is a single-owner control, not multi-user isolation. Keep state off shared storage. Conversations, attachments, queued work and provider references persist locally in plaintext. Never give a model secrets. When a command needs one, let the agent [ask for it privately](secrets.md). Provider tools may read outside the project. Claude shell commands on a machine without sandbox dependencies run with the host user's permissions, and in **Auto** or **Full access** they run without asking first. Use **Supervised** to inspect each command before accepting it. The service limits admissions but cannot impose a hard resource ceiling on every tool.

A thread can be stopped, but an edit may already have occurred. Inspect the checkout before retrying. [Desktop updates](windows.md#update-from-hive) save and resume unfinished work automatically. Other restarts flag interrupted runs for review. Pending approvals expire on every restart. Cleanup is limited to eligible Hive-owned worktrees. Git metadata and operating system permissions remain shared.

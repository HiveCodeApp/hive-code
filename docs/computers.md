# One Hive on several computers

[Keep Hive running on a server](always-on.md) · [Technical design](architecture.md)

An always-on server does most of the work. The desktop app shows it, shows this PC too, and keeps readable copies of every chat on both. This page is the design. The rules here are what each part relies on.

## Words

- **Host**: one Hive home with its own service, chats, accounts and keys. It has a random ID in its private folder.
- **Computer**: what the desktop app calls a host. **This PC** is the one inside the app.
- **Owner**: the one host that may run a chat. Every other host has a copy that can only be read.
- **Epoch**: a number on each chat that goes up when it moves. The highest epoch owns the chat.

Computers replaced the older machine pairing in **Settings → Machines**, which exchanged single tasks through a sync folder. [Agents on another computer](#agents-on-another-computer) and GPU work in [Choosing a computer](#choosing-a-computer) now take that role over the connection below. Chats from that feature still open. One that was waiting on a paired machine shows as stopped with its messages intact.

## Connection

The desktop opens every connection, because a server usually can't reach a PC. It uses the owner's OpenSSH client, SSH configuration and keys. Hive never asks for an SSH password or stores one.

1. The owner enters an SSH destination. Hive shows the server's key fingerprint and continues only after the owner confirms it. The confirmed key is saved in Hive's own known-hosts file. A changed key stops the connection.
2. Hive reads the service's port and access key over SSH. The access key stays in the memory of the desktop's main process. It is never saved, logged or given to a page.
3. A gateway on this PC's loopback address serves the app's own pages and forwards only `/api/` to the server through an SSH tunnel. It adds the server's session itself. A page needs the gateway's own session, so another program on the PC can't use it.

The pages always come from the installed app, never from the server. A server that was broken into can answer with wrong data, but it can't run code in the desktop app or reach the PC's folders, terminal, updates or keys.

Hive remembers the installation on that server as well as its SSH key. Reconnecting and renewing a session both check this identity before syncing or retrying commands. If a different Hive home appears at the same address, restore the original home to resume work. If you deliberately replaced it, review pending moves before removing the saved computer and adding it again.

Both sides compare an API fingerprint before anything opens. An older server is offered an update from the app, which carries a matching server package. A server the app installed follows each app update by itself, once nothing runs there. See [Update from the desktop app](always-on.md#update-from-the-desktop-app). A server that is newer asks the owner to update the app.

When a connection drops, Hive tries again with growing pauses of up to 30 seconds, and at once when the PC wakes. Work on the server goes on. Closing the app never stops the server.

If Hive can’t read the saved computer list, it keeps working locally and leaves the list alone. If a pending move can’t be read, keep `moves.json` and both Hive homes intact. Check file access and the app version before attempting recovery. A missing transfer record can leave a chat waiting on the wrong computer.

## Shared chats

Each host keeps copies of the other hosts' chats in `library.sqlite`. While a server is connected, the desktop compares lists on both sides every few seconds and carries what changed.

- A copy leaves out provider sessions, account names and emails, live approvals and key requests. Text is redacted like everything else Hive shows or saves elsewhere.
- Attachments travel with the chat. Saved keys, provider sign-ins and settings never do.
- A project set to **Keep on this PC** is never offered. Turning it on removes the copies already made.
- Projects match by their GitHub repository. Others show up under their own name.

`library.sqlite` also records which chats moved away and which projects stay on this PC. If it can't be read, Hive doesn't start, because two computers could then run the same chat. The routes and limits are in [library.ts](../packages/contracts/src/library.ts).

**What a copy has.** Only the fields listed in `threadCopy` travel, so a new field stays on its computer until it is added there. That covers the messages, queued messages, the unfinished turn, schedule, team, labels and the [account hash](#moving-a-chat). Nothing in a copy can be answered, stopped or retried: a chat that was working or waiting for approval is shown as stopped, with a line that says so. An agent's chat travels with its lead. A chat of more than 64 MB of text isn't copied.

**How often.** The desktop offers each list every 3 seconds, or every 30 when nothing changed. A finished turn is copied at the next look. A chat with a turn in progress is copied at most every 15 seconds. Chats go before files. After an error the pauses grow to 30 seconds, and something one side refuses is tried less and less often without holding up the rest. What already arrived is never sent again.

**What a host refuses.** A host can only offer chats under the ID it connected with. It can't replace a chat that the receiving host owns, whatever epoch it claims. Two hosts that claim the same epoch don't replace each other, and the first copy stays.

A checkpoint holds a chat's files at the end of its last turn: its commits and its uncommitted changes, without ignored files. It is a Git commit under `refs/hive/checkpoints/<chat>`, sent as a bundle that leaves out what the other side already has.

- Hive takes it shortly after the turn ends, at low priority, with a temporary index. The real index, HEAD, branches and files stay as they are. Hooks, filters such as Git LFS, and signing don't run.
- Files over 25 MB, unreadable files, [env files and key files](../packages/core/src/secrets.ts) are left out and named in the commit message. A private file that is already committed keeps its committed version.
- Other repositories inside the project, submodules included, are left out or kept as a reference only. A scratch chat, a folder without Git and a folder inside a larger repository have no checkpoint.
- A chat in an isolated worktree records that worktree. Chats in the project folder share its files. [Separate team worktrees](workspaces.md#separate-team-worktrees) are not recorded.
- A bundle can have up to 512 MB. The other host checks every object and stores it under `refs/hive/copies/<host>/<chat>`, in its own checkout of the same GitHub repository if it has one. Otherwise it goes into a private repository in `library/` in the Hive home.

`git push --mirror` also pushes `refs/hive/`. Other pushes and clones leave it out.

## Projects on every computer

**Open project** lists the projects of every linked computer, one section each, under the name you gave it in **Computers**. A project whose GitHub repository is also on another computer says where else it is, ignoring case. Choosing a project on another computer opens it there and switches the window. An offline computer shows its projects as Hive last read them, greyed out. Scratch, where chats without a project folder live, has a button of its own below the list. Other computers' scratch isn't shown, since every computer has its own.

A browser that reaches a server directly can't reach your other computers. While the desktop app is connected to that server, it leaves it a copy of the other computers' project names and repositories, never their folders. It sends the copy when it connects, when a project opens on this PC, when you open the picker, and every five minutes. The browser shows the copy with its age. **Open here** opens the same repository on that server, and **Clone here** clones it. A project without a repository stays where it is. The server keeps the copy in `elsewhere.json` in its home. The desktop remembers each computer's last list in `computer-projects.json`.

## Choosing a computer

The desktop keeps **This PC** and one connected server loaded. Switching between them brings back each computer’s selected chat, scroll position and unsent drafts. The first connected server loads in the background. Opening a different server replaces that view. Hive asks before discarding unsent work. A different project or a chat whose history is still on the server may take a moment to load.

**Runs on** in a new chat has **Auto** and every connected computer. Auto starts on the preferred computer. It goes to another connected one only when the preferred one can't take the chat, or would keep it waiting while another one is free. A computer can take a chat when it has the project, or its GitHub repository is known, and the same provider accounts are signed in there. Work that wants a GPU goes to a connected computer whose GPU is free and passed its [runtime check](task-hardware.md#check-gpu-runtimes-on-a-host) when the chosen one would run it on its processor. The rules are in [placement.ts](../apps/desktop/src/placement.ts). Auto decides once, when the chat starts. It never moves a running chat by itself.

A project that isn't on the chosen server yet is cloned there from its GitHub repository with the server's own Git sign-in.

## Moving a chat

One chat never runs in two places. The desktop asks both hosts for each step through `/api/move`. Every step can be asked again after a lost answer or a restart.

1. **Hold.** The owner stops the chat and its agents, as it does for an app update, and takes a checkpoint. An unfinished turn goes to the front of the queue. A pending approval is answered with no. A hold ends by itself after 5 minutes when the desktop doesn't renew it, and the chat goes on where it was. Each hold has its own name. Once it has ended, also by a restart, it can't be renewed or released, so an old copy never replaces newer work.
2. **Carry.** The last copy and the checkpoint go to the other host.
3. **Prepare.** The other host checks the copy, the project, the files and the accounts, makes a worktree and saves the chat. It can't run the chat yet. This survives a restart.
4. **Release.** The old owner records the new owner and the next epoch. From here it can't run the chat again, also after a restart, unless it takes it over with a higher epoch.
5. **Take.** The new owner activates the chat with that epoch. The old one keeps a copy that can be read. If the new one lost what it prepared, it takes nothing and the old one gets its chat back.

Before **Release** a failed move leaves the chat on its original computer. The desktop records the transfer before releasing it. Only that transfer can activate or cancel the prepared copy. A delayed cancellation for an earlier move cannot release a new hold. If the desktop cannot save the move, check disk space and write access there. After **Release** the desktop continues when both sides are reachable.

**Accounts.** The chat goes on with the same provider account, which must be signed in on the other host. Copies carry a short hash of the provider, account email and billing for this, never the email. A plan and API billing with the same email are two accounts. A chat moves only when every account it needs is known and is there.

**Conversation.** Provider sessions stay behind. If project context is enabled, the same provider and account can receive up to 60,000 characters of recent conversation from their session. Earlier accounts’ messages and private project notes stay out. Transferred work uses Ask. A waiting team still waits, and a paused queue needs the same review it needed before the move. Resolve any pending subscription choice on the original computer first.

**Handoff.** Choosing a computer asks for an optional note for the agent there, and whether it should start working right away. The new computer builds a handoff from the chat's copy: the last request, the end of the last reply, files and keys that stayed behind, how many messages wait, and the note. The first new session there reads it, whatever the project context setting, because the owner asked for it. It goes only to the account the chat already uses, and it is used once: after that turn, or when the chat switches account or provider, it's gone. With **Start working right away** and nothing queued, the chat starts a turn that continues from the handoff. That turn uses Ask like all transferred work. A team that waits keeps waiting. Without a handoff, a finished chat arrives and waits for the owner.

**Offline copies.** Confirm the saved copy to continue while the original computer is away. If the copy or the computers change before the move, open the current copy and review it again.

**Files.** A chat with its own worktree gets a new one from the checkpoint. A chat in the project folder also gets a worktree, so files the owner has open there don't change.

**What can't move.** Chats that use a saved specialist or have separate team worktrees stay where they are. The message says why.

If a host disappears, the owner can continue a chat from its last copy and checkpoint. The epoch goes up. When the missing host comes back, it sees the higher epoch and stops its own version. If that version has newer messages, queued messages or schedules, it becomes a separate chat named "… (from here)" with its own worktree. What was queued only there stays queued, and a schedule is paused, until the owner resumes them. Otherwise it goes, but not before the new owner has every attachment. Nothing is thrown away and nothing is merged without the owner.

If two computers take over the same chat while its owner is away, both reach the same epoch. The one with the higher host ID keeps it, and the other version becomes a separate chat.

A server can't make this PC remove a chat. Only the owner's own desktop can confirm a takeover. When just another computer claims one, the version here stops and stays as a separate chat, whatever the copy contains. The same happens on a server whose chat was taken over by another server, because the two never exchange copies. Its whole queue stays with the separate chat, paused, so check the other one before resuming it.

Copies of a server's chats are less protected. A compromised server that knows a chat's ID can replace this PC's copy of another server's chat by claiming a higher epoch. The chat itself stays on its own server.

Keys never move. If a chat used saved keys that the new host doesn't have, Hive lists their names.

## Agents on another computer

A slot in a team's roster can name a computer under **Runs on**. When the lead hands work to that slot, the agent runs there instead of next to the lead. The lead's roster marks such slots, so it knows only a report comes back.

1. The lead's host lists the agent's work at `/api/agents/out`, with a checkpoint of the lead's files taken when it first lists it.
2. The desktop carries the lead's copy and that checkpoint to the other computer, like a move does, and asks it to run the agent through `/api/agents/visit`. That computer opens the same project, cloning it from GitHub if needed, and runs the agent as a chat of its own in a worktree made from the checkpoint. Its chat ID comes from the lead's host and the agent's ID, so a repeated request never starts a second one.
3. The desktop asks how it's doing and tells the lead's host through `/api/agents/update`. When the agent's turn ends, its last reply becomes the agent's report, and the lead goes on as it does for an agent that ran beside it.

The rules:

- It works while the desktop app is open and both computers are connected. Until then the agent waits, and so does the lead.
- Only the report comes back. The agent's edits stay in its worktree on that computer, where its chat shows them.
- An agent on another computer can't wait for another agent's report, and no agent can wait for its report.
- The agent uses the same account if that computer has it, or else a plan account for the same provider there. It never falls back to API billing that the lead didn't use.
- Work that a server sends to this PC always asks before each action, because a server must not be able to act on this PC on its own. On a server, the agent keeps the lead's permission.
- This PC runs an agent only in the project that is open in the app, so the window never changes by itself. Otherwise the agent fails with a line that says which project to open.
- Stopping the lead stops the agent on the other computer too.
- A chat can't move while one of its agents works on another computer.

The routes and limits are in [remote-agents.ts](../packages/contracts/src/remote-agents.ts).

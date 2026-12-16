# One Hive on several computers

[Keep Hive running on a server](always-on.md) · [Technical design](architecture.md)

An always-on server does most of the work. The desktop app shows it, shows this PC too, and keeps readable copies of every chat on both. This page is the design. The rules here are what each part relies on.

## Words

- **Host**: one Hive home with its own service, chats, accounts and keys. It has a random ID in its private folder.
- **Computer**: what the desktop app calls a host. **This PC** is the one inside the app.
- **Owner**: the one host that may run a chat. Every other host has a copy that can only be read.
- **Epoch**: a number on each chat that goes up when it moves. The highest epoch owns the chat.

Paired computers in **Settings → Machines** are a separate feature. They take single tasks and never own a chat.

## Connection

The desktop opens every connection, because a server usually can't reach a PC. It uses the owner's OpenSSH client, SSH configuration and keys. Hive never asks for an SSH password or stores one.

1. The owner enters an SSH destination. Hive shows the server's key fingerprint and continues only after the owner confirms it. The confirmed key is saved in Hive's own known-hosts file. A changed key stops the connection.
2. Hive reads the service's port and access key over SSH. The access key stays in the memory of the desktop's main process. It is never saved, logged or given to a page.
3. A gateway on this PC's loopback address serves the app's own pages and forwards only `/api/` to the server through an SSH tunnel. It adds the server's session itself. A page needs the gateway's own session, so another program on the PC can't use it.

The pages always come from the installed app, never from the server. A server that was broken into can answer with wrong data, but it can't run code in the desktop app or reach the PC's folders, terminal, updates or keys.

Both sides compare an API fingerprint before anything opens. An older server is offered an update from the app, which carries a matching server package. A server that is newer asks the owner to update the app.

When a connection drops, Hive tries again with growing pauses of up to 30 seconds, and at once when the PC wakes. Work on the server goes on. Closing the app never stops the server.

## Shared chats

Each host keeps copies of the other hosts' chats in `library.sqlite`. While a server is connected, the desktop compares lists on both sides every few seconds and carries what changed.

- A copy leaves out provider sessions, accounts, live approvals and key requests. Text is redacted like everything else Hive shows or saves elsewhere.
- Attachments travel with the chat. Saved keys, provider sign-ins and settings never do.
- A project set to **Keep on this PC** is never offered. Turning it on removes the copies already made.
- Projects match by their GitHub repository. Others show up under their own name.

`library.sqlite` also records which chats moved away and which projects stay on this PC. If it can't be read, Hive doesn't start, because two computers could then run the same chat. The routes and limits are in [library.ts](../packages/contracts/src/library.ts).

**What a copy has.** Only the fields listed in `threadCopy` travel, so a new field stays on its computer until it is added there. That covers the messages, queued messages, schedule, team and labels. Nothing in a copy can be answered, stopped or retried: a chat that was working or waiting for approval is shown as stopped, with a line that says so. An agent's chat travels with its lead. A chat of more than 64 MB of text isn't copied.

**How often.** The desktop offers each list every 3 seconds, or every 30 when nothing changed. A finished turn is copied at the next look. A chat with a turn in progress is copied at most every 15 seconds. Chats go before files. After an error the pauses grow to 30 seconds, and something one side refuses is tried less and less often without holding up the rest. What already arrived is never sent again.

**What a host refuses.** A host can only offer chats under the ID it connected with. It can't replace a chat that the receiving host owns, whatever epoch it claims. Two hosts that claim the same epoch don't replace each other, and the first copy stays.

A checkpoint holds a chat's files at the end of its last turn: its commits and its uncommitted changes, without ignored files. It is a Git commit under `refs/hive/checkpoints/<chat>`, sent as a bundle that leaves out what the other side already has.

- Hive takes it shortly after the turn ends, at low priority, with a temporary index. The real index, HEAD, branches and files stay as they are. Hooks, filters such as Git LFS, and signing don't run.
- Files over 25 MB, unreadable files, [env files and key files](../packages/core/src/secrets.ts) are left out and named in the commit message. A private file that is already committed keeps its committed version.
- Other repositories inside the project, submodules included, are left out or kept as a reference only. A scratch chat, a folder without Git and a folder inside a larger repository have no checkpoint.
- A chat in an isolated worktree records that worktree. Chats in the project folder share its files. [Separate team worktrees](workspaces.md#separate-team-worktrees) are not recorded.
- A bundle can have up to 512 MB. The other host checks every object and stores it under `refs/hive/copies/<host>/<chat>`, in its own checkout of the same GitHub repository if it has one. Otherwise it goes into a private repository in `library/` in the Hive home.

`git push --mirror` also pushes `refs/hive/`. Other pushes and clones leave it out.

## Moving a chat

One chat never runs in two places. A move has five steps, and each can be repeated safely after a lost connection or a restart.

1. **Stop.** The owner finishes or stops the turn at a safe point and takes a checkpoint. The chat is locked.
2. **Copy.** The other host receives the chat, its attachments and its checkpoint, checks them, and prepares a worktree. It can't run the chat yet.
3. **Let go.** The old owner records the new owner and the next epoch. From here it can't run the chat again, also after a restart, unless it takes it over with a higher epoch.
4. **Take over.** The new owner activates the chat with that epoch. The next turn starts a new provider session that has the conversation so far.
5. **Clean up.** The old owner keeps a copy that can be read.

Before step 3 a failed move is undone and the chat stays where it was. After it, the move can only go forward. The desktop saves which step it reached and continues when both sides are reachable.

If a host disappears, the owner can take a chat over from its last checkpoint. The epoch goes up. When the missing host comes back it sees the higher epoch, stops its own copy of the chat, and keeps anything newer it had on a separate branch. Nothing is thrown away and nothing is merged without the owner.

Keys never move. If a chat used saved keys that the new host doesn't have, Hive lists their names.

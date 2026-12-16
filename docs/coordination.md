# Threads working side by side

Open several threads in one Git project and give each its own task. Threads in separate checkouts can edit the same files at the same time. Hive shows potential conflicts so you can review them when combining the changes.

## Where a thread works

A new thread in a Git project starts in its **own worktree**: a separate checkout created from the project's current commit. Its edits stay there until you [integrate them](workspaces.md#review-integration). Two threads can change the same file without overwriting each other, and you choose what to combine.

Turn the worktree control off in the composer to run one thread in the **project folder** instead. That thread edits your files directly, sees your uncommitted work and uses your installed dependencies. Threads in the project folder share the same files. In **Machine activity**, **Run threads together in the same folder** decides whether they run at the same time or one writer at a time.

To change the starting choice for every new thread, use **Settings → Isolated workspaces → Start new threads in their own worktree**. It applies to all projects on this machine.

A thread stays where it started. These threads always use the project folder or their own scratch folder:

- threads in a folder that is not a Git repository, and scratch chats
- projects that Hive cannot check out safely, such as ones with submodules, tracked links or custom checkout filters. See [ownership and recovery](workspaces.md#ownership-and-recovery)

The browser demo can exercise the same worktree controls. A demo API request without an explicit workspace choice stays shared.

A worktree holds committed files only. Uncommitted edits, ignored files and installed dependencies such as `node_modules` stay in the project folder, so a thread may need to install dependencies before it can run tests. Commit what a thread needs before starting it.

## What each thread is told

When other threads are relevant, Hive adds a short thread board to the start of every turn. For up to eight other threads it lists:

- an 8-character code and the thread's title
- its state: running, queued, paused, or waiting for another thread
- whether it works in its own worktree or the project folder
- the files it changed, up to ten names
- one line of the request it is working on, when that says more than the title

The board also lists uncommitted files in the project folder when a listed thread works there, and names the files that this thread and another one both changed. It asks agents in separate checkouts to keep working in parallel. Agents in the same project folder are asked to re-read files before editing and preserve each other's work.

A thread working alone gets no board and pays no extra tokens. A thread with an idle worktree appears only while that worktree still holds changes, for up to seven days after its last activity and until you settle it. Reviewers, the local demo, scratch chats and paired tasks neither receive the board nor appear on it.

Hive builds the board from thread titles, states, the first 140 characters of the active request and Git file lists. It omits the rest of the conversation and file contents. Titles and requests pass through the same credential filter as the rest of Hive, but keep secrets out of prompts and filenames. The board goes to whichever account runs the turn, so two threads on different accounts each learn the other's title and changed filenames.

Turn this off with **Settings → Isolated workspaces → Show threads what others are working on**. Threads then run as if alone, and wait requests are ignored.

## Steer a queued message

Choose **Steer ↗** above a queued message to send it to the running agent now, including any attachments. The other messages keep their order. Check the reply to confirm the agent acted on it. Hive never automatically resends a message whose delivery is uncertain.

If the thread is waiting for another thread, **Steer ↗** ends the wait and starts the selected message first in the same session. A team lead continues on its own. The usual account, permission and machine limits still apply.

If **Steer** is unavailable on a running turn, hover over it or focus it to see why. Some messages need a separate hardware check, a turn in Ask mode or a provider that accepts live input.

## Waiting for another thread

Only threads working in the same project folder can ask to wait for each other. When one needs unfinished work from another and has nothing else it can do, it can end its reply with this line.

```
HIVE_WAIT: 1a2b3c4d
```

The code is the other thread's code from the board. Hive then:

1. Puts the thread to sleep and shows a **Waiting for** notice in the upper-left corner of the chat. Select the name in the notice to open the other thread. The waiting thread keeps its session.
2. Continues it automatically when the other thread stops working: it finished, failed, was stopped, was paused by you, or was removed. The continuation says what happened and carries a fresh board.
3. Shows the continuation as a system line in the chat. It is not recorded as a message from you.

Choose **Continue now** to return to the paused task. **Stop** cancels the wait and the task. Queued messages run after the continuation unless you [steer one](#steer-a-queued-message).

Hive refuses waits that cannot end well:

- Two threads cannot wait for each other, directly or through a chain. The second one is told so and continues at once.
- Waiting for a thread that already finished continues at once.
- An unknown code does nothing. The chat explains why.
- A thread can be continued automatically six times in a row. After that it stays idle until you send a message, so two threads cannot keep each other busy without you.
- If you already queued a follow-up, it runs instead of the wait.

Finishing a task in another checkout does not bring its edits into yours. Hive releases waits between separate checkouts saved by older versions. If an agent still requests one, Hive asks it once to keep working in its own checkout and report anything missing. To bring compatible changes together, use [Review integration](workspaces.md#review-integration).

## See who is touching what

Open **Project changes** on a thread to see the other active threads, where each works, the files each changed and any files that overlap with this thread. `GET /api/board` returns the same data for the project, and `GET /api/board?thread=<id>` returns it from one thread's point of view.

The file lists come from Git and are bounded. Each checkout reports at most 400 paths, read with a 2.5-second budget and cached for four seconds. Ignored files, dependency folders, build output and likely credential files are left out. A checkout that cannot be read in time appears without a file list. Two different files can still be incompatible, and files a thread plans to edit but has not touched yet are not listed.

## Limits

- The board is advice to the model. Hive does not lock files. In the project folder, turn off **Run threads together in the same folder** for a hard one-writer rule.
- Tested with simulated providers and real Git worktrees. Whether a given model honours the board and uses `HIVE_WAIT` well has not been measured on live accounts.
- A waiting thread wakes on the next scheduler pass, within about a third of a second.
- The first thread with its own worktree upgrades the project database to schema version 2. See [compatibility](workspaces.md#use-an-isolated-thread).

Run the scoped checks with `pnpm exec tsx --test --test-concurrency=2 tests/coordination.test.ts tests/attachments.test.ts tests/provider-launch.test.ts`. After building, run `pnpm exec tsx tests/steer-browser.ts`.

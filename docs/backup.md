# Backing up and restoring a project

Hive keeps each project's threads in one SQLite database inside its state folder. `scripts/backup.ts` takes a verified copy of that database and restores a copy to a new file. Stop Hive before using this offline maintenance tool.

Run these commands from a Hive checkout.

```
pnpm exec tsx scripts/backup.ts backup  --to <file> [--project <folder>] [--home <folder>]
pnpm exec tsx scripts/backup.ts verify  --from <file>
pnpm exec tsx scripts/backup.ts restore --from <file> --to <file>
pnpm exec tsx scripts/backup.ts path    [--project <folder>] [--home <folder>]
```

`--project` is the project folder you open in Hive. It defaults to `HIVE_PROJECT`, then to Hive's scratch project. `--home` is the Hive state folder. It defaults to `HIVE_HOME`, then to `%LOCALAPPDATA%\Hive\state` on Windows and `~/.local/share/hive` elsewhere.

The tool exits with 0 on success, 1 when it refuses or fails and 2 for a mistyped command.

## What a backup contains

| Included                                                              | Not included                                           |
| --------------------------------------------------------------------- | ------------------------------------------------------ |
| Threads with their messages, queues, schedules and session references | Provider sign-ins, account profiles and their settings |
| Command receipts                                                      | Pairing keys, trust records and the browser access key |
| The event sequence                                                    | Isolated workspaces, leases and their ownership ledger |
| Project notes, specialists, agent roles and project memories | Your project's files and Git history                   |
| Project task preferences and dictation dictionary | Global memory, local voice choice, models and microphone settings |
| Recent usage figures for the project                                  | Other projects, preferences and device sync folders    |
|                                                                       | [Copies of chats on other computers](computers.md#shared-chats), checkpoints and the record of chats that moved |
|                                                                       | [Saved keys](secrets.md) and anything typed into a key request |

A backup holds your prompts and the agents' replies. Treat it like the project itself. The tool excludes provider credential files. Anything you pasted into a conversation can still appear in a backup. Sign in again after restoring on another machine.

## Take a backup

```
pnpm exec tsx scripts/backup.ts backup --project C:\work\sample --to D:\backups\sample-2026-12-14.hive
```

The backup and its manifest, `<file>.json`, are written together. Keep them together. The manifest records the size, SHA-256, schema version and row counts. It contains no thread content and no paths.

The backup is a point-in-time snapshot taken in one read transaction. It includes changes that were still in the database's write-ahead log, and it is a single self-contained file with no log of its own. The project database is opened read-only. Before the backup gets its final name, the tool runs every check listed under [Verification](#verification) on it.

Don't copy the `.sqlite` file from the state folder by hand. A copy made that way can miss whatever was still in the log, and this tool rejects it.

## Check a backup

```
pnpm exec tsx scripts/backup.ts verify --from D:\backups\sample-2026-12-14.hive
```

This reads the backup and changes nothing. Run it after moving a backup to another disk.

## Restore

Restore writes a new database file. It never replaces one.

1. Stop Hive.
2. Find where Hive expects the project’s database.

   ```
   pnpm exec tsx scripts/backup.ts path --project C:\work\sample
   ```

   The location depends on the project folder's full path. If the folder moved, or you are on another machine, run `path` with the new folder. On a machine where Hive has never run, `path` creates the empty state folder.

3. If a database is already there, move it aside yourself, along with any `-wal` and `-shm` files beside it. The tool will not do this for you.
4. Restore to that path.

   ```
   pnpm exec tsx scripts/backup.ts restore --from D:\backups\sample-2026-12-14.hive --to <path from step 2>
   ```

5. Start Hive and open the project.

You can also restore to any other new file to inspect a backup without touching Hive's state.

Keep the home's own `library.sqlite` in place when you restore. It stops a chat that has since [moved to another computer](computers.md#moving-a-chat) from running here again. In a new home, an old backup can bring such a chat back, so check it before you continue it.

Restoring starts no work. When Hive next opens that database, it dispatches queued messages, runs overdue schedules and marks previously running threads interrupted. Read the restored threads before you leave Hive unattended.

## Verification

`backup`, `verify` and `restore` all apply the same checks. Restore runs them on its own private copy, so the bytes it checks are the bytes it restores.

- The file matches the size and SHA-256 in its manifest.
- It is a self-contained SQLite database with no journal files beside it.
- SQLite's integrity check passes.
- The schema version is one this Hive understands (1 to 11). Threads that carry [specialist policies or memory references](specialist.md) require version 11. Older backup tools may reject the optional project settings table even before such a thread is created. Use this version or newer for verification and restore. [Adding a paired agent](task-hardware.md#add-a-paired-agent) requires version 10 on the coordinator. Keep the original machine state to recover deliveries. The project backup excludes the lease ledger, paired device permissions, phone keys and alert tokens. [Calendar repeats, run limits, pauses, saved Ask rules and quota wakes](schedules.md) need version 9. [Ordered agents](swarm.md#run-one-agent-after-another) need at least version 5. [Lead decides](swarm.md#let-the-lead-choose-agents) needs version 6 or later. Multiple prerequisites on one agent need version 7. [Separate team worktrees](workspaces.md#separate-team-worktrees) need version 8. The backup retains the assignments and dependency order. Back up the actual Git changes separately.
- It holds only Hive's tables, with the expected columns and keys. A backup with a trigger, view, extra table or extra index is rejected.
- Every thread record is readable and matches its key, and the row counts match the manifest.

The manifest’s hash detects damage and accidental changes. Someone who can rewrite both files can produce a backup that passes, so only restore backups from storage you trust.

## Safety rules

- `backup` and `path` take Hive's own lock on the state folder. They refuse to run while a Hive service or the desktop app is using it.
- A destination must be a new name in a folder that already exists. A file, a manifest or a SQLite journal (`-wal`, `-shm`, `-journal`) at that name stops the command. There is no force option.
- A backup must be a regular file. Links are refused.
- Files are written under a temporary `.partial` name and only get their final name once complete and verified. If the tool is killed midway, delete the leftover `.partial` file.
- Output and errors name paths, counts and hashes. They never include thread content.

## Limits

- One project per backup. Back up each project separately.
- Backups are not encrypted or compressed. On Linux and macOS the files are created readable only by you. On Windows, file permissions come from the folder, so keep backups inside your user profile or another private folder, and think before putting one in a synced or shared folder.
- Isolated workspaces are not saved. A restored thread that used one keeps its history, but its workspace may be gone or may not match. See [workspaces](workspaces.md). To keep them usable, back up the project folder and the whole state folder together with your usual file backup while Hive is stopped.
- Session references point at provider sessions on the original machine. On another computer, a session may be unavailable.
- A backup of a project that has used isolated threads or the new Swarm format needs a Hive build that knows that schema version. An older build refuses to open it.
- The tool reads the whole database into one new file. It has no incremental mode, no retention and no scheduling. Run it from Task Scheduler or cron if you want regular backups, with Hive stopped.
- It does not downgrade, merge or repair databases. A backup that fails verification cannot be restored with this tool.

Use this version or newer to verify backups containing the optional specialist or agent library tables. Older verification tools reject unfamiliar tables. A backup made before forgetting a specialist or deleting a role can still contain its text. Worker permissions and routing rules stay on the host.

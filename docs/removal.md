# Stop or remove Hive

For a break or a reinstall, [stop the app](#stop-the-app) and keep its data. For a permanent exit, work through the checklist in order. A single Hive home can hold **several projects, real files and signed-in profiles**.

## Before you disconnect

- [ ] Save drafts and terminal work. Pause or cancel [schedules](schedules.md#manage-upcoming-runs) and remove unwanted wakeups. Review queues separately. Reopening a project can dispatch queued work.
- [ ] Finish or stop turns, moves and [agents on other computers](computers.md#agents-on-another-computer). Collect outputs and check for partial edits there.
- [ ] Save `scratch/` and project files. In each repository inspect `git worktree list` and local `hive/review-…` branches. Preserve detached commits, staged and unstaged edits, ignored files and new files in every checkout. A review branch can omit files and original history.
- [ ] Check for chats whose files exist only here. Hive keeps [checkpoints](computers.md#shared-chats) under `refs/hive/checkpoints/` in each project's repository, and files from other computers under `refs/hive/copies/`. Both stay after Hive is removed. `git for-each-ref refs/hive` lists them, and `git update-ref -d <ref>` removes one.
- [ ] Use [Preview cleanup](workspaces.md#use-an-isolated-thread). Confirm only for checkouts you can retire permanently. For unresolved worktrees, keep the whole home, including `workspaces/ownership.sqlite`, and the original repository in place. Never delete linked worktrees as ordinary folders.

## Retire access

- **Phones.** In each project's **Settings → Machines → Connections → Phone access**, disable alerts and **Revoke access** for each phone. [Alerts](companion.md#optional-approval-alerts) in transit may arrive. On the phone choose **Forget device** for each pairing to erase its key. **Remove shortcut** alone leaves the key intact.
- **Computers.** Choose **Remove** for the computer in **Settings → Computers** on each desktop that connects to it. Nothing on the server is deleted. Review your SSH keys and config separately.
- **Older machine pairing.** Versions before [Computers](computers.md) paired machines through a shared sync folder. Hive no longer reads `device-link.sqlite` or `trust.sqlite` in the Hive home, or anything in that folder. Delete them, and the sync folder if it was dedicated to Hive, once you no longer need older versions.
- **Shared chats.** Your other computers keep readable [copies](computers.md#shared-chats) of this one's chats and files. To remove them, choose **Keep on this PC** for each project while both are connected. Never delete `library.sqlite` from a home you keep. It records which chats moved away.
- **Accounts.** [Disconnecting](windows.md#connect-accounts) leaves CLI data in `profiles/<id>/`. Revoke unwanted sessions with the provider. Git, GitHub CLI and terminal sign-ins can serve other tools.
- **Voice.** Use [Remove model](voice.md#engines-downloads-and-limits) where offered on each client and **Forget microphone permission** on desktop. Review browser and OS permissions separately.

## Stop the app

1. Let any [Windows update](windows.md#update-from-hive) finish. Leave `resources/.hive-stage-…` alone during installation. Rollback after a failed startup check restores the application archive. It cannot recover projects or reverse provider CLI updates.
2. End terminal sessions. Choose **Quit Hive** in the Windows tray if enabled. In browser mode press Ctrl+C in the service terminal. On an [always-on server](always-on.md#uninstall) run `pnpm host:uninstall`, or `node ~/.local/share/hive-app/current/service.mjs uninstall` if the desktop app installed it there. Closing a tab or hiding the window can leave Hive running. Close your private forwards when finished.
3. With Hive stopped, make and verify an [offline backup](backup.md) per project. Keep each file and manifest privately outside the installation and state folders. For worktrees and profiles, separately back up repositories and the stopped home together. These copies can contain credentials.

## Remove only what you intend

| Item | What to review |
| --- | --- |
| Installed with Hive-Setup.exe | Remove Hive under **Windows Settings → Apps**. This deletes `%LOCALAPPDATA%\Programs\Hive` and its shortcuts only. |
| Windows portable app | Remove only the dedicated extracted folder containing `Hive.exe` and its resources after checking for personal files. Review downloaded ZIPs separately. |
| Browser or phone | Clear site data, cached models and permissions for each Hive origin. Check whether this affects other loopback apps. Remove native shortcuts and uninstall the companion through the OS. Keep any edits in the browser server's source checkout. |
| Desktop profile | Check Hive's Electron `userData` directory (normally `%APPDATA%\Hive`) for the persistent desktop session, cache and microphone choice. Verify ownership before removing it. |
| [Hive home](../apps/server/src/runtime.ts) | Check `HIVE_HOME` first. Defaults are `%LOCALAPPDATA%\Hive\state` on Windows and `~/.local/share/hive` elsewhere. Desktop and browser can share this home. Remove only a verified, dedicated home after preserving all projects. Its parent may contain separate signing keys. On a server, `before-update` inside it is a copy of your chats from the last update. |
| Hive installed on a server by the desktop app | Uninstalling the service removes `~/.local/share/hive-app`, which holds only the program. If it is still there with no service installed, you can delete it. |

If keeping the home but retiring browser access, stop the service and remove only its `access` file. The next browser start generates a new key. Review backups, exports, downloaded media, logs, crash reports and shell history separately. Local removal cannot erase copies on other devices or provider systems.

## Rehearse with disposable data

Run the [isolated demo](../CONTRIBUTING.md#run-a-first-thread) through the approval step. Create a test file outside the new demo home. Stop the service and close the private window. Remove only the demo directory identified by the startup access path. Confirm the service has exited, the directory is gone and the outside file remains unchanged. Remove your test file. This exercises browser removal only.

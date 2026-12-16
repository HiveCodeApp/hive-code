# Overnight verification

[Verification](verification.md) · [Backups](backup.md)

`tests/overnight.test.ts` replays one night of unattended work against the real engine, store and backup tool. It uses a disposable project, a simulated clock and a scripted provider. It contacts no provider and needs no account. It checks the M3 pass criteria that can be checked without a live subscription. It does not replace the live overnight trial.

```sh
pnpm exec tsx --test tests/overnight.test.ts
```

The scenario runs twice in separate folders and the two runs must match call for call and message for message.

## Elapsed time run

Use Node 24 in the Hive checkout. Choose one run. Both use the system clock and the real Engine, project database, desktop notification policy and backup implementation. They never connect an account, submit prompts, change the machine clock, install updates or create persistent schedules.

```sh
pnpm exec tsx tests/overnight-run.ts --quick
pnpm exec tsx tests/overnight-run.ts --overnight
```

The short run uses eight one-time schedules about 1.5 seconds apart. The eight-hour run uses a single hourly schedule limited to eight runs. The first edit is due one second after launch. The eighth is due seven hours later, followed by one hour of observation. Each edit must begin on or after its due time and less than one minute late. Keep the process and computer awake. No listener is opened.

A scripted worker adds eight different executable checks to a temporary copy of Hive’s TypeScript workload classifier. Node executes the accumulated checks. A second profile reaches a simulated usage limit. The runner requests one wake on that profile and verifies the account, timing and call count. A separate check completes without output. Only the quota pause should trigger the notification callback.

After edit four, the runner stops the engine through the update checkpoint before verification. It backs up the database, checks the backup and restores it to a new file. One more check becomes due while the engine is down. After reopening, original creation receipts must replay without new work, the edit must resume in its existing scripted session, and the missed check must run once. The final audit checks all eight edits and all three auxiliary jobs.

Progress lines show elapsed seconds, counts and the largest sampled database footprint and process RSS in bytes. These samples describe this process only. The runner removes its temporary directory on completion, failure or normal interruption. A forced kill may leave a temporary directory. No run requests a paid fallback.

## Crash and cleanup checks

- `tests/overnight-crash.test.ts` kills a child process after a real TypeScript edit with another approval pending. A fresh engine reopens the SQLite files, refuses stale approval, runs the missed check on the correct profile, then verifies manual retry and the resulting code. Time across the outage is simulated.
- `tests/overnight-workspace.test.ts` runs real Git worktrees through two simulated eight-day gaps. The opt-in cleanup sweep must skip pending schedules, a running writer, dirty files and a recently used checkout. Only the eligible idle checkout is retired.
- `tests/overnight-quota.test.ts` exercises profile locks while a requested retry waits for machine capacity or account reconnection. It also checks late usage reports, queue removal and saved Ask restrictions. `tests/quiet-schedule.test.ts` checks when empty results may settle.

## The simulated night

Times are simulated UTC. Three accounts are connected: two Codex profiles (work and personal) and one Claude profile.

| Time         | Event                                                                                                    | What must hold                                                                                                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 22:00        | A Claude task and a Codex task on the personal profile hit their usage limits                            | Both pause with their work still queued. The reported reset time is recorded                                                                                                                                            |
| 22:02        | A follow-up is queued on the paused Claude thread. The user sets it to wake at 03:05                     | The thread sleeps with both items queued                                                                                                                                                                                |
| 22:30        | First run of an hourly check                                                                             | One run. The next is due at 23:30                                                                                                                                                                                       |
| 22:40        | A docs task is approved once, edits once and keeps running                                               | One line in the project's edit log                                                                                                                                                                                      |
| 23:30, 00:30 | Two hourly runs come due behind the running task                                                         | One queued run, not two                                                                                                                                                                                                 |
| 00:45        | A desktop update drains and restarts the service                                                         | Nothing starts while draining. The docs turn resumes first, in its own session, and does not edit again. Its follow-up and the two late hourly runs then run once each                                                  |
| 01:00        | The personal profile's limit resets                                                                      | The paused task stays paused. No provider call is made                                                                                                                                                                  |
| 02:00        | A one-off scheduled task asks for approval. Nobody answers                                               | The request stays pending                                                                                                                                                                                               |
| 02:20        | Power loss. The host is off until 07:00                                                                  | —                                                                                                                                                                                                                       |
| 07:00        | The stopped database is backed up, verified and restored to a new file. Hive starts on the restored copy | Threads, queues, the wake time, schedules, project notes and receipts match what was on disk. The unanswered request is kept as an expired record and its thread is marked interrupted. Opening the copy starts nothing |
| 07:00        | Three requests from the evening are sent again with their original keys                                  | Each returns its recorded result and changes nothing. A reused key with a different request is refused. The old approval can no longer be answered                                                                      |
| 07:00        | First tick after the restore                                                                             | The sleeping thread wakes and runs on its own account. The five hourly runs missed from 02:30 to 06:30 become one run, and the next is due at 07:30                                                                     |
| 07:05        | The user retries the interrupted task                                                                    | It asks for approval again and edits once                                                                                                                                                                               |
| 07:10        | The user moves the paused task to the work profile and resumes it                                        | Choosing the account starts nothing. Resuming runs it there in a new session                                                                                                                                            |

At the end every edit appears once in the edit log, every provider call used the account its thread had at the time, no session was reused on another account, and the measured turns per account equal the calls that got past the limit.

## Boundaries of the simulated night

| M3 criterion             | Covered by the simulation                                                                                      | Needs a live trial                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overnight workload       | State transitions, queue order and persistence across about nine simulated hours                               | Real elapsed time, real turns, memory and disk growth, the wall clock and timers                                                                         |
| Quota reset              | A paused thread retries only after a chosen wake time, a resume or a retry. It never changes account by itself | How Codex and Claude actually report a limit and a reset. Whether a paid or overage path exists outside Hive's control                                   |
| Host restart             | A graceful update restart and a hard stop, both followed by a reopen from disk                                 | A killed process or a real power loss mid-write. Desktop autostart and the Windows updater. Provider processes left running                              |
| Missed scheduled run     | Missed hourly runs collapse into one. A one-off run fires once                                                 | Sleep and wake of the host, clock changes and daylight-saving boundaries                                                                                 |
| No duplicate job or edit | Receipts replay. Expired approvals cannot be answered. A resumed or retried turn keeps its session reference   | Whether a real provider session knows what it already did. Here the scripted session remembers its edits, as a stand-in                                  |
| Backup and restore       | The core backup, verify and restore functions on a stopped database                                            | The command-line tool's lock and path handling, covered in `tests/backup.test.ts`. Restoring on another machine, where sessions and sign-ins are missing |

The simulated night alone does not exercise isolated workspaces, Swarm reviews, notifications, the desktop shell or cleanup. See the separate checks above and the [Windows workflow](windows.md). No scripted run can establish how a particular subscription, driver or sleeping physical machine behaves.

## Behaviour to know before a live night

- A running turn or an unanswered approval on a shared-project thread holds the project. Every other provider thread in that project waits behind it, including scheduled runs.
- A recurring schedule runs only when its thread is idle. If a run fails, is interrupted or pauses on quota, later runs wait until someone resumes, retries or sends a message.
- A run that was already queued when the host stopped runs after the restart, and one catch-up run can follow it. That is two runs at most, never one per missed hour.
- The rehearsal leaves the reported reset unselected. Hive waits for an explicit decision. Separate tests cover [Sleep until reset](schedules.md#wait-for-a-usage-reset) and calendar repeats across daylight saving.
- A quota retry adds a system message and keeps one copy of the user prompt in history.
- If the first request hits quota before a session opens, the retry can use the same project notes on the same account. Changing accounts, editing the notes, disabling them or deleting that queued turn prevents reuse. Tests in `tests/usage.test.ts` cover these boundaries.
- When two profiles have the same provider and model, switching still starts a fresh session. Resuming without a switch preserves the original session.

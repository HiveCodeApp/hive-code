# Scheduling a thread

Use the clock in a new thread, choose a start date and time, and select **Set schedule**. Check the account, model, mode and workspace, then send the message. The clock keeps the schedule on the draft if you visit another chat before sending. Unsent drafts are local to the open page.

Keep the project open and the host running. A closed desktop app cannot wake the PC. When you reopen a project, Hive queues one catch-up for overdue work when the thread is idle. A previously queued run keeps its place. Another catch-up can follow it if a later occurrence was missed. A blocked, failed or interrupted turn needs attention before the schedule can continue.

## Choose a repeat rule

| Repeat | When it runs |
| --- | --- |
| Once | At the selected instant |
| Every hour or Every 24 hours | After the fixed elapsed interval. Local time can change with daylight saving. Existing schedules keep this behavior. |
| Daily or Weekly | At the same clock time in the selected time zone. Weekly uses the weekday of the start date. Hive remembers the zone if you travel or reopen the project elsewhere. |

For calendar repeats Hive rejects a nonexistent start time, skips a date with a missing clock time and uses the first occurrence of a repeated clock time. The editor shows the first two planned times when available. If the host cannot calculate a future occurrence, Hive pauses that schedule for editing.

Leave **Total runs** blank for unlimited repeats or enter 1–365. The first run counts. A slot is spent when Hive queues the run. A quota retry, a restart and an update continuation do not spend a second slot. A missed interval that coalesces with others costs only one slot.

## Manage upcoming runs

Click the scheduled time by the composer.

- **Pause schedule** prevents new occurrences. Active work and the queue are unchanged. **Resume schedule** allows one overdue run to catch up. To skip missed work instead, edit the paused start time to a future date before resuming.
- **Edit timing** changes the next start, repeat rule and remaining count. The original prompt and files stay attached. Editing a paused schedule leaves it paused.
- **Run now** uses the next slot early. For example, running Tuesday’s daily check on Monday night leaves Wednesday as the next date. It requires an active schedule and an idle thread. Normal account, machine and permission checks apply.
- **Cancel schedule** removes future runs after confirmation. **Stop** on a working thread also stops work and clears the queue.
- If another window changes the schedule or a run fires, reopen the controls to act on the new time.

The schedule uses its thread’s checkout. An isolated worktree stays on its own history. Future prompts and attachments follow an explicitly confirmed account or model change. An **Ask** schedule keeps Ask even if the machine default later becomes Auto. The active turn can still be changed explicitly. Inspect each provider’s [permission behavior](provider-notes.md) before scheduling unattended work.

## Quiet checks

Hive can move a successful Normal scheduled check into **Settled** if the provider returned no text beyond whitespace, no tool or status events and no approval requests. The first check qualifies, as does a later check if the thread was already settled. A message such as “No changes” stays visible. So do existing results left in Working, manual chats, retries after a failure or limit, and interrupted runs continued after an update.

A follow-up, steering or explicitly returning a check to Working keeps it there. The next occurrence still runs and returns the thread to Working. Settling keeps the history and schedule intact. It does not authorize workspace cleanup. Desktop notifications remain limited to situations needing attention.

## Wait for a usage reset

After a quota pause, **Sleep until reset** offers a single retry on the same profile when Hive has a recent, explicit limit and a future reset time. Where multiple windows are exhausted, Hive uses the latest known reset. If a fresh exhausted window has no reset time, use the moon to choose a wake time or stay paused.

Hive checks recorded limits at wake and again before dispatch. If the original account is still connecting or a machine is busy, the retry stays tied to that account and queue item across restarts. A new limit blocks it until another decision. Removing the sleeping retry leaves future occurrences intact. A follow-up already in the queue still waits for the chosen wake time. A retry that hits quota again waits for another decision. No automatic account switch or paid fallback is requested. A reported reset does not guarantee capacity.

## Compatibility and checks

Using a calendar repeat, run limit, paused schedule, saved Ask rule or reset wake can upgrade the project to schema 9. Older builds refuse to open it. Keep a [backup](backup.md) before downgrading.

Run the calendar, schedule-controls, quota-reset, usage and overnight tests with scripted providers. After building, run `pnpm exec tsx tests/schedule-browser.ts` for desktop and phone-width flows. The [overnight rehearsal](overnight.md) uses a simulated clock. The [elapsed run](overnight.md#elapsed-time-run) uses real timers. Physical sleep and provider-reported reset accuracy need separate validation.

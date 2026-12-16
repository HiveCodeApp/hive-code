# Chat modes

The speech bubble beside the model opens four optional modes. Click the × beside the selected mode in the composer or menu to return to Normal. Double-clicking the active mode in the composer also clears it. The sidebar icon follows the selection. Sending saves the mode with the thread, including for follow-ups and scheduled runs. Switch modes between jobs after clearing pending schedules. The moon in the thread header opens Sleep.

| Mode | How it works |
| --- | --- |
| Normal | The lead takes the request without starting an extra Hive turn. |
| Swarm | Agents share a checkout by default. For independent drafts, choose separate worktrees. Expand the team to choose assignments, accounts and models. The lead finishes shared work or summarizes separate drafts. |
| Review | The lead completes the request. One read-only agent then inspects the work in the same folder and reports a verdict directly in chat. A failed or stopped lead starts no review. Hive selects Opus 5.5 when a connected Claude account lists it. Otherwise choose an account and model explicitly. The demo simulates this check. |
| Zerg | The same team gets first use of available slots ahead of ordinarily queued threads in this project. Start now retains precedence. Switch between Swarm and Zerg while running to adjust priority. Running tasks keep their slots. The machine limit, hardware checks and account limits still apply. |
| Persistent | The lead works toward the goal across turns, checking the outcome and carrying progress forward. Each iteration uses a normal slot and can consume subscription allowance. Stop cancels further iterations. A follow-up takes precedence over the next automatic attempt. |

Persistent relies on the lead reporting completion with evidence. It pauses for human input, empty output, three identical progress reports or three replies without a recognizable progress signal. Send guidance to continue. The usual approval, provider failure and quota controls apply.

Swarm and Zerg start with eight agents or the simultaneous turn limit, whichever is higher. Use **Add agent** or remove individual agents to choose a team of 1–32. Extra agents queue until slots free up. Each agent can consume subscription allowance. While the lead waits, **Team decisions** in the lead chat lists pending approvals from this round. Expand a request, check the agent, account and operation, then choose **Approve once** or **Deny**. Only that request is answered. You can also answer from the agent’s thread. A request that another client already answered or that expired on restart cannot be approved again.

To try this without an account, choose the local demo, select **Swarm → Edit agents → Lead decides**, leave the first two agents parallel and send `/approval`. With two free slots both agents ask for a simulated edit. With one slot they ask in turn.

Assign separate files where possible. Hive asks agents to preserve each other’s work, but parallel edits can conflict. Turning off **Run threads together in the same folder** serializes writers, including agents in a shared isolated worktree. Existing read-only jobs and schedules keep their permissions across the update.

A local demo stays local. On live accounts, check the recipients before sending. New Swarm and Zerg slots start with the lead’s account and model. Adding another slot copies the first agent. Each helper receives its focus, the task and any attachments. Review also shares the lead’s result. A team uses one account per provider: agents on the lead’s provider use the lead’s account, and agents on the other provider share one account. Teams saved with more accounts move to the first one listed for that provider at their next round, and the chat says so. Finish or stop a round before changing its accounts. Select only accounts authorized for each assignment. Each helper uses a provider turn and Hive never silently switches a disconnected helper. A machine limited to one slot runs helpers in sequence. Reports for the lead share a 14,000-character budget. Missing reports are identified even if all helpers fail.

## Reuse agent roles

Open **Settings → Project context → Agent library**. Give a role a name and a one-line assignment, then choose **Save role**. Each project can store 24 roles with names up to 40 characters and assignments up to 160 characters. Keep secrets out of both fields.

In Review, Swarm or Zerg, open **Use a saved role** beside an agent’s assignment. Select a role to copy its text, or open the library from the same menu. You can edit the copy before sending. The account, model, permissions and prerequisites stay as you set them. Selecting a role never starts a run.

Changes apply to future selections. Deleting a role leaves existing drafts, thread history and earlier backups intact. If someone else edited the library first, reload before saving.

## Separate Git worktrees

For independent changes in a Git project, start a new thread with a connected account and **Own worktree**. Choose **Swarm** or **Zerg**, open **Edit agents** and enable **Separate Git worktrees**. This choice stays with the thread. The local demo has no worktree option for agents.

Each selected writer starts from the lead’s original commit, including in later rounds. **After** passes reports only. For example, a documentation agent can use an API agent’s report, but a test agent cannot run that API patch until you combine the changes. Keep the shared checkout when workers need to run each other’s code.

With **Lead decides**, the lead can still work alone. If it delegates, it summarizes the reports in a read-only turn. To see the actual changes, open a worker and choose **Project changes → Review integration**. Select up to 32 workspaces. Use **Add prerequisites** to include missing dependencies, then preview the diff. [Create a review branch](workspaces.md#review-integration) to test the combined changes. Hive leaves the merge to you.

## Let the lead choose agents

In **Swarm** or **Zerg**, open **Edit agents** and select **Lead decides**. Keep only the accounts and assignments you’re willing to use. Sending saves the choice for that thread, including follow-ups and scheduled runs. Choose **All agents** to go back to the default, where Hive queues the whole roster first.

With **Lead decides**, the lead starts first. It can finish alone or request one team of up to 32 agents. Each selected agent receives the original request, its attachments, the selected team’s focus labels and a short individual brief from the lead. They use the workspace choice saved on the thread. Their reports can flow between accounts through prerequisites and back to the lead. The lead takes another turn to check the results. Each turn uses its selected account’s allowance and passes through Hive’s machine limits.

For example, give one agent a database assignment, a second agent an interface assignment and a third agent a test assignment set to **After 2**. The lead can send an interface task to agents 2 and 3 and skip the database agent. The board numbers the selected agents in roster order for that round. The saved roster stays intact. In the local demo the scripted lead selects the first two slots, or one if only one is available.

During selection, follow-ups queue as separate requests. To withdraw a request, stop the lead. You can steer workers and the final lead turn as usual when the provider supports it. Ask mode carries through to the selected work. Finish or stop a delegated round before changing its accounts or models.

Hive reads a turn-specific directive from the lead’s final reply. Both the stream and the live adapter’s final answer must agree. Incomplete selections, missing prerequisites, duplicate slots, attempts to override accounts and mismatched replies start no agents. The lead can still have edited files before a failed selection. Check the work before retrying. Workers and the final lead turn cannot open another Hive round. These limits apply to Hive-managed agents. Provider-native tools have their own controls.

The first saved **Lead decides** request requires project database version 6 or later. Older builds refuse to open it to prevent them from starting every agent automatically. Keep a [backup](backup.md) from before the upgrade if you need to roll back.

## Run one agent after another

In **Swarm** or **Zerg**, open **Edit agents**. Leave independent assignments on **Parallel**. For example, have agent 1 implement an API and agent 2 build the client. On the test agent’s row, open **Parallel** and check agents 1 and 2. **After 1, 2** means the test agent waits for both reports. **Parallel** clears every selection on that row.

Only earlier agents can be prerequisites, so a team cannot create a cycle. With **Lead decides**, selecting a dependent also requires the lead to select every prerequisite, including earlier steps in a chain. Hive rejects incomplete selections. Before removing a required agent, uncheck it in every dependent row. Removing another agent renumbers the remaining links automatically.

A waiting agent uses no slot. **Start now** and Zerg priority cannot bypass a wait. Approvals, usage pauses and interrupted work hold the branch. Retry an interrupted prerequisite to continue. If any prerequisite fails, stops or finishes without a report, Hive skips the dependent branch immediately, clears its queued messages and tells the lead which reports are missing. Other agents can finish. A later retry does not revive skipped steps. Send the lead a new request to run another round.

Hive sends the end of each selected report in roster order, dividing a total of 4,000 characters evenly between them. This can share project content across accounts. Choose accounts accordingly. Hive treats the text as untrusted. A report alone cannot prove tests passed. If a participating account no longer matches the roster, Hive still waits and withholds the entire set of reports from that dependent. The lead receives its usual summary. Updates and retries keep the same handoff for the same account. Each new round uses fresh agents.

**Compatibility.** Saving a single prerequisite requires at least database version 5. Saving multiple prerequisites on one assignment requires version 7, including when the lead may choose to work alone. Older builds refuse to open the project. Keep a [backup](backup.md) before upgrading if you need to roll back.

## Add a computer to the team

The computer running the lead coordinates the round. A [phone](companion.md) can start a Swarm on a selected computer. During an active Swarm or Zerg round, the desktop owner can [add one paired agent](task-hardware.md#add-a-paired-agent) with an explicit assignment. The worker has its own isolated checkout and account. The coordinator receives a verified text report. Files stay on the worker. The first use requires database version 10 on the coordinator.

## Reading replies

The stacked icons in the thread header count subagents by provider. Open the stack to switch between the parent and individual chats, or choose **All replies** to reopen the reply groups in the parent chat.

Each group shows the latest answer from each agent. Select a name to inspect earlier messages and tool calls. Agents spawned together share a group. A new parent message, tool call or turn starts a separate group so each stays at its place in the conversation.

## Steering and recovery

A failed writable agent can retry its assignment while the team is still collecting replies. Once the lead has collected the round, open that agent and choose **Close failed turn**. If messages are still queued, **Stop and clear queue** discards them too. Check for partial edits before sending a follow-up to the lead. An update during a lead’s continuation after a wait resumes that lead without starting another team.

Select running or queued agents on the board to send a message. For agents waiting on approval, Hive queues the message and leaves the decision open. Hive queues [heavy tasks](host.md#heavy-tasks) for a separate capacity check on each writable agent. For ordinary messages, Hive steers a running agent when supported, adds a clarification to a queued assignment when it fits, or queues a follow-up with the same permissions. Check the agent’s reply to confirm it acted on the message. Hive never retries an unconfirmed live steer automatically.

If a writable agent is working in Ask, queued messages to that agent keep Ask through a restart or retry. Changing the machine default to Auto leaves those messages restricted. To steer one into the current turn, switch that turn to Ask first. A later independent chat uses the current settings.

The whole selection is validated before any delivery. An expired target rejects the request. The command receipt and recipient updates are saved together. If the browser loses the response it retries once with the same receipt, which prevents duplicate delivery. Check thread history before resending after a reload or service interruption.

Stop an individual agent to continue without it. An interrupted turn waits for a retry or explicit stop. Open a paused agent to resolve a quota or account issue. Stopping the lead cancels its descendants. A service restart never silently retries interrupted turns.

## Compatibility and limits

Using a reviewer list requires database version 3 or later. Use an up-to-date Hive build for chat modes. Older builds do not understand pending team work or goal continuations. Legacy proposal-based Swarms keep their original behavior until you select a new mode. Older builds cannot safely interpret multiple active children and will refuse to open it. Existing single-review threads still work. A completed legacy child without a recorded result may appear as missing if it was awaiting synthesis at upgrade.

This release coordinates local threads through Hive. Provider-native delegation tools, nested task graphs, writable child branches, automatic merges and remote job dispatch remain separate work. For independent editing, start [isolated threads](workspaces.md) and [compare their changed paths](overlaps.md).

# How Hive should behave

[README](../README.md) · [Technical design](architecture.md)

The product decisions below reflect the planning discussion. Exact labels, thresholds, providers available on each account and UI layouts remain provisional.

## Starting work

Open a project or a scratch conversation. Choose a machine or let Hive choose from trusted hosts. The composer shows the current agent, account, model, speed, Swarm state and execution host. Keep uncommon settings behind a details control. Show a prominent action only when a decision is required. Give the interface an original identity. Themed visualizations stay optional.

| Independent setting | Choices and behavior |
| --- | --- |
| Task | Auto, Code, Plan, Research, Review, General. Auto suggests a visible choice from the prompt and project. A manual selection wins. |
| Execution | Single agent, explicit delegation or Swarm. Swarm proactively divides the objective, recruits agents and checks results. |
| Model | Pin a model, let the lead choose, or use a routing policy. Show the actual selection and why. |
| Reasoning and Fast | Show native settings only where supported. Optional Fast preferences can choose a faster eligible model, reduce reasoning or streamline planning. Preserve project-required tests and approvals. |
| Autonomy | Plan only, supervised, automatic within a policy, or full access within the host and project permissions. A child can only narrow its parent's grants. |
| Placement | Automatic, ask first or pinned host. Set project and machine exclusions. |
| Workspace | Read-only snapshot, isolated writable checkout or deliberate shared access. Show the base revision and any local changes omitted. |
| Priority | Interactive, normal or background. Give waiting work a fair turn across active projects. |

Example — a user selects Fast and Swarm together, pins the lead to a preferred subscription, and allows the lead to choose reviewers from an account with another provider. A team uses one account per provider. The model picker explains any unavailable options. No paid API key is enabled by connecting a subscription.

## Steering and collaboration

A thread contains runs. Each delegated task has an interactive child thread, its own timeline and a board entry showing dependencies, owner, machine, state and result. Members can communicate directly, tag a peer or post a decision to the shared board. Messages carry a sender and target. A peer message cannot grant permissions or impersonate the user.

| User action | Expected feedback |
| --- | --- |
| Steer now | Show whether the provider accepted input into the active turn. If unsupported, offer queue or interrupt and resume. |
| Queue | Show the next message, allow editing or withdrawal and send it after the current turn. |
| Interrupt | Show which provider and subprocesses stopped. Check for partial effects before resuming. |
| Pause or sleep | Stop taking new work. Explain any running job that needs to finish, checkpoint or be stopped explicitly. |
| Direct or broadcast | Preview recipients, deliver once to each and show individual delivery states. Broadcast goes to current recipients by default. |
| Take over | Suspend further autonomous changes on the chosen task. Let the user inspect, edit and return control from an updated checkpoint. |
| Stop swarm | Block new descendants immediately, cancel running members and surface unreachable machines until their state is known. |

The lead tracks dependencies and returns one report covering changes, test evidence, unresolved conflicts and decisions. Agents may challenge an approach, ask for clarification or hand a task back. End repeated delegation loops with a visible blocker. A stopped or waiting parent must not prevent its children from returning results.

## Running out of usage

If a provider reports exhaustion, save the last confirmed progress and explain which account and tasks are affected. Display reset time only when available. Offer **Change model**, **Switch account**, **Sleep until reset**, **Sleep until a chosen time**, and **Stay paused**. Hide unsupported choices with a reason. Never spend API credits, rotate accounts or move private context to another provider automatically in response to a limit.

On a switch, preview the destination, expected billing class and handoff contents. If session transfer is unavailable, start a fresh session with the objective, approved summary, revision, completed work, verification and open questions. Keep original history accessible. Independent branches may continue. Block only descendants that depend on missing work or the exhausted account.

Sleep is available manually too. A sleeping thread keeps durable state, releases unnecessary processes and protects unfinished work. On wake, recheck access, quota, machine availability, revision and pending actions. If blocked, explain why and provide another choice. No blind retry loop.

## Time, events and notifications

Support one-time, recurring, event-based and conditional work, including scheduled swarms. Translate natural language into an editable schedule with a timezone, next occurrences, target project, thread behavior, account, permission policy, run limit and destination machine. Require confirmation before enabling. Provide pause, edit, run now and history.

- Default to one active occurrence. When offline, offer one catch-up or skip. Avoid replaying every missed occurrence.
- Display daylight-saving behavior in the preview. Give each intended occurrence a stable identifier.
- Recheck all authorizations at execution. Scheduled work requiring a decision waits for a person.
- Notify on a blocked task, failure, meaningful result or requested completion. Group repeated alerts. Quiet successful checks can settle automatically.
- Example triggers include a quota reset, a trusted desktop coming online or a verified project event. Treat external payloads as data.

## Agents and memory

A specialist is a reusable template with versioned instructions, preferred accounts and models, tools, skills, limits, memory scope and delegation rules. Temporary agents expire with the task. Keep the template version used by each historical run. A template never enlarges the caller's permissions.

| Memory | Examples | Proposed write policy |
| --- | --- | --- |
| Global | Language and personal preferences | Explicit save or confirmation before promotion |
| Project | Build commands, conventions and decisions | Propose durable changes with a link to evidence |
| Agent | Specialist preferences and methods | Private to the owner and scoped to the originating project by default |
| Thread | Conversation, summaries, active work | Automatic within the thread's retention policy |
| Swarm | Shared plan, assignments and findings | Automatic for participating members, archive with the swarm |

Provide inspect, edit, pin, forget, disable and export controls. Record origin, author, scope, timestamp and supersession. Exclude credentials and secrets. Rebuild derived search entries after deletion and explain what remains in immutable user-visible history or backups. Keep retrieval inside authorized scopes even when two projects use the same specialist. Project documents and agent text cannot rewrite permissions.

## Desktop, mobile and voice

- The desktop shell can manage a local service. Closing the UI leaves remote work alone. Clearly distinguish stopping a service from closing a window.
- A paired phone can launch a thread on a machine, inspect progress and diffs, dictate a steering message, answer questions and stop a swarm. Reconnect from the last confirmed event. Show stale state offline and revalidate approvals on return.
- Dictation defaults to an editable draft. Support push-to-talk, live text, optional hands-free capture, a visible microphone state, a project dictionary and a selected agent or thread. Confirm consequential commands. Never interpret background audio as permission.
- Prefer device transcription or a chosen trusted host. Discard transient recordings after transcription by default. Use free local or device speech output when practical. Otherwise provide dictation alone. Do not silently send audio to a cloud or start a paid voice session.
- Investigate opt-in phone compute for short local tasks once the companion is reliable. Advertise foreground, battery, temperature and runtime restrictions. Never make a phone the only worker for an unattended critical job.

## Play while agents work

Open **Agent Arcade** to find **Floe Fox**, **Agent Roll**, **Signal Link**, **Lock Shift**, **Swarm Survival**, **Midway Magic**, **Stratos**, **Aim Relay** and **Vault Tanks** in a searchable grid. Enable **Pulse Pairs** or install a [local game package](extensions.md) in Settings. In Agent Roll, the player guides a transparent ball with a robot pilot inside it. Roll through short, hand-designed AI-themed courses, collect tokens and reach the goal. Use momentum, ramps, narrow bridges and optional token routes to reward control. Make the ball’s rotation and the avatar’s movement easy to read. Use the running agents to vary the scenery and effects.

Collectible tokens are game points only. They never consume, award or represent real account usage. Keep account names, prompts, paths and code out of the game. A player can fall, restart the current stage and finish a course even when the task is still running.

Support a dock, pop-out, fullscreen and passive view. Provide keyboard, touch, reduced motion, sound and frame-rate controls. Run rendering on the viewing device. Reduce effects or suspend when foreground work needs resources. Store cosmetics, progression and achievements separately from the project.

When an agent needs input or finishes a turn, show a quiet notice in the Arcade header. The player can keep playing or click the notice to open the thread in Hive. Give pending requests priority and reconcile answers from another device. A game action can never approve a command. A lost run, crash or uninstall cannot cancel an agent.

Use the same limited activity feed and connection pause for future games. Prove portability with a second small game before publishing an SDK.

## Extensions and marketplace

Support providers, tools, workload types, agent packs, skills, visual panels, games, themes, communication integrations and automation triggers. Start with local packages. Show requested access, compatibility, author, version and update changes. Keep secrets, raw conversation content and shell access outside default grants. Ask again for expanded permissions. Let users disable, uninstall or roll back a package without losing a thread.

Before community distribution, define publisher verification, package integrity, review, abuse reporting, revocation and an update rollback process. Include a minimal example, manifest schema, compatibility policy and test harness. Leave monetization undecided.

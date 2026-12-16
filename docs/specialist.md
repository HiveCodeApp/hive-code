# Specialists and saved memory

Open **Settings → Project context** in a project on the computer. Hive starts with no saved specialists or memories. You decide what to save. Hive never turns agent output or chat history into saved instructions automatically.

## Choose a specialist

1. Under **Saved specialists**, choose **New specialist**. Name it and describe its job. For a release reviewer, try “Check compatibility with the previous release and call out any new migration steps.”
2. Use **Skills** for preferred methods. Choose tool access and a limit on the number of Hive agents the lead can request. Leave **Include specialist notes** on if this specialist should receive its own saved memories.
3. Optionally restrict the match to a connected account and one of its listed models. **Save profile**. You can have up to 16 profiles in a project.
4. In a new local chat, open the book in the composer. Choose the specialist. If it requires a different account, switch accounts yourself first. A required model applies while the specialist is selected. Removing it restores the previous choice in the draft.
5. To assign a specialist to an individual local Swarm or Zerg agent, open that agent’s assignment menu. Check its name, model and assignment before sending. A reusable [agent role](swarm.md#reuse-agent-roles) supplies an assignment. A specialist also carries instructions, constraints and optional notes.

The project context switch **Use in new threads** must be on. A profile that changes before you send needs to be selected again. Hive checks the saved revision and matching account again when it uses the instructions. An edit or deletion while work is queued cannot substitute new instructions for the version you chose.

**Ask first** keeps tool decisions with you even if the machine uses Auto. A lead’s Ask restriction also applies to its team. **Read only** uses the provider’s existing review restrictions and keeps a lead solo. Inheriting the machine default keeps its ordinary permission policy. Zero agents also keeps a lead solo. These limits apply to Hive delegation. They cannot change the operating system sandbox or grant a provider new capabilities. Hive includes skills as instructions in the request.

A selected profile applies to the first eligible request. The thread retains its restrictions after a profile edit or deletion. Use a new thread for a changed policy. A completed worker configuration stores the effective model. If the original draft choice is no longer available, clearing a model-bound specialist on a saved worker resets that slot to the provider default.

## Choose context for one chat

The original **Project specialist** is still available for a name, instructions and one saved decision. Enable **Use specialist in new chats** and save to apply it automatically in new local Normal chats. Selecting a saved specialist replaces that default for the chat.

For an unscheduled Normal chat, **Skip specialist** keeps enabled project notes, the project overview and eligible saved memories. **Skip project context** omits all of them and prevents later recall on that thread. These choices and explicit specialists keep the draft local. **Use project settings** clears the override. No chat setting turns disabled project context on.

This controls what Hive adds. The [thread board](coordination.md) has its own switch. Files, attachments and instructions loaded directly by a provider are independent.

## Save and review a memory

In **Saved memories**, choose the narrowest suitable scope. Write a single convention, such as “Run the parser fixtures before proposing a grammar change.” Choose the target where required, then **Save memory**.

| Scope | Which requests can receive it |
| --- | --- |
| Project | The first request of a new local Normal chat in this project |
| Global | The first request of a new local Normal chat in any project using the same private Hive home |
| Specialist | The selected lead or local working agent with this exact specialist and its notes enabled |
| Thread | A queued follow-up on the selected top-level thread |
| Swarm | The selected team’s next queued round, including the lead and its local working agents |

A project has room for 48 memories across its four project-specific scopes. Global has a separate 48 entries and requires a private Hive home. A note may contain 800 characters. Pinned notes come first, then the most recently edited. Hive includes up to 4,000 characters of eligible note text per request and skips entries that do not fit.

The queue records identifiers and revisions. Dispatch checks the original project context, target, account and current versions again. Editing, muting, disabling or forgetting a note before dispatch prevents an old grant from using it. Live steering does not add new context. The local demo, scratch space, scheduled tasks, phone-originated requests, paired handoffs and read-only team reviewers do not receive these saved preferences. Reusing an existing provider session may retain information already shared there.

## Change or forget

- Review entries, pin important ones, turn off individual notes or disable recall for the book. The project switch for memory covers all four project-specific scopes. Global has its own switch.
- Export the selected scope to a local JSON file before deleting if you need a copy. The file contains readable text. Keep it private.
- **Forget memory** removes a single entry. Forgetting a saved profile also removes its linked notes in the same transaction. The original project specialist has a separate **Forget** action. Stale windows cannot silently restore an older version.
- Previous messages, service sessions, exports and backups may still contain text that was already shared. Restoring an old [project backup](backup.md) can restore the project preferences in it. Global memory stays with the Hive home.
- Avoid credentials and sensitive details. Hive rejects recognizable secret patterns, but anyone with access to the authenticated editor or local database can read saved text.

## Suggest a model by task

Open **Settings → Accounts & models → Task preferences**. Enable suggestions and choose a listed model for Code, Debug, Review, Tests, Writing, Research or General. You can add up to eight literal keywords or phrases to a rule. A matching phrase takes priority over the built-in local classifier. The first matching rule for the current provider wins.

Suggestions apply to an unscheduled new Normal chat without a saved default model, manual choice or selected profile. Hive checks the connected account’s catalog and shows the task type and suggested model in the composer before you send. **Use provider default** opts out for this draft. You can also pick another model. A missing match leaves the provider default alone. Rules never sign in, switch accounts, buy capacity or send prompts for classification.

See [M6 checks](verification.md#personal-agents-and-voice) and [voice controls](voice.md).

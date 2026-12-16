# Giving an agent a key

Some work needs an API key, a token or a password. Don't paste it into the chat. Messages are stored in plaintext and sent to the model provider. The agent can ask Hive for the key instead. You type it into a separate window, and Hive runs one command with it or writes it to one private file. The agent gets the result without the key.

## Try it

1. Open the demo and send `/key`. The thread waits for you, as it does for an approval.
2. Select **Review keys**, type anything into the private window and select **Run with key**. Nothing runs.
3. Send `/key file` to see a request to write an env file. **Decline** refuses it. No file changes.

In live work, tell a Codex or Claude agent what needs a key. Hive tells it how to ask, but the model decides whether to. If it asks for a key in the chat, tell it to use Hive's private key request.

## What you are asked

| Request             | What happens if you allow it                                                                                                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run a command       | Hive runs the exact command shown, once, in the thread's folder. The keys are environment variables for that command. The agent gets the exit code and up to 24,000 characters each of output and errors, with the keys removed. |
| Save to an env file | Hive writes the keys to the file shown, such as `.env.local`. Other lines stay as they were. The agent learns that the file was saved.                                                                                           |

Read the command before you allow it. The label and reason are the agent's own words. Hive always asks, in **Auto** too and for a key you saved, so a scheduled or overnight run waits for you. A request stays open until you answer, stop the thread, or close or restart Hive. It is never sent again by itself. After a restart, ask the agent to try again.

A paired phone shows that a thread is waiting. Keys can only be entered on the computer.

Hive refuses some requests before you see them: a command that already contains what looks like a key or has invisible characters in it, a name that changes how programs start, such as `PATH` or `NODE_OPTIONS`, and an env file that is outside the thread's folder, behind a link or not ignored by Git.

Only the agent doing the work can ask. Reviewers, other read-only agents and work sent to a [paired computer](task-hardware.md) can't.

## Where the key goes

A key you use once stays in the memory of the Hive service until its command ends. It is not written to the conversation, the project database, a [backup](backup.md), receipts or logs. Hive records the names of the keys and your decision.

If you tick **Save for this project**, Hive encrypts the key for this project in its private state folder. Saved keys are listed by name in **Settings → Project context**, where you can forget one. Their values are never shown again. To change one, select **Replace** the next time an agent asks for it. Backups leave saved keys out.

How well a saved key is protected depends on the host:

- **Desktop sign-in.** In the Windows app, the operating system seals the encryption key for your account.
- **Private file.** Everywhere else, such as Linux or an always-on host, the encryption key sits in another file that only your account can open. This protects a copied project file. It does not protect against a program running as you, or someone who copies the whole state folder.

A key in an env file is plain text, as the programs that read it expect. The file is readable only by your account, but an agent working in that folder can open it. Prefer a command when both would work.

## What this can't prevent

- **The command has the key.** It can send it anywhere, store it or print it in another form. Hive removes exact copies and common encodings from the output: JSON, URL and Base64 forms, and single lines of longer keys. A command that reverses, splits, hashes or encrypts a key gets past that. Your decision about the command is the real protection.
- **The command runs outside the provider's sandbox**, with your account's permissions and network access, even if the agent itself is confined.
- **Other programs running as you** may be able to read a command's environment while it runs. That includes commands an agent started earlier.
- **Scripts can change.** You approve the command's text. If it runs a script from the project, read the script too. An agent can edit it before you answer.
- **Very short keys** can't be removed from output safely. If a key has fewer than four characters, the agent gets no output.
- **Stopping can't undo.** Stop, a time limit or closing Hive ends the command and the processes it started. Anything it already sent or changed stays that way. A process that detaches itself can outlive it.

Use a test key, or one with few permissions and an expiry date, when the service offers it. If you think a key got out, revoke it at the service that issued it.

## How it connects

Hive offers two tools over the Model Context Protocol, `run_with_secrets` and `save_secrets_to_env_file`. They are served on loopback with a random token for each turn, which stops working when the turn ends. Codex receives the address and token over its standard input. Claude Code reads them from a private temporary file that Hive deletes after the turn. Neither appears on a command line. See [provider notes](provider-notes.md#private-key-requests) for what was checked with each CLI.

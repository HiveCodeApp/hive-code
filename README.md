# Hive Code

**Hive** is a home for your coding agents. Run Claude Code and Codex side by side, put them on a team, and keep track of what each one is doing, all on your own computer.

Hive saves conversations and queued work locally. Agents can each get their own copy of the project so they don't trip over each other. In Ask mode they check with you before they act. [Unsent drafts](docs/windows.md#recover-an-unsent-message) have a shorter lifetime, so copy them before quitting.

It also doesn't take itself too seriously. There's an arcade for while your agents work, a mode called Zerg, and bees that fly around while it updates. The engineering is serious. We're trying not to be.

> **Early days.** Hive is young, moves fast and has sharp corners. Keep your projects in Git, and [tell us](https://github.com/HiveCodeApp/hive-code/issues) when you find one.

## Get it

**Windows 11:** [download Hive-Setup.exe](https://github.com/HiveCodeApp/hive-code/releases/latest/download/Hive-Setup.exe) and open it. Windows may warn you about an unknown publisher, because the installer isn't signed yet. See [installing and updating](docs/windows.md#install).

**Anywhere else:** [run it from source](docs/guide.md#run-from-source-in-a-browser) and use it in your browser. Linux is what we test. You need Node 24 and pnpm.

You'll also want [Claude Code](https://code.claude.com/docs) or the [Codex CLI](https://developers.openai.com/codex/cli/) installed. No account yet? Choose **Try the local demo** on the first screen. It uses scripted agents and costs nothing.

## What it does

- **Runs many threads at once.** Threads in [separate Git worktrees](docs/workspaces.md) can edit the same files in parallel. [See where edits overlap or steer a thread](docs/coordination.md) while it works.
- **Builds teams.** In [Swarm](docs/swarm.md), several agents split a task and report to a lead. In **Review**, one agent checks another's work. **Zerg** is for when subtlety has failed you.
- **Keeps you in charge.** Approve commands one by one in Ask mode, steer an agent in the middle of a turn, or stop it.
- **Waits so you don't have to.** [Schedule work](docs/schedules.md), run it overnight, or sleep until a usage limit resets.
- **Shares your hardware.** Hive watches CPU, memory and GPU before it starts more work, and can [send jobs to your other computers](docs/task-hardware.md).
- **Follows you around.** [Check in and steer from your phone](docs/companion.md) over your own private connection, or [talk instead of typing](docs/voice.md). Speech can be turned into text on your own device.
- **Stays on your machine.** Chats, settings and queues live in local files. There's no Hive account and no Hive server. What you ask an agent goes to that agent's provider, as it would in a terminal.

The [guide](docs/guide.md) covers all of it.

## The less serious parts

Open the gamepad for the [Agent Arcade](docs/hive-rush.md): guide a fiery fox across melting ice, roll a robot around the sky, bank tank shots off a maple table, or play a rooftop rhythm set. A button in the header tells you when an agent needs you. It won't judge you for finishing the level first.

None of it gets in the way. If you never open the arcade, it never opens itself.

## Your accounts

Hive is an independent project. It is not affiliated with, endorsed by or sponsored by Anthropic or OpenAI. Claude, Claude Code, ChatGPT and Codex are their owners' trademarks.

- **Bring your own accounts.** Hive starts the official Claude Code and Codex tools you install, and you sign in through them with an account that belongs to you. Don't share an account or use someone else's.
- **You choose how Claude is billed.** Sign in with a Claude subscription, or with Anthropic Console to pay per token. Hive labels Console accounts **API billing** and never moves a chat from one to the other by itself.
- **One account per provider in a team.** A team can combine one Claude account with one ChatGPT account. It can't spread work over several accounts of the same provider.
- **Provider terms still apply.** You are responsible for following the terms of each service you connect, including [Anthropic's terms for Claude Code](https://code.claude.com/docs/en/legal-and-compliance) and [OpenAI's policies](https://openai.com/policies/).

## Before you let it loose

New desktop profiles start in **Full access**. Agents can edit files and run commands with your account permissions without asking or using a command sandbox. Existing profiles keep their settings. Choose **Supervised** or **Auto-accept edits** in **Settings → Threads**, or for one chat below the message box, to approve them yourself. Use projects you trust, keep secrets out of prompts, and read [how far Hive can protect you](docs/guide.md#trust-boundary).

## Join in

Bug reports, ideas, games and better bees are all welcome. Every change comes in through a pull request. Start with [contributing](CONTRIBUTING.md), and report security problems [privately](SECURITY.md).

**Read more:** [Guide](docs/guide.md) · [Windows](docs/windows.md) · [How Hive should behave](docs/product.md) · [Architecture](docs/architecture.md) · [Provider notes](docs/provider-notes.md) · [Testing](docs/verification.md) · [Releasing](docs/releasing.md)

## License

[Apache License 2.0](LICENSE). Bundled components keep [their own licenses](third-party/README.md). The license doesn't cover the Hive name or logo, or the provider marks.

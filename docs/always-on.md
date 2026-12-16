# Keep Hive running on a Linux server

[Using Hive](guide.md) · [API-only package](host.md#api-only-package) · [Hive on a phone](companion.md)

Run Hive on a server and open it from your PC. Agents, queues and schedules carry on after you close the browser, log out or switch the PC off.

Hive runs as a systemd service under your own account. It needs no root access and listens only on the server itself, so you reach it through SSH.

## Install

You need a Linux server with systemd, Git, Node 24.22 and pnpm 12.16.1, plus [Claude Code](https://code.claude.com/docs) or the [Codex CLI](https://developers.openai.com/codex/cli/). Sign in to the server directly as the user who should run Hive. The service can't be installed through `su` or `sudo`.

```sh
git clone https://github.com/HiveCodeApp/hive-code.git
cd hive-code
pnpm install --frozen-lockfile
pnpm build
pnpm host:install
```

The last command prints the address, the path of the access key file and how to read the logs. To look at the service file first, run `pnpm host:install --dry-run`. It changes nothing.

If Hive would stop when you log out, the installer says so. Allow your services to keep running, once:

```sh
loginctl enable-linger
```

Some servers ask for an administrator here. Hive never does that for you.

## Open it from your PC

Make a tunnel from your PC, with your own SSH destination in place of `user@your-server`. Keep the same port on both sides.

```sh
ssh -N -L 127.0.0.1:4317:127.0.0.1:4317 user@your-server
```

Open **http://127.0.0.1:4317** on the PC and unlock it with the contents of the access key file. The file is `~/.local/share/hive/access` on the server, or `access` inside `HIVE_HOME` if you set one. Read it over SSH and keep it out of chat, browser URLs, logs and Git. Anyone with this key controls your workspace.

Closing the tunnel only closes your view. Hive keeps working.

To use a phone as well, follow [Hive on a phone](companion.md).

## Projects

Hive puts projects it clones or creates in `~/projects`. An existing folder anywhere else in your account can be opened by its path.

Cloning uses Git over HTTPS and whatever sign-in Git already has on the server. Nobody is there to answer a password prompt, so set this up before you clone a private repository. With the GitHub CLI, run `gh auth login` and then `gh auth setup-git`.

A project you create starts as an empty Git repository. Threads get [their own worktrees](workspaces.md) once it has a first commit. Until then they share the folder.

## Settings

Set these when you install. Hive remembers them, so a later `pnpm host:install` keeps the same values.

```sh
HIVE_PORT=4400 HIVE_PROJECTS=/data/projects pnpm host:install
```

`HIVE_HOME`, `HIVE_PORT`, `HIVE_PROJECT`, `HIVE_PROJECTS` and `HIVE_LIMIT` work as in the [settings table](guide.md#run-from-source-in-a-browser). To go back to a default, set it to nothing, for example `HIVE_PORT= pnpm host:install`.

The service finds programs in the same folders as the shell you installed it from. If you install Claude Code, Codex or another tool in a new place, or change Node versions, run `pnpm host:install` again. It doesn't see an SSH agent from your login, so use keys or credentials that work without one.

## Check on it

```sh
pnpm host:status
journalctl --user -u hive -f
```

If Hive stops by itself, systemd starts it again after five seconds, then waits a little longer each time, up to a minute. If it can't start, for example because the port is taken or another Hive is using the same home, the log has one line with the reason. It keeps trying, so it recovers once that is fixed.

## Update

```sh
git pull
pnpm install --frozen-lockfile
pnpm build
pnpm host:install
```

The service runs from its own finished copy in `release/service`. Pulling or building doesn't touch the Hive that is running, and a failed build leaves it as it was. Only the last command switches to the new version and restarts it.

Before it stops, Hive saves unfinished turns in each project and continues them on the next start. Any pending approval must be requested again. If one project can’t save, Hive still saves the others. After fixing the storage problem, check the interrupted work for partial changes before retrying.

Some distributions give services only a few seconds to stop, so let important turns finish before a planned reboot. Other programs an agent left running, such as a dev server, end with the service.

Keep the checkout where it is. If you move it or delete `release/service`, run `pnpm host:install` again from the new place.

## Uninstall

```sh
pnpm host:uninstall
```

This stops Hive and removes its service file. Your projects, chats, settings and sign-ins stay where they are, and you can install again later. If you turned on lingering only for Hive, run `loginctl disable-linger`. To remove the data as well, follow the [removal guide](removal.md).

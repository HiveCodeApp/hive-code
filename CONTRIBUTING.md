# Contributing to Hive

Thanks for helping. Fixes, features, docs, games and bees are all welcome, whether you or your agents wrote them. You're responsible for what you send either way, so read it first.

1. **For anything big, open an issue first.** It saves you from building something that won't fit.
2. **Fork the repository** and make a branch. People with write access can branch here instead.
3. **Keep it to one change**, with a test for the behavior you changed.
4. **Open a pull request.** It needs a passing **checks** run. A maintainer reviews and merges it.

Nobody pushes to `main` directly. Contributions are accepted under the project's [Apache License 2.0](LICENSE). Report security problems [privately](SECURITY.md), never in an issue or pull request.

Your Git name and email become public with your commits. Use GitHub's [private email address](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address) if you'd rather not share yours.

## Run a first thread

Use Node 24.22 and pnpm 12.16.1. From the repository root on Linux, install the locked dependencies and build the browser client. The smoke test runs a temporary service with the scripted provider.

```sh
pnpm install --frozen-lockfile
timeout 600 nice -n 10 pnpm build
timeout 120 nice -n 10 pnpm smoke
timeout 120 nice -n 10 pnpm release:pilot
```

Start a disposable workspace in a subshell. Clearing `HIVE_PROJECT` selects scratch inside the new private home. The parent shell keeps its original settings.

```sh
(
  set -e
  unset HIVE_PROJECT
  HIVE_HOME=$(mktemp -d /tmp/hive-demo.XXXXXXXX)
  export HIVE_HOME
  HIVE_PORT=14317 HIVE_LIMIT=1 pnpm start
)
```

1. Open `http://127.0.0.1:14317` in a fresh private browser window. If the port is busy, choose a free port in the command and use the address printed at startup.
2. Open the indicated access file privately. Enter its contents only in **Access key** and select **Unlock workspace**. Keep the key out of URLs, terminal output and chat.
3. Choose **Try the local demo** → **Try an approval** → **Send**. Refresh at **Decision needed**. The same question should return. Choose **Approve once** and check for a single simulated confirmation.
4. Stop Hive with Ctrl+C, close the private window and remove only the newly created `/tmp/hive-demo.…` directory identified by the access file path.

Startup checks installed provider CLI versions. The [demo](packages/core/src/demo.ts) needs no account and uses no model quota. Leave accounts disconnected and use synthetic inputs.

## Choose checks for your change

Read the [repository instructions](AGENTS.md), [product behavior](docs/product.md) and [design](docs/architecture.md). Keep each change focused. Add a regression case for the behavior you changed.

| Change | What to run |
| --- | --- |
| TypeScript | `pnpm typecheck` and relevant test files, for example `pnpm exec tsx --test --test-concurrency=2 tests/swarm-pilot.test.ts` for Swarm recovery |
| Service or shared behavior | `pnpm smoke` and affected integration tests. Use `pnpm test` for broader regressions. |
| Browser UI | Rebuild with `pnpm build`, then run `pnpm ui:test` or the matching [browser scenario](docs/verification.md#commands). Inspect intermediate frames, keyboard operation, narrow screens and reduced motion. |
| Extensions | Follow the [extension review policy](SECURITY.md#extension-review-policy) and run the [compatibility kit](docs/extensions.md#compatibility-kit). |

Browser tests need Chromium and its runtime libraries. Install the test browser once with `pnpm exec playwright install chromium --only-shell`. On a shared host, run builds and tests one at a time, cap workers at three, use timeouts and lower the priority of long runs. Keep services on loopback and stop them afterward.

## Describe your result

Say what changed, what you ran and what you saw. Add a screenshot or a short clip for anything visible. Say which checks used the demo and which used a real account. [Live probes](docs/verification.md#commands) spend real usage, so nobody expects you to run them.

Before committing, run `pnpm release:source --index`. It looks for credentials, databases, recordings and image metadata in the staged files. Then look yourself: leave out secrets, real prompts, personal details and generated builds. For a new asset or dependency, say where it came from and what its license is. If a tool generated the artwork, name the tool. List new images in [artwork](docs/artwork.md).

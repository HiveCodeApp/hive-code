# Local extensions

Open **Settings → Extensions**, or choose **Manage extensions** from the [Agent Arcade](hive-rush.md) gallery. The library belongs to this computer’s Hive profile and applies across its projects. New files start disabled. Installing a file never starts a task or connects an account.

## Try both kinds

| Where | How to try it | What Hive shares |
| --- | --- | --- |
| Games → Pulse Pairs | Open the row, choose **Allow and enable**, then **Play**. Match two cards at a time. | A color for the current agent, work mode, number of active turns and a power-saving flag. |
| Workloads → Parallel planner | Enable it and change the CPU, RAM and disk requirements for one job or the total job limit. | Logical core count, CPU load, total and available memory, disk headroom, active turn count and whether the host can take work. |

Every bundled game is available by default. Turn a switch off to revoke the corresponding grant. Hive removes a disabled game from the gallery, ends its active session and closes its worker. Closing a planner stops its worker. Disabling the last planner also removes the hardware sample from the extension feed. Agent turns, pending approvals and project files are independent of the library.

The planner estimates how many **additional** jobs fit. Each resource limits the estimate separately. Hive reserves 10% of CPU, the larger of 1 GiB or 10% of RAM, and the larger of 2 GiB or 5% of disk. Active work counts toward the total job limit. A blocked host gets zero slots. This tool never changes machine limits, reserves a slot or starts a process. The [task hardware](task-hardware.md) and [admission](host.md) rules still decide whether to run work.

## Install, review and share

1. Choose **Install file** and select a UTF-8 JSON file of at most 16 KiB. Try [Constellations](../examples/extensions/constellations.json), a game with no activity access, or [Build capacity](../examples/extensions/local-builds.json), a two-core planner.
2. Check the name, ID, author, version, configuration and requested access. For a signed package, compare the publisher key fingerprint with a value obtained independently from the publisher. Anyone can choose a display name and generate a signing key. Unsigned local files have no proof of authorship.
3. Choose **Install**. Open the installed row to grant the listed access. A game with no requested permissions can be enabled directly. Thread notices appear in the Arcade header and do not interrupt play.
4. To send a package to another Hive user, open **Share JSON → Save package**. Hive exports the current manifest including its signature. Send the file through a channel you trust. The recipient gets their own review and permission choices. The download contains no installation state or previous versions.
5. If a package behaves unexpectedly, switch it off first. **Report issue → Save report** creates a small JSON report with the format, ID, version, API, package digest and publisher fingerprint when signed. Inspect it, add a description, and send it to the publisher or the person who supplied the file. Hive submits nothing automatically. Leave private prompts, recordings, device identifiers and credentials out of the report.

There is no public directory or remote installation service. Share signed packages with a known publisher fingerprint. Reject an unexpected key or digest. If a key is compromised, disable the package on each machine and verify a new fingerprint separately before reinstalling. Revocation here is local. There is no central block list.

## Update or remove

Use **Install file** again with a newer three-part version. Updates must preserve the package ID, author, kind and signing key, including unsigned status. Review any configuration changes. An enabled package keeps only access already granted. An expansion leaves it disabled until you approve the new request. A disabled package stays disabled.

**Roll back** restores the single previous manifest and consumes the rollback point. An older version cannot recover revoked access. **Uninstall** removes the custom package and its rollback copy. A built-in can be disabled and is updated with Hive. Another window changing the library invalidates open confirmations and pending reviews. An old download link cannot fetch a different version.

## Add a bundled game

A bundled game ships with Hive as trusted code. Add these, and nothing else needs a change:

1. An entry in [packages/extensions/src/games.ts](../packages/extensions/src/games.ts). The manifest schema, the extension library, gallery order, Settings search and the test counts all read this list.
2. A player at `apps/web/src/rush/games/<game>.tsx` whose default export creates the game's session. Agent Arcade finds it by file name.
3. A gallery tile at `apps/web/src/rush/tiles/<game>.webp`.
4. Optionally, a focused browser check at `tests/arcade/<name>.ts`. `pnpm exec tsx tests/rush-browser.ts --<name>` runs it.

`pnpm exec tsx --test tests/arcade-registry.test.ts` confirms each entry has its player and tile. Fonts added as `@fontsource` dependencies are credited in the build's notices automatically.

## Compatibility kit

Use the repository’s Node and pnpm versions. These commands exercise both bundled interpreters without launching a provider.

```sh
pnpm exec tsx scripts/extensions.ts schema
pnpm exec tsx scripts/extensions.ts check examples/extensions/constellations.json
pnpm exec tsx scripts/extensions.ts check examples/extensions/local-builds.json
```

The first command prints the JSON Schema for custom packages. The `check` command validates the file and any signature, then completes one deal or exercises an available and a blocked machine. It prints safe identifiers, the SHA-256 digest and signing fingerprint. Run it again on the final file before sharing. The schema describes structure. The CLI and Hive also enforce byte limits, canonical encoding, signature checks and compatibility.

### Signing

Use a private, unsynced key directory outside the checkout and the current working directory. Create a new key once. Keep it for future releases of the same package. The output file paths must be unused.

```text
pnpm exec tsx scripts/extensions.ts keygen <key-file> --passphrase-stdin
pnpm exec tsx scripts/extensions.ts sign <unsigned.json> <key-file> <signed.json> --passphrase-stdin
pnpm exec tsx scripts/extensions.ts check <signed.json>
```

Pipe the same strong passphrase from a password manager into each of the first two commands. The flag accepts a single 16–512 byte line from a pipe, with an optional LF or CRLF terminator. Keep secrets out of command arguments, environment variables, shell history and package files. Only the signed JSON and public fingerprint should be shared.

- On Windows, use an existing private folder under `%LOCALAPPDATA%`, such as `%LOCALAPPDATA%\Hive\signing`. Encryption is required. Check the folder permissions and any backup copies yourself. Hive cannot attest to the Windows ACL.
- On Linux and macOS, use a directory you own with mode `0700` and a key file with mode `0600` or `0400`. Omitting the flag on both commands uses a plaintext key. Prefer an encrypted key.

### API 1

The [manifest schema](../packages/extensions/src/manifest.ts) accepts data only. Unknown fields, incompatible API versions, control characters, reserved `hive.` IDs, external scripts and unrecognized templates are rejected. A custom ID has at least two lowercase dot-separated parts, each starting with a letter and continuing with letters, digits or hyphens. Each version component is a decimal integer of up to six digits without redundant leading zeros. The library holds up to 24 custom packages.

| Kind | Permissions | Template fields |
| --- | --- | --- |
| `game` | `[]` or `["activity"]` | `game.template = "pairs"`, 3–8 pairs, seed 1–2147483647, palette `mint`, `amber` or `violet` |
| `workload` | `["hardware"]` | `workload.template = "parallel"`, 1–64 cores, 64–524288 MiB RAM, 0–1048576 MiB disk and limit 1–32 |

The [verification code](../packages/extensions/src/verification.ts) computes the digest over the full normalized manifest in schema key order, including the proof. Whitespace in the input file has no effect. Ed25519 signs the versioned domain, the public key and the normalized manifest without its proof. Keep the original API 1 field order for this representation. Breaking changes require another API version. An older client rejects unsupported packages.

### Runtime boundary

- The owner service validates packages again on install, checks the reviewed digest and updates a versioned SQLite record in `extensions.sqlite`. Every mutation checks the library revision. Unreadable state withholds extension access while agents continue. The library is separate from project backups.
- Only code shipped with Hive runs. A [worker](../apps/web/src/extensions.worker.ts) executes the [bounded operations](../packages/extensions/src/runtime.ts) for custom configurations. Ordered replies, shape checks, a 16-request limit and a four-second deadline isolate malformed or stalled operations. Switch games or reopen the planner to create a fresh worker.
- The [activity event](../packages/extensions/src/api.ts) gives the game renderer a limited status and a pause signal for a lost connection. Without the activity grant it gets a neutral palette, zero active tasks and a low-power setting. No game receives an approval ID, question text, command callback, chat, path, account name or credential through this interface.
- Existing native games are trusted components inside the active renderer. A render exception can be contained, but a defect that blocks a shared renderer can affect its whole window. The [desktop pop-out](../apps/desktop/src/arcade.ts) uses a separate renderer and temporary session. Its bridge can ask Hive to open the current notice or close the window. Only Hive knows the target thread and can answer an approval.
- Rush League and Tokenwild run from bundled source. Play in the main window to keep local progress. The detached Arcade has separate temporary storage that disappears when its window closes.
- [Rooftop Rhythm](hive-rush.md#rooftop-rhythm) keeps imported clips in the player’s local browser profile. Disabling the game preserves those files. Remove them through **My videos**. Only the built-in inline game can ask the owner to prepare a video task from a link. The owner constructs an unsent draft. The game gets no account details, draft text or send permission. The pop-out and installed packages have no draft action.
- Version 1 supports these two template families. Adding executable code, new template implementations, permission types or a public catalog requires a separate review. See [verification](verification.md#extensions-and-arcade) for the acceptance checks.

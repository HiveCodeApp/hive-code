# Review mailbox

The review mailbox moves encrypted review packets between two computers through a private folder that you already sync. It is a backend transport only. Hive reads and writes local files, and your sync client handles delivery. The mailbox never encrypts, decrypts, interprets or logs a packet. The caller authenticates signed introductions, then encrypts and authenticates the job packets.

The code lives in `packages/worker/src/review-mailbox.ts`. The [snippet check](snippet.md) uses it for signed introductions and encrypted job messages.

## API

```ts
openReviewMailbox(folder: string, privatePaths: string[]): {
  put(transferId: string, lane: 'out' | 'back', index: number, packet: string): void;
  get(transferId: string, lane: 'out' | 'back', index: number): string | null;
  remove(transferId: string, lane: 'out' | 'back', index: number, packet: string): boolean;
};
```

Every call is synchronous. The module also exports `ReviewMailboxError`, `maxReviewPacketBytes` (524288) and `maxReviewPacketIndex` (63).

| Argument     | Rule                                                                              |
| ------------ | --------------------------------------------------------------------------------- |
| `transferId` | Exactly 32 lowercase hexadecimal characters.                                      |
| `lane`       | `out` for the requesting side, `back` for the reviewing side.                     |
| `index`      | An integer step from 0 to 63.                                                     |
| `packet`     | A non-empty string of well-formed Unicode, at most 512 KiB when encoded as UTF-8. |

- `put` publishes a packet for one step. Publishing the same packet again does nothing. Publishing a different packet for an occupied step fails with `conflict` and leaves the existing file untouched.
- `get` returns the packet for one step, or `null` when no file exists yet. It reads once and returns. The caller decides when to look again.
- `remove` deletes a step only when its current contents equal `packet`, and returns whether it deleted the file. It returns `false` when the file is missing or holds something else. It is meant for the side that published the packet to clean up after itself.

Failures throw a `ReviewMailboxError` whose `code` is one of three values. Messages are fixed text and never include packet contents or folder paths.

| Code          | Meaning                                                                                 |
| ------------- | --------------------------------------------------------------------------------------- |
| `unavailable` | The folder failed its checks, or the filesystem refused an operation.                   |
| `invalid`     | An argument broke a rule above, or the file at a step is not an acceptable packet file. |
| `conflict`    | `put` found a different packet already at that step.                                    |

## Files

Each step is one file directly inside the folder:

```
hive-review-v1-<transferId>-<lane>-<two-digit index>.packet
```

For example, `hive-review-v1-0123456789abcdef0123456789abcdef-out-07.packet`. Both sides compute the name from the transfer, direction and step, so the mailbox never lists, watches or polls the folder. It ignores every other file there.

While publishing, a staging file named `.hive-review-<random>.tmp` exists briefly in the same folder. Hive removes it after each attempt. A crash or power loss at that moment can leave one behind. Hive never scans for these, so delete stale ones by hand.

## Folder checks

`openReviewMailbox` accepts a folder only when all of these hold:

- It is an absolute local path to an existing directory, without control characters. Drive roots, the filesystem root and UNC paths are refused. On Windows the path must start with a drive letter.
- No component of the path is a symbolic link or a junction. Hive checks each component, then resolves the native spelling, so a Windows 8.3 short name for a temporary directory works.
- It does not equal, contain or sit inside any entry of `privatePaths`. Pass the Hive state directory and every open project. Each private path must be absolute and must exist, because a path that cannot be resolved cannot be compared. Private paths may themselves be reached through links. They are compared by their real location.

Ordinary temporary directories pass these checks on Linux and Windows. On a system whose temporary directory is itself reached through a symbolic link, pass the resolved path.

Before every `put`, `get` and `remove`, Hive confirms that the folder still resolves to the same directory. If the folder was moved or replaced by a link, the call fails with `unavailable`.

## File checks

- A step is read only when it is a regular file with a single hard link and at most 512 KiB. Symbolic links, directories, extra hard links and larger files fail with `invalid`.
- Hive opens the file without following links, confirms that the open file is the one it inspected, and reads at most one byte past the inspected size. A file that changes size during the read fails with `invalid`.
- `get` rejects an empty file and bytes that are not valid UTF-8. It returns the text exactly as stored, including any leading byte order mark.
- `put` writes the packet to a staging file with owner-only permissions, flushes it, then creates the final name as a hard link to it. Creating a link fails when the name exists, so a complete packet appears in one step and a file published first by another writer is never replaced, even when two writers race. The loser of a race then compares contents: an identical packet succeeds, a different one fails with `conflict`.
- `remove` compares contents, confirms that the same file is still in place, then deletes it.

## Limitations and filesystem assumptions

- **The folder is private and its writers are trusted.** Anyone with folder access can read, delete, withhold, replace or replay packet files. The mailbox offers no confidentiality, authenticity or freshness. Those must come from the encryption layer above it. Treat any returned packet as untrusted input until it authenticates.
- **Exclusive publication is local.** The no-overwrite guarantee covers processes on one computer writing to one local filesystem. Two computers that publish different packets for the same step each succeed locally, and the sync client then picks a winner or creates a conflict copy under another name. Give each direction a single writer: only the requesting side writes `out` and only the reviewing side writes `back`.
- **The filesystem must support hard links** and exclusive creation. NTFS, ext4, APFS and similar local filesystems do. FAT, exFAT and some network or virtual drives do not, and `put` fails there with `unavailable`. Network filesystems may not make link creation atomic.
- **Delivery belongs to the sync client.** A successful `put` means the file exists locally. It says nothing about upload or arrival. A sync client that writes a downloaded file in place can expose a partial file for a moment. The mailbox may return it or reject it, and authentication above must reject it. Files must be kept available locally. An online-only placeholder may fail or trigger a download.
- **Removal has a small window.** Between the comparison and the deletion, another process with folder access could swap the file. The second identity check narrows this window but cannot close it. A deletion also has to sync before the other computer sees it, and cloud version history may keep removed packets.
- **A local reader can briefly see a packet as not ready.** During publication the final name has two hard links for an instant. Readers refuse the packet with `invalid` during that window.
- **Durability is best effort.** Hive flushes file contents before publishing but does not flush the directory entry, which Windows does not allow. After a power loss a just-published packet may be missing. Publish it again.
- **Folder checks are point-in-time.** Hive re-checks the folder before each operation, but a user who can rename parent directories between the check and the file operation can still redirect it. Do not use a folder whose parents are writable by untrusted users.
- **Filenames are visible.** The transfer identifier, direction and step appear in each name and in the sync provider's history. Use random transfer identifiers that reveal nothing.
- **Calls block.** All work is synchronous and a call can block for as long as the filesystem takes, including up to 512 KiB of reading or writing.
- The mailbox keeps no state between calls, sets no expiry and removes nothing on its own.

# Check a snippet on another machine

Use this to try a small read-only job across two installations of Hive. Each side confirms one exchange. You can use the built-in sample without a model account. The other machine checks text for TODO or FIXME markers, console.log, eval and lines longer than 120 characters. Findings are simple text matches, including in comments and strings. Nothing runs the snippet or opens files in either project.

## Try it

1. Open **Settings → Machines → Machine pairing** on both computers. [Pair in both directions](device-sync.md), checking both fingerprints. Both computers need a trusted entry for the other, a report destination and a working local path to the same private synced folder. Wait for a fresh activity report.
2. On the sender, find **Encrypted snippet check** below **Automatic reports**. Select the receiving computer if there are several. Keep the sample for a first check. You can also paste up to 8,192 UTF-8 bytes of plain text. Only share text the receiving machine may read. Leave out credentials and personal data.
3. Select **Create check code**. On the other computer select **Receive snippet**, choose the sender, enter the code and press **Accept one check**. Keep both applications open. The entire exchange has three minutes from the sender's start.
4. The sample should report an unfinished work marker on line 1 and debug output on line 2. The sender independently checks the result and shows up to 64 matches. The receiver shows confirmation after it gets the final receipt. **Done** dismisses the result.

**Cancel check** ends the local grant. Once the machines have exchanged keys, Hive also attempts to notify the other side. A lost connection can leave the peer waiting until timeout. Closing Settings leaves an active check running. Switching projects, restarting, updating, changing the sync folder, disconnecting or revoking ends the check locally. Start a new check to try again. There is no automatic retry or switch to paid services.

## Troubleshooting

- If the section is missing, approve the other computer and save a sync folder. An invitation in just one direction only sets up reporting.
- Check that clocks agree and that report files and packets are kept available locally. The folder needs hard-link support such as NTFS. A cloud client that uses placeholders, exposes partial files or delivers out of order may need more time or a fresh check.
- Hive admits one check per service. Busy machines and stale reports can block it. Wait for spare CPU, memory, disk and an agent slot, then retry. Reservations and heartbeats each have a 90-second deadline.
- If a machine goes offline, normal local work can continue. A check cannot recover its keys after restart.

## What crosses the folder

The two machines use their existing device signing keys to authenticate fresh public encryption keys. A short code identifies the exchange. Device trust and signatures authenticate it. The initial signed introductions reveal device identifiers, coordinator IDs, ephemeral public keys and timestamps. The separate hardware reports are still readable by anyone who can read the folder.

The [review channel](review-channel.md) seals each subsequent message for one direction and step of this transfer. The [mailbox](review-mailbox.md) publishes each file once. The [review protocol](review-pilot.md) handles the offer, claim, heartbeat, result and receipts. Only the explicitly provided snippet can be sent. The receiver has access to the plaintext while checking it. Anyone with folder access can observe timing and sizes, delay or delete packets, or interrupt the check.

The job, permissions, lease, snippet and keys live in memory. The snippet does not enter thread history or machine reports. Each machine attempts to remove only its own unchanged publications. A final receipt or cancellation may remain for 90 seconds to allow delivery. Crashes, file conflicts and sync version history can leave copies behind. This feature grants no shell access, provider use, project browsing or standing review permission.

## Verification

After `pnpm build`, run `pnpm exec tsx tests/pairing-browser.ts` with Playwright Chromium. It starts two independent loopback services in separate processes with disposable homes. A delayed local relay copies only report and packet files between two folders. The test checks reciprocal pairing, approval, result delivery, revocation, disconnect and phone-width layout. This does not exercise a real cloud sync provider, physical phone or two physical PCs.

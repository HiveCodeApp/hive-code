# Automatic machine reports

Hive can exchange signed hardware and activity reports through an existing private folder that you already sync between computers. This is optional and off by default. Hive reads and writes local files. Your sync client handles delivery. Pairing gives a coordinator permission to display activity. It does not grant shell access, transfer a project or schedule work.

## Set up one direction

1. Create a dedicated, access-restricted folder on both computers through your existing sync provider. For example, use a private OneDrive folder kept available locally on each Windows PC. Keep it separate from projects, the Hive state directory and their parents. Use the absolute local folder path on each device. Avoid drive roots, UNC paths, symbolic links and junctions.
2. On the computer that will display activity, open **Settings → Machines → Machine pairing** and choose **Create invitation**. Send the temporary code privately. Never place pairing codes in the reports folder.
3. On the reporting computer choose **Join with code**, enter a machine name, paste the invitation and choose **Create response**. Return the response privately. If this computer has already enabled automatic reports, it starts publishing for that destination as soon as it joins.
4. On the first computer paste the response and choose **Review response**. Compare the fingerprint with the reporting computer on a separate trusted channel. If they match, choose **Fingerprints match** and **Approve**.
5. On **both** computers enter the local path in **Shared folder** and choose **Save folder**. The absolute paths may differ. Keep Hive and your sync client running on both machines.
6. Allow time for two checks plus delivery. Hive attempts an exchange about every eight seconds and never starts overlapping exchanges. **Refresh pairing** reloads status. **Last sync** records the latest local publication or accepted import in this session. It cannot tell you whether a remote computer received a file.

To monitor both ways, repeat the invitation steps with the computers reversed. Once both machines trust each other you can enable [one paired project task](task-hardware.md#send-one-task), an [encrypted snippet check](snippet.md) for a single job or a [video trial](render-trial.md) for an encrypted H.264 comparison.

## Visibility and controls

**Anyone with folder access can read the reports.** Signatures protect authenticity, not confidentiality. Reports contain pseudonymous device and destination identifiers, timestamps, counters, operating system, CPU architecture and core count, graphics and encoder information, memory and disk figures, CPU load and active agent count. [Hardware recommendations](task-hardware.md) also use the GPU reservation status, battery power status and, where available, GPU utilization and free GPU memory. Running the optional [H.264 benchmark](render-planning.md) adds the latest encoder timings, test timestamp and sample sizes to these reports. Update both machines before sharing results. They omit account credentials, pairing codes, private keys, prompts, project paths and file contents. Use a private folder with trusted writers only. Each joined destination receives a separate signed report in the same folder. When you allow a paired task, reports also include the intended sender’s device ID, worker provider, expiry and a temporary public identifier for the transfer. Only the chosen device can authenticate the handoff. The folder also reveals packet sizes, direction and timing.

A host runtime check adds per-card results and the check time. A live worker offer can also include support for measured routing, stricter GPU limits, a flag for a separate Python environment and the [project PyTorch results](task-hardware.md#check-a-project-python-environment). Exact idle time, battery percentage, MAC addresses, interpreter paths, package metadata and local timing history stay off the shared folder. A signed report authenticates the source. Hardware and timing claims still need verification.

Use **Disable sync** to stop reading and writing on this machine. **Disconnect** on the sender stops publishing for one destination. **Revoke** on the receiving computer permanently rejects the sender’s current key. Revocation cannot remotely stop a sender. Disable or disconnect there as well. Existing reports and any cloud version history remain until you remove them.

## Troubleshooting

- Keep both clocks accurate. Hive hides live activity after 30 seconds. A slow or offline sync client can leave hardware visible without current activity. Repeated reports never refresh the activity timestamp.
- Hive reads only exact filenames assigned to trusted device IDs and this destination, with a 64 KiB limit. It rejects altered signatures, mismatched destinations, old counters and stale reports. It never scans the folder or removes other machines’ files.
- Each publication atomically replaces a single report signed by the same identity for the same destination. A malformed or unrelated file at the expected path blocks replacement. Check access and sync conflicts, or choose a new private folder on both sides. Do not point Hive at a folder whose contents or parent directories may be modified by untrusted users.
- The saved folder choice lives inside Hive’s private state. Opening a project containing that directory, or contained by it, blocks sync in that project. Choose an independent folder on both computers.

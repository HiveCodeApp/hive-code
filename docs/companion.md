# Hive on a phone

The companion lets you follow work on a computer you control. The computer runs Hive, signs into providers and holds the files. The phone can disconnect while work continues.

## Pair a phone

1. On the computer, go to **Settings → Machines → Connections → Phone access**. Check the computer and projects shown there. An [always-on service](always-on.md) pairs new phones with **every project on that computer**, even if you start from a particular project. You can’t limit a new pairing to one project on that service.
2. On the phone, open the address under **Open on your phone**. Use a [private HTTPS address](#private-https-address) or an [SSH tunnel](#ssh-tunnel).
3. On the computer, choose **Watch** to read or **Control** to direct work. Choose **Pair phone**. On the phone, enter a recognizable device name, paste the one-use code and tap **Request access**.
4. Compare all three fingerprint groups. Check the role and which projects the phone will reach, then approve on the computer. Reject the request if the fingerprint is missing or different. Codes and pending requests expire after five minutes. If pairing loses its response, reject the pending request and start again.

A computer running Hive for just one project pairs phones with that project. Older pairings keep their original limit. **Phone access** marks them with the project name. A project-only phone connects when Hive starts with that project. Switching browser tabs leaves the phone on the same project. To give the phone access to all projects, pair it again with the service and revoke the old pairing.

### Private HTTPS address

If both devices use Tailscale, you can open Hive in the phone’s browser without keeping an SSH tunnel open. Choose **Set private address**. Run the command shown on the computer running Hive. For a service on port 4317, use

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:4317
```

Use **Serve** and never **Funnel**. Funnel makes the address public. Enter the private HTTPS address that Serve prints, including its port, and choose **Save address**. Open the resulting address ending in `/phone` on your phone. Only the companion is available there. The owner page stays on the computer.

Choose **Change private address** to replace it or **Remove address** to go back to the tunnel instructions. Hive stops accepting the old address. This doesn’t stop Serve or revoke a phone. A different browser address needs a new pairing.

### SSH tunnel

Without a private address, forward the loopback port shown in Hive. Keep Hive and the tunnel running. Open `http://127.0.0.1:4318/phone` for a desktop and tunnel both using port 4318, or substitute the local port on your phone. Browser mode normally uses 4317. The native companion can remember six computer shortcuts.

For example, these forwards assume your phone already has a private SSH connection to each computer and you verified its host key. Both computers can use the default desktop port.

```sh
ssh -N -L 127.0.0.1:5318:127.0.0.1:4318 user@laptop
ssh -N -L 127.0.0.1:5319:127.0.0.1:4318 user@studio
```

Use local ports 5318 and 5319 on the phone. Keep each port reserved for the same trusted host. The private tunnel authenticates the host and encrypts traffic. A service that takes over its loopback origin could serve different client code. Hive never opens a network listener beyond loopback. Forwarded ports with a different number accept only the phone page, static assets and the three companion requests. The desktop owner page requires its original port and owner session. Keep the owner unlock key on the computer.

## What each role can do

| Capability | Watch | Control |
| --- | --- | --- |
| Read thread titles, recent messages, status and questions | Yes | Yes |
| Inspect available project or worktree diffs | Yes | Yes |
| Open a closed project on an always-on computer | No | Yes |
| Start a Solo thread or a two-agent Swarm | No | Yes |
| Queue a message, steer an active turn or stop work | No | Yes |
| Answer a specific live approval | No | Yes |
| Enter a [requested key](secrets.md) | No | No |
| Change accounts, grant device permissions, run the terminal, merge patches or change host settings | No | No |

Both roles can see potentially sensitive project content, including approval text and diffs. Control can authorize edits, use a subscription or incur charges on accounts marked **API billing**. Give it only to a device you trust to operate every project it can reach. The host keeps its normal isolation, permission and resource rules. Settings changes may require reviewing a draft before sending. Use **Revoke** on the computer to remove access. Forgetting a connection on the phone tries to unsubscribe from alerts and removes that browser key. If the computer was offline, revoke the phone there to stop any remaining alerts. Removing a native shortcut only removes its label and port. Revoke the key on the computer before transferring or losing control of a phone.

## Work from a phone

- Tap the computer name to switch connections. A whole-computer pairing shows the computer name and **All projects**. A single-project pairing shows the project name.
- **All projects** shows threads from every open project, with questions first. Tap it to see which projects have questions waiting or work in progress. Choose a project to narrow the list. Each thread shows its project in the list and in the conversation header.
- Watch phones see only open projects. With Control, choose a closed project and tap **Open project** to resume its agents, queue and schedules on the computer. You can do this from the thread list or **New thread**.
- In **New thread**, check the project and choose a connected account. Hive uses the current project filter or remembers the last project you chose for this pairing. Check the computer in the header. **Solo** is the default. **Swarm** makes that computer the coordinator. The two agents handle implementation and verification. Both agents and the lead can edit files using the selected account's default model. The local scheduler may run them one at a time. A desktop owner can add [one explicitly assigned agent on another computer](task-hardware.md#add-a-paired-agent).
- Open a member of the current team to inspect a question or steer that agent. **Steer** targets the current turn where supported. **Queue** waits for the next turn. Sending another message to a Swarm lead can start another team. Stopping the lead cancels its agents, clears pending work and removes its schedule. Inspect files for completed edits.
- Open a worker and use the microphone to dictate locally. Check **Review for**, edit the draft, then choose **Steer** to send it to the selected active worker. Hive blocks delivery if the target or attempt changes. Keyboard dictation remains available.
- In the project Hive started with, the owner can offer [transcription on the computer](voice.md#transcribe-one-message-on-the-computer) to a Control phone in **Phone access**. The offer covers one message. The phone shows the destination and asks before recording or transferring audio. A recording lasts up to 20 seconds. The returned text stays in the draft until you submit it. Watch phones cannot use this feature. The companion does not speak replies.
- **Changes** reads tracked project or isolated checkout changes and available new files under the normal diff limits. A paired assignment's files stay on its worker. Open the worker's own project to inspect them. Scratch threads do not expose this view.
- The inbox shows up to 160 threads across all open projects. The filter searches that list. A conversation includes up to 80 recent messages and 64,000 text characters. Attachment contents stay on the host. The phone refreshes about every two seconds while visible. Return to the computer for older history and advanced settings.

## Disconnect and return

The app pauses actions on a lost connection or while the host is updating. Reopening checks the current project, signing key, turn and pending question again. Thread commands have receipts tied to the pairing. The phone remembers the selected project, thread and pending request by ID. After a lost response, it looks up the receipt. It never resubmits an edit or approval automatically. Check the thread before dismissing an unconfirmed request. Reloading loses unsent drafts. An expired question cannot be answered again. Revocation blocks future signed requests, including a previously issued challenge. It cannot erase content already seen or undo work the host has started.

On a Control phone, open **Threads → Unsent drafts** to copy unsent text. During an update or a storage failure, use **Drafts** in the banner. Hive keeps this text in memory on this phone for the current connection. Choosing **Computers** with a draft gives you a chance to copy it or stay. Reloading, discarding, or losing access clears the text.

If a thread moves, check the new project before using the draft there. A storage failure stops work in the affected project. Other open projects can continue. [Check storage on the computer](windows.md#check-workspace-health) before trying again.

The browser stores a non-exportable P-256 signing key in IndexedDB for each pairing. Clearing site data or changing browser, device, address or port requires a new pairing. Hive stores public keys and decisions in its private state folder, separately from project backups. Invitations are single use. Challenges expire after 30 seconds and bind the device, pairing scope and exact request body. Up to 12 phones can pair with the whole computer. Single-project pairings have a separate limit of 12 per project. Desktop cookies confer no companion rights.

## Native companion

The optional Expo project is in `apps/mobile`. Its separate pnpm lockfile keeps the native runtime independent of Electron. Run the following from the repository root with Node 24 and pnpm 12.

```sh
pnpm --dir apps/mobile install --frozen-lockfile --ignore-scripts
pnpm --dir apps/mobile typecheck
pnpm --dir apps/mobile bundle
```

The export produces Android and iOS JavaScript bundles. To generate platform projects, use `pnpm --dir apps/mobile exec expo prebuild --no-install` in a clean checkout. Compile and sign Android with the Android SDK or iOS with Xcode on macOS. Keep signing material out of the repository. The native app uses a [WebView](https://docs.expo.dev/versions/latest/sdk/webview/) restricted to the selected loopback companion page. Use a trusted forward before opening the shortcut. It supplies neither an SSH client nor a public relay.

### Optional approval alerts

Alerts start disabled. A native build for delivery needs a public Expo project UUID in `HIVE_EXPO_PROJECT_ID` and separately provisioned notification credentials. For Android, set `HIVE_GOOGLE_SERVICES_FILE` to the private build-time file outside the checkout. Follow the [Expo notification setup](https://docs.expo.dev/push-notifications/push-notifications-setup/) for the selected platform and rebuild. Ordinary pairing works without these settings.

The owner must enable alerts for a paired phone in **Phone access**. In the native companion, tap the bell, enable alerts and approve device registration. The computer stores the push token in a separate private database. Expo and the platform push service receive routing metadata and one fixed message, “A decision is waiting on your computer.” Delivery excludes prompts, approvals, account labels, project names and machine names. The host coalesces alerts over 30 seconds and requests a 60-second delivery lifetime. Opening Hive always requires the trusted connection to read or answer the question. Delivery is best effort. Turning alerts off or revoking access stops future sends. Already dispatched notifications can still arrive.

See [verification](verification.md#phone-and-machine-recovery) for local coverage and the remaining physical-device checks.

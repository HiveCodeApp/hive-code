# Hive security policy

## Report a vulnerability privately

Use [GitHub's private report form](https://github.com/HiveCodeApp/hive-code/security/advisories/new). Only the maintainers can read it. Please don't open a public issue or pull request first.

Describe what happened and who could be affected. Include the Hive version, operating system, affected feature and any relevant provider or extension version. Give the shortest safe way to reproduce it using a [disposable demo](CONTRIBUTING.md#run-a-first-thread). You can report a concern without reproducing it. Flag anything that is being exploited now.

Do not test another person's project, device or account. Leave out credentials, access or pairing codes, real prompts and recordings. We'll agree with you on when to make the details public, and credit you if you like.

## Versions and support

Security fixes go into the next release. Only the latest release is supported, so please check that the problem is still there. Hive is run by a small group in their spare time. We take reports seriously but can't promise a response time.

## Protect your workspace

- **Owner access.** The browser key grants workspace control to one trusted owner. Keep Hive on loopback and use a trusted private tunnel for remote access. If the key leaks, stop the service, remove only the indicated access file and restart to generate a new key. Revoke affected [phone](docs/companion.md#disconnect-and-return) and machine pairings separately.
- **Local data.** Hive stores messages, attachments and queued work in plaintext. Keep the state directory and [backups](docs/backup.md) private. Opening a restored project can dispatch work. [Machine reports](docs/device-sync.md#visibility-and-controls) are readable by anyone with folder access.
- **Live work.** Review [project context](docs/guide.md#project-context), attachments and the selected account before sending. Provider tools may run with your operating system permissions. Git worktrees share host permissions. Choose **Ask** before starting a live turn to review approval requests. Stopping a turn leaves any edits already made. Inspect changes before retrying. Rotate exposed provider credentials with the provider.

## Extension review policy

Hive accepts [API 1](docs/extensions.md#api-1) JSON configurations for bundled game and workload templates. Grants apply across projects in the same Hive profile. New templates, executable code, permission types or a public catalog require separate review.

1. Run the [compatibility kit](docs/extensions.md#compatibility-kit) on the final file. Review the ID, author, version, digest, configuration and requested access. Verify a signed publisher's fingerprint independently. An unsigned file provides no proof of authorship.
2. Check that games receive only permitted activity data and planners only the allowed hardware summary. Keep prompts, files, credentials and approval controls outside the interface. Require fresh consent when access expands.
3. Exercise [revocation, worker failure and rollback](docs/verification.md#extensions-and-arcade). A game must pause for a decision and must never answer it. Revoking a grant must leave the pending question and running tasks intact.

If a package is suspect, disable it on every affected machine. Revocation is local. **Report issue → Save report** saves metadata locally. Inspect it before sharing it. Hive sends no report automatically.

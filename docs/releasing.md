# Releasing Hive

Public releases require a maintainer to tag a version. The private repository [builds previews](#preview-builds) on every push to `main`.

1. In a pull request, raise `version` in [package.json](../package.json). Use a patch number for fixes (`0.2.1`), a minor number for features (`0.3.0`).
2. After it merges, tag that commit and push the tag:

   ```sh
   git switch main && git pull
   git tag v0.2.1 && git push origin v0.2.1
   ```

3. The [release workflow](../.github/workflows/release.yml) runs every check again, builds the app and installer, opens the app on a real Windows machine and installs a patch over it. This takes a while.
4. GitHub then asks a maintainer to approve the **release** environment. Read the list of merged pull requests first. Approving publishes the files and the update notice.

Installed copies notice the release within four hours. Nobody is updated without clicking.

## Preview builds

Bigger changes can grow in a private repository first, `HiveCodeApp/hive-code-private`. It shares its history with this one.

- Agents working for an owner [automatically merge](../AGENTS.md) their completed tasks into private `main` after the relevant checks pass, unless the owner asks them to wait.
- Helpers get **Read** access, fork it and open pull requests. An owner reviews and merges them.
- Every push to its `main` runs the [preview workflow](../.github/workflows/preview.yml) on the owner's own machine. It runs the checks, builds the app and publishes `Hive-Setup.exe` and a signed patch to that repository's releases. It uses no paid Actions minutes.
- **Never give a helper Write access.** That machine runs whatever is in the workflow files, and someone who can push a branch can change those files. Keep workflows for fork pull requests turned off there.
- A copy installed from a preview build updates to whichever is newer, the latest preview or the latest public release. It reads previews through [GitHub CLI](https://cli.github.com), so run `gh auth login` once on that computer. Public builds never look at the private repository.
- Previews are signed with `PREVIEW_SIGNING_KEY`. Public builds don't accept that key.

To publish the work, push the private `main` to a branch here, open a pull request and merge it with a merge commit. Then pull this `main` back into the private one, so both keep the same history. Everything in those commits becomes public, including author names and emails, so check them first.

Build numbers are 1000 plus the number of commits. They only go up, and previews and releases can be compared.

## If a release is bad

Make a fix and release the next version. Hive never installs an older version over a newer one, so deleting a release or moving a tag doesn't bring anyone back.

## What protects an update

- Only maintainers can create `v*` tags, and the tag must match `package.json` and be on `main`.
- The job that builds the app has no secrets. The job that signs it installs no packages.
- `update.json` is signed with the `RELEASE_SIGNING_KEY` secret. Its public half is in [manifest.ts](../apps/desktop/src/manifest.ts). Anyone who can edit the release files still can't make Hive accept a different update.

If the signing key is lost, or might have leaked, create a new Ed25519 pair, replace the public key and the secret, and release. Copies with the old key can't verify that release, so people need to run the new setup file once. Say so in the release notes.

## Repository settings

The rules are in [.github/rulesets](../.github/rulesets) and can be imported under **Settings → Rules → Rulesets**. They require a pull request with a passing **checks** run for `main`, block force pushes and limit release tags to organization owners.

Pull requests from forks run with a read-only token and no secrets. Keep it that way: never use `pull_request_target`, and never attach a self-hosted runner to this repository.

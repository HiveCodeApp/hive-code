# Checking for overlapping work

Select an isolated thread and choose **Project changes → Compare workspaces** to compare its changed files with the shared checkout and up to eight other isolated workspaces. The check only reports relative paths from the selected workspace. It never stages, merges, applies patches, fetches missing objects or updates the Git index.

Each isolated workspace is compared with its own recorded starting commit. The shared checkout uses the selected workspace's starting commit. A different-base flag means a peer started from a different commit, so the lists may describe different ranges of history.

Hive combines three lists of tracked paths for each checkout. These cover changes from its base to HEAD, staged changes against HEAD and unstaged changes against the index. A staged edit still appears if someone undoes it in the working copy. Renames contribute the old and new paths. Git may also flag a file whose filesystem metadata changed. The comparison allows for case differences, Unicode normalization and collisions between files and directories.

## Reading the result

An overlap means the two workspaces touched a common path. Review both versions before integrating them. Changes to separate files can still conflict logically. The check is a snapshot of live work and another process may edit files during the scan.

Hive includes visible untracked files in directories Git already knows. It skips ignored files, generated output and dependency directories. It asks Git to collapse wholly untracked directories and treats those entries as incomplete. Paths matching the change preview's sensitive-file exclusions are withheld. The API returns no file contents, absolute paths or Git diagnostics.

A partial result means some names were withheld, an untracked directory was skipped, Git index flags limited visibility or a resource limit was reached. An unavailable comparison means a checkout, revision or Git operation could not be verified. An empty partial or unavailable result gives no assurance that the workspaces are independent.

The server runs Git commands sequentially with an eight-second overall budget. Each command has at most 1.8 seconds and 512 KiB of output. Each checkout contributes at most 2,048 distinct changed paths of at most 512 bytes each. Each comparison returns up to 64 overlapping paths. The overall partial flag includes skipped peers and unavailable comparisons.

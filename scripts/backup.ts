// Offline maintenance for one project's Hive database. Run with Hive stopped:
//   pnpm exec tsx scripts/backup.ts <command> [options]
// See docs/backup.md.
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultHome, openHome } from '../apps/server/src/runtime.ts';
import {
  BackupError,
  createBackup,
  manifestSuffix,
  restoreBackup,
  verifyBackup,
  type BackupSummary,
} from '../packages/core/src/backup.ts';

const usage = `Hive project backup. Stop Hive first.

  backup  --to <file> [--project <folder>] [--home <folder>]
      Snapshot the project's database to a new file plus <file>${manifestSuffix}.
  verify  --from <file>
      Check a backup without changing anything.
  restore --from <file> --to <file>
      Copy a verified backup to a database file that does not exist yet.
  path    [--project <folder>] [--home <folder>]
      Print where Hive keeps the project's database.

--project defaults to HIVE_PROJECT, then Hive's scratch project.
--home defaults to HIVE_HOME, then the standard Hive state folder.
Nothing is ever overwritten. Credentials and sign-ins are not included.`;

class UsageError extends Error {}

type Flags = { to?: string; from?: string; project?: string; home?: string; help?: boolean };

function describe(result: BackupSummary) {
  return [
    `  schema ${result.schema}, ${result.threads} threads, ${result.receipts} receipts, ${result.events} events`,
    `  ${result.bytes} bytes, sha256 ${result.sha256}`,
    `  taken ${result.created}`,
  ];
}

// Holding the host lock proves no Hive service is using this home.
function withProject<T>(
  flags: Flags,
  mustExist: boolean,
  action: (project: { cwd: string; db: string }) => T,
) {
  const directory = resolve(flags.home ?? defaultHome());
  if (mustExist && !existsSync(directory)) throw new BackupError(`Hive home not found: ${directory}`);
  const home = openHome(directory);
  try {
    const folder = flags.project ?? (process.env.HIVE_PROJECT || undefined);
    if (folder !== undefined) {
      try {
        realpathSync(folder);
      } catch {
        throw new BackupError(`Project folder not found: ${resolve(folder)}`);
      }
    }
    return action(home.project(folder));
  } finally {
    home.close();
  }
}

function need(value: string | undefined, flag: string) {
  if (!value) throw new UsageError(`Missing ${flag} <file>`);
  return value;
}

function only(flags: Flags, ...allowed: (keyof Flags)[]) {
  for (const key of Object.keys(flags) as (keyof Flags)[])
    if (!allowed.includes(key)) throw new UsageError(`--${key} does not apply to this command`);
}

export function run(
  argv: string[],
  out: (line: string) => void = console.log,
  err: (line: string) => void = console.error,
): number {
  try {
    let parsed;
    try {
      parsed = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
          to: { type: 'string' },
          from: { type: 'string' },
          project: { type: 'string' },
          home: { type: 'string' },
          help: { type: 'boolean', short: 'h' },
        },
      });
    } catch {
      throw new UsageError('Unknown or incomplete option');
    }
    const flags: Flags = parsed.values;
    const [command, ...extra] = parsed.positionals;
    if (flags.help || command === 'help') {
      out(usage);
      return 0;
    }
    if (!command || extra.length) throw new UsageError('Give exactly one command');

    if (command === 'backup') {
      only(flags, 'to', 'project', 'home');
      const to = need(flags.to, '--to');
      const { project, result } = withProject(flags, true, (project) => {
        if (!existsSync(project.db))
          throw new BackupError(`Hive has no database for this project yet: ${project.cwd}`);
        return { project, result: createBackup(project.db, to) };
      });
      out(`Backed up ${project.cwd}`);
      out(`  to ${result.file}`);
      out(`  and ${result.file}${manifestSuffix}`);
      describe(result).forEach(out);
      out('Keep both files together and private. They hold your prompts and replies.');
    } else if (command === 'verify') {
      only(flags, 'from');
      const result = verifyBackup(need(flags.from, '--from'));
      out(`Backup is intact: ${result.file}`);
      describe(result).forEach(out);
    } else if (command === 'restore') {
      only(flags, 'from', 'to');
      const from = need(flags.from, '--from');
      const result = restoreBackup(from, need(flags.to, '--to'));
      out(`Restored to ${result.file}`);
      describe(result).forEach(out);
      out('No work was started. Hive resumes queued and scheduled work when it next opens this database.');
    } else if (command === 'path') {
      only(flags, 'project', 'home');
      const project = withProject(flags, false, (project) => project);
      out(project.db);
      err(`${existsSync(project.db) ? 'Exists' : 'Does not exist yet'}. Project folder: ${project.cwd}`);
    } else throw new UsageError(`Unknown command: ${command}`);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      err(`${error.message}\n\n${usage}`);
      return 2;
    }
    // System errors can carry more than is useful. Report their code only.
    const system = (error as NodeJS.ErrnoException | undefined)?.code;
    if (error instanceof BackupError || (error instanceof Error && !system)) err(error.message);
    else err(`Backup tool failed (${system ?? 'unexpected error'})`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  process.exitCode = run(process.argv.slice(2));

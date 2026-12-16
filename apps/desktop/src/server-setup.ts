import { randomBytes } from 'node:crypto';
import { finished } from 'node:stream/promises';
import { z } from 'zod';
import type { Remote } from './remote.ts';
import type { ServerPackage } from './server-package.ts';

// Everything here runs on the owner's server over SSH. The server can be slow, noisy or
// broken into, so its answers are short, checked and never repeated in an error.

/** One shell word, whatever the value holds. */
export function shellWord(value: string) {
  if (value.includes('\0')) throw Error('A shell value can’t hold a zero byte.');
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

/** A line only our own script can have written. A login banner can't guess it. */
const newMark = () => `hive-${randomBytes(16).toString('hex')}:`;
const answerBytes = 64 * 1024;

function readAnswer<T>(stdout: string, mark: string, schema: z.ZodType<T, unknown>): T | undefined {
  const start = stdout.lastIndexOf('\n' + mark);
  if (start < 0) return;
  const from = start + 1 + mark.length;
  const end = stdout.indexOf('\n', from);
  if (end < 0 || end - from > answerBytes) return;
  try {
    return schema.safeParse(JSON.parse(stdout.slice(from, end))).data;
  } catch {
    // JSON errors can quote the text, which can hold the access key.
    return;
  }
}

/**
 * Starts every script. It leaves `$tools` with the folders the owner's own shell searches,
 * `$node` with a suitable Node and `$old` with the version of an unsuitable one. An SSH
 * command gets a bare PATH, while nvm, fnm, volta and others are set up in the shell's
 * startup files. Those can print, wait for input or never end, so they run on their own,
 * without a terminal and for a limited time. PATH itself stays as it was.
 */
const prepare = String.raw`
umask 077
unset NODE_OPTIONS NODE_USE_ENV_PROXY HIVE_HOME HIVE_PORT HIVE_PROJECT HIVE_PROJECTS HIVE_LIMIT HIVE_SERVICE
answer() { printf '\n%s%s\n' "$mark" "$1"; exit 0; }
[ "$(uname -s)" = Linux ] || answer '{"problem":"not-linux"}'
if [ -z "$XDG_RUNTIME_DIR" ] && [ -d "/run/user/$(id -u)" ]; then
  XDG_RUNTIME_DIR="/run/user/$(id -u)"
  export XDG_RUNTIME_DIR
fi
systemctl --user show --property=Version >/dev/null 2>&1 || answer '{"problem":"no-systemd"}'
tools=
found=$(mktemp) && {
  timeout -k 1 10 setsid "$SHELL" -lic 'sh -c '\''printf "\nhive-path:%s\n" "$PATH"'\''' >"$found" 2>/dev/null
  tools=$(sed -n 's/^hive-path://p' "$found" | tail -n 1)
  rm -f "$found"
}
tools=$tools:$PATH
for dir in .local/bin .claude/local .volta/bin .bun/bin .npm-global/bin .local/share/pnpm .asdf/shims .local/share/mise/shims .nodenv/shims n/bin; do
  [ -d "$HOME/$dir" ] && tools=$tools:$HOME/$dir
done
node=
old=
try() {
  [ -f "$1" ] && [ -x "$1" ] || return 1
  version=$(timeout -k 1 10 "$1" --version 2>/dev/null) || return 1
  case $version in v[0-9]*.[0-9]*.[0-9]*) ;; *) return 1 ;; esac
  version=$(printf %s "$version" | tr -cd 0-9.)
  major=$(printf %s "$version" | cut -d . -f 1)
  minor=$(printf %s "$version" | cut -d . -f 2)
  if [ "$major" -gt 24 ] || { [ "$major" -eq 24 ] && [ "$minor" -ge 15 ]; }; then
    node=$1
    return 0
  fi
  [ -n "$old" ] || old=$version
  return 1
}
IFS=:
set -f
for dir in $tools; do
  [ -n "$node" ] || try "$dir/node"
done
set +f
unset IFS
unit=$HOME/.config/systemd/user/hive.service
if [ -z "$node" ] && [ -f "$unit" ]; then
  try "$(sed -n 's/^ExecStart="\([^"%]*\)" .*/\1/p' "$unit" | head -n 1)"
fi
for dir in "$HOME"/.nvm/versions/node/v*/bin "$HOME"/.local/share/fnm/node-versions/v*/installation/bin "$HOME"/.fnm/node-versions/v*/installation/bin "$HOME"/.volta/tools/image/node/*/bin "$HOME"/.asdf/installs/nodejs/*/bin "$HOME"/.local/share/mise/installs/node/*/bin "$HOME"/.nodenv/versions/*/bin /opt/node*/bin; do
  [ -n "$node" ] || try "$dir/node"
done
`;

/**
 * Runs in the server's Node: what is installed, and how to reach it. Plain JavaScript,
 * because an older Hive there has none of this. It prints one line of JSON.
 */
const look = String.raw`
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawnSync } = require("node:child_process");
const [mark, git] = process.argv.slice(1);
const read = (file, limit) => {
  try { return fs.statSync(file).size <= limit ? fs.readFileSync(file, "utf8") : undefined; } catch {}
};
const unit = read(path.join(os.homedir(), ".config/systemd/user/hive.service"), 65536);
const managed = !!unit && unit.startsWith("# Written by Hive. ");
const set = {};
if (managed)
  for (const [, name, value] of unit.matchAll(/^Environment="(HIVE_[A-Z]+)=(.*)"$/gm))
    set[name] = value.replace(/\\(["\\])|%%/g, (_, escaped) => escaped ?? "%");
const home = set.HIVE_HOME || path.join(os.homedir(), ".local/share/hive");
const port = Number(set.HIVE_PORT || 4317);
// The desktop sends the access key to this port, so another account must not be behind it.
const listener = () => {
  const address = "0100007F:" + port.toString(16).toUpperCase().padStart(4, "0");
  for (const line of fs.readFileSync("/proc/net/tcp", "utf8").split("\n")) {
    const field = line.trim().split(/\s+/);
    if (field[1] === address && field[3] === "0A") return Number(field[7]) === process.getuid() ? "own" : "other";
  }
};
// Without a unit, only the key shows that the Hive on this port uses this home.
const opens = (access) => {
  const origin = "http://127.0.0.1:" + port;
  const headers = { origin, "content-type": "application/json" };
  return fetch(origin + "/api/unlock", { method: "POST", headers, body: JSON.stringify(access), signal: AbortSignal.timeout(3000) })
    .then((reply) => reply.ok, () => false);
};
const state = () => spawnSync("systemctl", ["--user", "show", "hive.service", "--property=ActiveState"], { encoding: "utf8", timeout: 10000 }).stdout;
(async () => {
  const active = managed && /^ActiveState=active$/m.test(state() ?? "");
  if (managed && !active) return { problem: /^ActiveState=activating$/m.test(state() ?? "") ? "failing" : "stopped" };
  let who = listener();
  // It may have been started a moment ago.
  for (let i = 0; active && !who && i < 20; i++) {
    await new Promise((done) => setTimeout(done, 250));
    who = listener();
  }
  const access = (read(path.join(home, "access"), 1024) ?? "").trim();
  if (who === "own" && access && (managed || (await opens(access)))) return { port, access, home, managed };
  if (managed) return { problem: who === "other" ? "port-taken" : "not-answering" };
  if (unit !== undefined) return { problem: "other-unit" };
  return { problem: git === "yes" ? "not-installed" : "no-git" };
})().catch(() => ({ problem: "unreadable" })).then((answer) => {
  process.stdout.write("\n" + mark + JSON.stringify(answer) + "\n");
});
`;

const inspectScript = (mark: string) => `mark=${shellWord(mark)}
{
${prepare}
[ -n "$node" ] || answer '{"problem":"no-node","version":"'"$old"'"}'
git=no
(PATH=$tools; command -v git) >/dev/null 2>&1 && git=yes
"$node" -e ${shellWord(look)} "$mark" "$git"
exit 0
} </dev/null
`;

export type ServerProblem =
  | 'not-linux'
  | 'no-systemd'
  | 'no-node'
  | 'no-git'
  | 'not-installed'
  | 'stopped'
  /** systemd keeps restarting it. */
  | 'failing'
  | 'not-answering'
  | 'port-taken'
  | 'other-unit'
  | 'unreadable';

export type ServerState =
  | {
      state: 'ready';
      port: number;
      /** Keep it in the main process. Never save, log or show it. */
      access: string;
      /** Hive's private folder on the server. */
      home: string;
      /** It runs as the service that `installServer` updates. */
      managed: boolean;
    }
  | {
      state: 'problem';
      problem: ServerProblem;
      /** What is wrong and what to do, for the owner. */
      reason: string;
      /** The unsuitable Node that was found. */
      version?: string;
      /** `installServer` can fix this. */
      installable: boolean;
    };

const node = 'Hive needs Node 24.15 or newer on the server';
const reasons: Record<ServerProblem, string> = {
  'not-linux': 'This computer doesn’t run Linux. Hive can only run as a service on Linux with systemd.',
  'no-systemd':
    'There is no systemd user session on the server. Use a Linux account that signs in over SSH directly, without su or sudo.',
  'no-node': node + ', and none was found. Install Node 24 there, then try again.',
  'no-git': 'Git isn’t installed on the server. Install it there, then try again.',
  'not-installed': 'Hive isn’t installed on this server yet.',
  stopped: 'Hive is installed on the server but stopped. Install it again here to start it.',
  failing:
    'Hive on the server keeps stopping. See why there with: journalctl --user -u hive -n 50. Installing it again here may fix it.',
  'not-answering': 'Hive on the server is running but isn’t answering. Try again in a moment.',
  'port-taken': 'Another account on the server uses Hive’s port. Stop that program, then try again.',
  'other-unit':
    'The server already has a service named hive that this app didn’t install. Move ~/.config/systemd/user/hive.service away there, then try again.',
  unreadable:
    'The server didn’t answer in a way Hive can read. It needs Linux with systemd and an account that can run commands over SSH.',
};
const problems = Object.keys(reasons) as [ServerProblem, ...ServerProblem[]];
const installable = new Set<ServerProblem>(['not-installed', 'stopped', 'failing', 'not-answering']);

const inspection = z.union([
  z.strictObject({
    port: z.number().int().min(1024).max(65535),
    access: z.string().min(24).max(1024),
    home: z.string().startsWith('/').max(4096),
    managed: z.boolean(),
  }),
  z.strictObject({
    problem: z.enum(problems),
    version: z
      .string()
      .regex(/^[\d.]{0,20}$/)
      .optional(),
  }),
]);

/** Looks at the server in one round trip. Changes nothing. Rejects only when `remote` does. */
export async function inspectServer(remote: Remote, signal?: AbortSignal): Promise<ServerState> {
  const mark = newMark();
  const { stdout } = await remote.run(inspectScript(mark), { timeoutMs: 60000, signal });
  const found = readAnswer(stdout, mark, inspection) ?? { problem: 'unreadable' as const };
  if ('port' in found) return { state: 'ready', ...found };
  const { problem, version } = found;
  return {
    state: 'problem',
    problem,
    reason: version
      ? `${node}, and it has ${version}. Install Node 24 there, then try again.`
      : reasons[problem],
    ...(version && { version }),
    installable: installable.has(problem),
  };
}

export type SetupPhase = 'looking' | 'uploading' | 'testing' | 'switching';
export type SetupProgress = {
  phase: SetupPhase;
  /** From 0 to 1 while uploading. */
  part?: number;
  /** Aborting still leaves the server as it was. */
  cancelable: boolean;
};
export type SetupResult =
  | {
      ok: true;
      port: number;
      home: string;
      /** Plain sentences about missing tools. */
      warnings: string[];
      /** Hive will stop when the owner's last session ends, until they run this command there. */
      linger?: { reason: string; command: string };
    }
  | { ok: false; reason: string; canceled?: true };

const sentence = z.string().transform((text) => text.replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 1000));
const refused = z.strictObject({ ok: z.literal(false), reason: sentence });
const done = z.union([refused, z.strictObject({ ok: z.literal(true) })]);
const installed = z.union([
  refused,
  z.strictObject({
    ok: z.literal(true),
    port: z.number().int().min(1024).max(65535),
    home: z.string().startsWith('/').max(4096),
    warnings: z.array(sentence).max(5),
    linger: z.literal('loginctl enable-linger').optional(),
  }),
]);

// `sh` doesn't read this one from stdin, which carries the archive. A dropped connection
// ends the archive early, so it is removed. Nothing ever starts a folder with this name.
const uploadScript = (stage: string, pack: ServerPackage, mark: string) => `umask 077
stage="$HOME"/.local/share/hive-app/${stage}
ok=false
if mkdir -p "$HOME"/.local/share/hive-app && chmod 700 "$HOME"/.local/share/hive-app && mkdir "$stage"; then
  trap 'rm -rf "$stage"; exit 1' HUP INT TERM
  if tar -xzmf - -C "$stage" &&
    printf '%s  %s\\n' ${shellWord(pack.manifest)} manifest.json ${shellWord(pack.manager)} service.mjs >"$stage.sums" &&
    (cd "$stage" && sha256sum -c "$stage.sums" >/dev/null); then ok=true; else rm -rf "$stage"; fi
  rm -f "$stage.sums"
fi 2>/dev/null
printf '\\n%s{"ok":%s}\\n' ${shellWord(mark)} "$ok"
`;

const managerScript = (stage: string, command: string, mark: string) => `mark=${shellWord(mark)}
{
${prepare}
[ -n "$node" ] || answer '{"problem":"no-node"}'
HIVE_TOOL_PATH=$tools "$node" "$HOME"/.local/share/hive-app/${stage}/service.mjs ${command} --report "$mark" 2>/dev/null
exit 0
} </dev/null
`;

/**
 * Installs or updates Hive on the server. It never uses sudo and never installs Node. The
 * running Hive keeps working until the last phase, saves its unfinished turns there and
 * continues them in the new version. Never rejects.
 */
export async function installServer(
  remote: Remote,
  pack: ServerPackage,
  onProgress: (progress: SetupProgress) => void = () => {},
  signal?: AbortSignal,
): Promise<SetupResult> {
  const stage = 'incoming-' + randomBytes(8).toString('hex');
  let uploaded = false;
  const fail = async (reason: string): Promise<SetupResult> => {
    if (uploaded)
      // Best effort. The next install removes what is left.
      await remote
        .run(`rm -rf "$HOME"/.local/share/hive-app/${stage} </dev/null\n`, { timeoutMs: 15000 })
        .catch(() => {});
    return signal?.aborted
      ? { ok: false, reason: 'Stopped. Nothing was changed on the server.', canceled: true }
      : { ok: false, reason };
  };
  const lost = 'The connection to the server was lost. Nothing was changed there. Try again.';

  onProgress({ phase: 'looking', cancelable: true });
  let found: ServerState;
  try {
    found = await inspectServer(remote, signal);
  } catch {
    return fail(lost);
  }
  if (signal?.aborted) return fail('');
  if (found.state === 'problem' && !found.installable) return fail(found.reason);
  if (found.state === 'ready' && !found.managed)
    return fail(
      'Hive is already running on the server, but not as a service. Stop it there, then install it here.',
    );

  onProgress({ phase: 'uploading', part: 0, cancelable: true });
  let mark = newMark();
  let damaged = false;
  const input = pack.open((part) => {
    if (!signal?.aborted) onProgress({ phase: 'uploading', part, cancelable: true });
  });
  input.once('error', () => (damaged = true));
  uploaded = true;
  try {
    const { stdout } = await remote.run(uploadScript(stage, pack, mark), {
      input,
      timeoutMs: 30 * 60 * 1000,
      signal,
    });
    if (signal?.aborted) return fail('');
    const answer = readAnswer(stdout, mark, z.strictObject({ ok: z.boolean() }));
    if (!answer?.ok)
      return fail(
        damaged
          ? 'This app’s copy of the server files is damaged. Reinstall the app, then try again.'
          : 'The files didn’t arrive complete on the server. Check its free disk space, then try again.',
      );
  } catch {
    return fail(
      damaged ? 'This app’s copy of the server files is damaged. Reinstall the app, then try again.' : lost,
    );
  } finally {
    input.destroy();
    await finished(input).catch(() => {});
  }

  onProgress({ phase: 'testing', cancelable: true });
  mark = newMark();
  try {
    const { stdout } = await remote.run(managerScript(stage, 'check', mark), { timeoutMs: 180000, signal });
    const answer = readAnswer(stdout, mark, done);
    if (!answer?.ok)
      return fail(answer?.reason ?? 'The new Hive could not be checked on the server. Try again.');
  } catch {
    return fail(lost);
  }
  if (signal?.aborted) return fail('');

  onProgress({ phase: 'switching', cancelable: false });
  // Too late to stop, so a late abort must not be reported as one.
  signal = undefined;
  mark = newMark();
  let answer: z.infer<typeof installed> | undefined;
  try {
    // Stopping waits for agents, and a failed start is undone before it answers.
    const { stdout } = await remote.run(managerScript(stage, 'install --checked', mark), {
      timeoutMs: 10 * 60 * 1000,
    });
    answer = readAnswer(stdout, mark, installed);
  } catch {
    // Same as no answer.
  }
  if (!answer)
    return {
      ok: false,
      reason:
        'The connection to the server was lost while Hive was being replaced. The server finishes that by itself. Connect again in a few minutes to see the result.',
    };
  if (!answer.ok) return fail(answer.reason);
  const { port, home, warnings, linger } = answer;
  return {
    ok: true,
    port,
    home,
    warnings,
    ...(linger && {
      linger: {
        reason:
          'Hive will stop when you are signed out of the server, and won’t start after a reboot. To keep it running, run this there once. Some servers ask for an administrator.',
        command: linger,
      },
    }),
  };
}

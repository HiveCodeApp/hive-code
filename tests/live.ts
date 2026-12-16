// Explicit, subscription-consuming test. Never print raw CLI messages or session identifiers.
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { runProvider, ProviderError } from '../packages/providers/src/index.ts';
const provider = process.argv[2];
if (provider !== 'codex' && provider !== 'claude') throw Error('Choose codex or claude');
const cwd = mkdtempSync(join(tmpdir(), 'hive-probe-'));
const file = join(cwd, 'hive-check.txt');
let sessionId: string | undefined;
let failed = false;
try {
  execFileSync('git', ['init', '-q'], { cwd });
  for (const stage of ['create', 'resume'] as const) {
    let output = '',
      approvals = 0,
      canSteer = false,
      allowed = 0;
    const prompt =
      stage === 'create'
        ? 'In the empty temporary workspace, use your built-in file editing tool to create hive-check.txt containing just GREEN. Do not use shell, network, git or inspect other files. Reply only HIVE_OK when done.'
        : 'Without tools, repeat the exact word you wrote to the file in your previous turn. One word only.';
    try {
      await runProvider({
        provider,
        cwd,
        prompt,
        sessionId,
        signal: AbortSignal.timeout(65000),
        emit: (e) => {
          if (e.type === 'session') sessionId = e.text;
          if (e.type === 'text') output += e.text;
        },
        approve: async (desc) => {
          approvals++;
          const ok =
            stage === 'create' &&
            desc.includes('hive-check.txt') &&
            !/bash|command|shell/i.test(desc) &&
            /edit|write|file|patch/i.test(desc);
          if (ok) allowed++;
          return ok;
        },
        onSteer: () => {
          canSteer = true;
        },
      });
      const passed =
        stage === 'create'
          ? existsSync(file) && readFileSync(file, 'utf8').trim() === 'GREEN' && !!sessionId
          : output.includes('GREEN');
      console.log({
        provider,
        stage,
        passed,
        approvals,
        allowed,
        session: !!sessionId,
        canSteer,
        text: !!output,
      });
      if (!passed) {
        failed = true;
        break;
      }
    } catch (e) {
      const msg = e instanceof ProviderError ? e.message : 'unknown';
      const safe =
        /^(Codex did not accept|Codex opened|Claude did not start|Claude started in permission|Invalid |Unknown provider|Cancelled)/.test(
          msg,
        );
      console.log({
        provider,
        stage,
        error: e instanceof ProviderError ? e.kind : 'unknown',
        hint: safe ? msg.slice(0, 45) : 'provider failed',
        approvals,
        session: !!sessionId,
        canSteer,
        text: !!output,
      });
      failed = true;
      break;
    }
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;

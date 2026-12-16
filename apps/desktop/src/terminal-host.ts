// This isolated Node process owns one ConPTY. It never handles renderer IPC.
import { spawn, type IPty } from 'node-pty';
import type { ConsoleCommand } from '../../../packages/contracts/src/console-command.ts';

let shell: IPty | undefined;
let outstanding = 0;
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 3000).unref();
  try {
    shell?.resume();
    shell?.kill();
  } catch {
    /* The shell may have exited already. */
  }
  if (!shell) process.exit(1);
}
process.once('disconnect', stop);
process.on(
  'message',
  (
    request:
      | { kind: 'start'; spec: ConsoleCommand; cols: number; rows: number }
      | { kind: 'resize'; cols: number; rows: number }
      | { kind: 'input'; value: string }
      | { kind: 'ack'; chars: number }
      | { kind: 'stop' },
  ) => {
    if (stopping) return;
    try {
      switch (request.kind) {
        case 'start': {
          if (shell) return;
          const { command, args, env, cwd } = request.spec;
          shell = spawn(command, args, { env, cwd, cols: request.cols, rows: request.rows, useConpty: true });
          shell.onData((value) => {
            if (stopping) return;
            outstanding += value.length;
            if (outstanding >= 256 * 1024) shell?.pause();
            process.send?.({ kind: 'data', value });
          });
          shell.onExit(({ exitCode }) => process.exit(exitCode === 0 ? 0 : 1));
          process.send?.({ kind: 'started' });
          break;
        }
        case 'resize':
          shell?.resize(request.cols, request.rows);
          break;
        case 'input':
          shell?.write(request.value);
          break;
        case 'ack': {
          const paused = outstanding >= 256 * 1024;
          outstanding = Math.max(0, outstanding - request.chars);
          if (paused && outstanding < 256 * 1024) shell?.resume();
          break;
        }
        case 'stop':
          stop();
          break;
      }
    } catch {
      stop();
    }
  },
);

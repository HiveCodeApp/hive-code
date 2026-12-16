// Asks the owner for keys on behalf of an agent, then runs one command or
// writes one env file with them. Agents reach it as a small MCP server on
// loopback. The owner answers through /api/secrets, which needs their session.
//
// A typed value lives in `answers` between the owner's request and the waiting
// call, and then in that call until its command ends. The engine, the thread and
// the provider only ever learn names and the decision.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { z } from 'zod';
import {
  looksLikeSecret,
  secretAction,
  secretName,
  type SecretRequest,
} from '../../../packages/contracts/src/secrets.ts';
import { Conflict, redact, type Engine } from '../../../packages/core/src/engine.ts';
import {
  commandSeconds,
  commandShell,
  envFileName,
  envFileTarget,
  runWithSecrets,
  saveEnvFile,
  SecretError,
  secretStore,
  type KeySession,
  type KeyTurn,
  type Protector,
  type SecretValues,
} from '../../../packages/core/src/secrets.ts';
import type { KeyTool } from '../../../packages/providers/src/key-tools.ts';

const keys = z
  .array(
    z.strictObject({
      name: secretName,
      label: z.string().trim().min(1).max(200),
      reason: z.string().trim().min(1).max(600),
    }),
  )
  .min(1)
  .max(8)
  .refine((list) => new Set(list.map((key) => key.name)).size === list.length);
const commandArgs = z.strictObject({
  command: z.string().min(1).max(8000),
  secrets: keys,
  timeoutSeconds: z.number().int().min(1).max(commandSeconds.most).optional(),
});
const fileArgs = z.strictObject({ file: z.string().min(1).max(400), secrets: keys });

const secretsSchema = {
  type: 'array',
  minItems: 1,
  maxItems: 8,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'label', 'reason'],
    properties: {
      name: {
        type: 'string',
        pattern: '^[A-Z][A-Z0-9_]{1,63}$',
        description:
          'Environment variable, such as STRIPE_API_KEY. Names like PATH or NODE_OPTIONS are refused.',
      },
      label: { type: 'string', description: 'What it is, for the user. Such as "Stripe test key".' },
      reason: { type: 'string', description: 'Why it is needed, in one short sentence for the user.' },
    },
  },
};
const instructions =
  'Use these tools whenever a task needs an API key, token or password. Never ask for one in chat, and never ask the user to paste one into a file you can read. ' +
  'Hive shows the user your exact request and they type the key in a private window. You never see the value. Waiting can take a long time.';
const tools: { name: KeyTool; description: string; inputSchema: object }[] = [
  {
    name: 'run_with_secrets',
    description:
      `Run one ${commandShell} command that needs a key or other secret. Hive asks the user for the values, runs the command in this thread's folder with them as environment variables, and returns the exit code and output with the values removed. ` +
      `Refer to a value by its variable, such as ${commandShell === 'PowerShell' ? '$env:STRIPE_API_KEY' : '"$STRIPE_API_KEY"'}, and never write one in the command. ` +
      'The user approves this exact command, so keep it short and readable. It has no input and cannot leave background processes running.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['command', 'secrets'],
      properties: {
        command: { type: 'string', maxLength: 8000 },
        secrets: secretsSchema,
        timeoutSeconds: {
          type: 'integer',
          minimum: 1,
          maximum: commandSeconds.most,
          description: `Time for the command itself. Default ${commandSeconds.default}. Waiting for the user doesn't count.`,
        },
      },
    },
  },
  {
    name: 'save_secrets_to_env_file',
    description:
      "Ask the user for keys and have Hive write them to an env file in this thread's folder, for a program that reads its own configuration. Git must ignore the file. Existing lines stay. Do not read the file afterwards.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['file', 'secrets'],
      properties: {
        file: { type: 'string', maxLength: 400, description: 'Relative path, such as .env.local.' },
        secrets: secretsSchema,
      },
    },
  },
];

const oneLine = (text: string, most: number) => {
  const line = redact(text)
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029\s]+/gu, ' ')
    .trim();
  return line.length > most ? line.slice(0, most - 1) + '…' : line;
};

// The owner reads this text to decide, so it is shown as it will run or not at all.
function checkCommand(command: string) {
  if (/[^\P{Cc}\n\t]|[\p{Cf}\u2028\u2029]/u.test(command))
    throw new SecretError('The command contains invisible characters. Write it in plain text.');
  if (looksLikeSecret(command))
    throw new SecretError(
      'The command contains what looks like a key. Use the environment variable instead.',
    );
}

type Reply = { text: string; isError?: true };
type Turn = KeyTurn & {
  stop: AbortController;
  calls: Map<string, AbortController>;
  running: Set<Promise<unknown>>;
};
const mostCalls = 4;
const bodyBytes = 128 * 1024;
const protocols = ['2025-11-25', '2025-06-18', '2025-03-26'];

/** One per open project. Holds no state outside this call. */
export function secretService(opts: {
  root?: string;
  project: string;
  engine: () => Pick<Engine, 'keyRequest' | 'answerKeys' | 'showSavedKeys'>;
  protector?: Protector;
  /** How often a waiting call sends a comment, so no idle timer ends it. */
  keepAliveMs?: number;
}) {
  const store = secretStore(opts.root, opts.project, opts.protector);
  const answers = new Map<string, SecretValues>();
  const turns = new Map<string, Turn>();
  let closed = false;

  async function ask(
    turn: Turn,
    action: SecretRequest['action'],
    wanted: z.infer<typeof keys>,
    signal: AbortSignal,
  ): Promise<SecretValues | Reply> {
    const saved = new Set(store.list().saved.map((key) => key.name));
    const request: SecretRequest = {
      id: randomUUID(),
      action,
      keys: wanted.map(({ name, label, reason }) => ({
        name,
        label: oneLine(label, 80),
        reason: oneLine(reason, 300),
        saved: saved.has(name),
      })),
    };
    const allowed = !signal.aborted && (await turn.ask(request, signal));
    const values = answers.get(request.id);
    answers.delete(request.id);
    if (signal.aborted) return { text: 'The request was withdrawn. Nothing ran.', isError: true };
    if (!allowed || !values)
      return {
        text: 'The user declined. Nothing ran. Do not ask again unless they tell you to.',
        isError: true,
      };
    return values;
  }
  const refused = (value: SecretValues | Reply): value is Reply => 'isError' in value;

  async function call(turn: Turn, name: unknown, args: unknown, signal: AbortSignal): Promise<Reply> {
    const invalid = (): Reply => ({
      text: 'Check the arguments. Each secret needs a name in capitals that is not reserved by the system, a label and a reason. Use up to 8 different names.',
      isError: true,
    });
    if (name === 'run_with_secrets') {
      const parsed = commandArgs.safeParse(args);
      if (!parsed.success) return invalid();
      const { command, secrets, timeoutSeconds: seconds = commandSeconds.default } = parsed.data;
      checkCommand(command);
      const values = await ask(turn, { kind: 'command', command }, secrets, signal);
      if (refused(values)) return values;
      const result = await runWithSecrets({ command, cwd: turn.cwd, values, signal, seconds });
      if (!result.started) return { text: 'The command could not be started.', isError: true };
      const end = result.timedOut
        ? `The command was stopped after ${seconds} seconds.`
        : result.stopped
          ? 'The command was stopped.'
          : result.code === null
            ? `The command ended with ${result.signal ?? 'an unknown result'}.`
            : `Exit code ${result.code}.`;
      return {
        text: [
          end,
          ...(result.unconfirmed ? ['A process it started may still be running.'] : []),
          ...(result.withheld
            ? ['The output is withheld, because a value is too short to remove from it safely.']
            : [
                'stdout:\n' + (result.stdout.trimEnd() || '(empty)'),
                'stderr:\n' + (result.stderr.trimEnd() || '(empty)'),
              ]),
        ].join('\n'),
      };
    }
    if (name === 'save_secrets_to_env_file') {
      const parsed = fileArgs.safeParse(args);
      if (!parsed.success) return invalid();
      const file = envFileName(parsed.data.file);
      // Refuse before bothering the owner. Checked again before writing.
      await envFileTarget(turn.cwd, file);
      const values = await ask(turn, { kind: 'file', file }, parsed.data.secrets, signal);
      if (refused(values)) return values;
      await saveEnvFile(turn.cwd, file, values);
      return { text: `Saved ${Object.keys(values).join(', ')} to ${file}.` };
    }
    return { text: 'Unknown tool.', isError: true };
  }

  // Runs one call to its end and tracks it, so closing a turn can wait for its command.
  function start(turn: Turn, name: unknown, args: unknown, cancelled: AbortSignal) {
    const work = call(turn, name, args, AbortSignal.any([turn.stop.signal, cancelled])).catch(
      (error): Reply => ({
        // Anything else could describe the environment it failed in.
        text: error instanceof SecretError ? error.message : 'Hive could not complete this request.',
        isError: true,
      }),
    );
    turn.running.add(work);
    void work.then(() => turn.running.delete(work));
    return work;
  }

  async function mcp(req: IncomingMessage, res: ServerResponse, host: string) {
    const end = (status: number) => {
      res.writeHead(status, { 'Cache-Control': 'no-store', Connection: 'close' });
      res.end();
    };
    // Only a CLI started by Hive has a reason to connect. Browsers always name
    // an origin on these requests, and a rebound hostname changes the host.
    if (req.headers.host !== host || req.headers.origin !== undefined) return end(403);
    const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    const turn = token && turns.get(createHash('sha256').update(token).digest('hex'));
    if (!turn) return end(401);
    if (req.url !== '/mcp') return end(404);
    if (req.method !== 'POST') return end(405);
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return end(415);
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > bodyBytes) return end(413);
      chunks.push(chunk);
    }
    const json = (body: object) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ jsonrpc: '2.0', ...body }));
    };
    const fail = (id: unknown, code: number, message: string) =>
      json({ id: id ?? null, error: { code, message } });
    let message: unknown;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return fail(null, -32700, 'Invalid JSON');
    }
    const parsed = z
      .object({
        jsonrpc: z.literal('2.0'),
        id: z.union([z.string().max(200), z.number()]).optional(),
        method: z.string().max(200),
        params: z.record(z.string(), z.unknown()).optional(),
      })
      .safeParse(message);
    if (!parsed.success) return fail(null, -32600, 'Invalid request');
    const { id, method, params = {} } = parsed.data;
    const callKey = (value: unknown) => typeof value + ':' + String(value);
    if (id === undefined) {
      if (method === 'notifications/cancelled') turn.calls.get(callKey(params.requestId))?.abort();
      res.writeHead(202);
      return res.end();
    }
    if (method === 'initialize') {
      const wanted = protocols.find((version) => version === params.protocolVersion);
      return json({
        id,
        result: {
          protocolVersion: wanted ?? protocols[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'hive', version: '1' },
          instructions,
        },
      });
    }
    if (method === 'ping') return json({ id, result: {} });
    if (method === 'tools/list') return json({ id, result: { tools } });
    if (method !== 'tools/call') return fail(id, -32601, 'Method not found');
    if (turn.calls.has(callKey(id)) || turn.calls.size >= mostCalls)
      return fail(id, -32600, 'Too many requests are already waiting');

    const cancel = new AbortController();
    turn.calls.set(callKey(id), cancel);
    // The CLI gave up or ended. Nobody is left to receive a result.
    res.once('close', () => cancel.abort());
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.write(': waiting\n\n');
    const alive = setInterval(() => res.write(': waiting\n\n'), opts.keepAliveMs ?? 15000);
    try {
      const { text, isError } = await start(turn, params.name, params.arguments, cancel.signal);
      const result = { content: [{ type: 'text', text }], ...(isError && { isError }) };
      res.end('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n\n');
    } finally {
      clearInterval(alive);
      turn.calls.delete(callKey(id));
    }
  }

  let endpoint: Promise<{ url: string; close: () => Promise<void> }> | undefined;
  function listen() {
    endpoint ??= new Promise((done, reject) => {
      let host = '';
      const http = createServer((req, res) => {
        res.on('error', () => undefined);
        void mcp(req, res, host).catch(() => res.destroy());
      });
      http.once('error', (error) => {
        // Let a later turn try again.
        endpoint = undefined;
        reject(error);
      });
      http.listen(0, '127.0.0.1', () => {
        const address = http.address();
        if (!address || typeof address === 'string') return reject(Error('Invalid address'));
        host = '127.0.0.1:' + address.port;
        done({
          url: `http://${host}/mcp`,
          close: () =>
            new Promise((ended) => {
              http.close(() => ended());
              http.closeAllConnections();
            }),
        });
      });
      // The project service decides how long the process lives.
      http.unref();
    });
    return endpoint;
  }

  /** Offers the tools to one turn. */
  async function open(input: KeyTurn): Promise<KeySession> {
    if (closed) throw Error('Service stopped');
    const stop = new AbortController();
    const turn: Turn = {
      ...input,
      stop: stop,
      calls: new Map(),
      running: new Set(),
    };
    const end = () => stop.abort();
    if (input.signal.aborted) end();
    else input.signal.addEventListener('abort', end, { once: true });
    let access: { url: string; token: string } | undefined;
    if (input.listen) {
      const { url } = await listen();
      access = { url, token: randomBytes(32).toString('base64url') };
    }
    const id = access ? createHash('sha256').update(access.token).digest('hex') : randomUUID();
    if (closed) throw Error('Service stopped');
    turns.set(id, turn);
    return {
      ...access,
      async simulate(kind) {
        const action: SecretRequest['action'] =
          kind === 'file' ? { kind, file: '.env.local' } : { kind, command: 'echo "A simulated command"' };
        const wanted = [
          {
            name: 'DEMO_API_KEY',
            label: 'Demo key',
            reason: 'Try the private window. Type anything. Nothing runs and no file changes.',
          },
        ];
        return !refused(await ask(turn, action, wanted, stop.signal));
      },
      async close() {
        turns.delete(id);
        input.signal.removeEventListener('abort', end);
        stop.abort();
        await Promise.all(turn.running);
      },
    };
  }

  const refresh = () => opts.engine().showSavedKeys(store.list().saved.map((key) => key.name));

  function act(body: unknown) {
    const parsed = secretAction.safeParse(body);
    // The parser's own message can quote the value.
    if (!parsed.success) return { status: 400, body: 'Check the key and try again.' };
    const action = parsed.data;
    if (action.kind === 'forget') {
      store.forget(action.name);
      refresh();
    } else if (action.kind === 'decline') {
      opts.engine().answerKeys(action.thread, action.request, false);
    } else {
      const wanted = opts
        .engine()
        .keyRequest(action.thread, action.request)
        .keys.map((key) => key.name);
      const typed = Object.fromEntries(
        Object.entries(action.values).filter((entry): entry is [string, string] => entry[1] !== undefined),
      );
      if ([...Object.keys(typed), ...action.save].some((name) => !wanted.includes(name)))
        throw new Conflict('This request changed. Reopen it and try again.');
      const missing = wanted.filter((name) => !Object.hasOwn(typed, name));
      const saved = missing.length ? store.values(missing) : {};
      if (missing.some((name) => !Object.hasOwn(saved, name))) {
        refresh();
        throw new Conflict('Enter every key.');
      }
      const keep = Object.entries(typed).filter(([name]) => action.save.includes(name));
      // Saved first. If that fails, the request is still open and can be used once.
      if (keep.length) store.save(Object.fromEntries(keep));
      answers.set(action.request, { ...saved, ...typed });
      try {
        opts.engine().answerKeys(action.thread, action.request, true);
      } catch (error) {
        answers.delete(action.request);
        throw error;
      }
      if (keep.length) refresh();
    }
    return { status: 200, body: store.list() };
  }

  return {
    open,
    /** Names of this project's saved keys. Never their values. */
    names: () => store.list().saved.map((key) => key.name),
    /** GET and POST /api/secrets, after the owner's session was checked. */
    request(method: string | undefined, body: unknown): { status: number; body: unknown } {
      try {
        if (method === 'GET') return { status: 200, body: store.list() };
        if (method === 'POST') return act(body);
        return { status: 405, body: 'Read or answer a key request.' };
      } catch (error) {
        if (error instanceof Conflict || error instanceof SecretError)
          return { status: 409, body: error.message };
        return { status: 500, body: 'Operation failed. Check service health.' };
      }
    },
    async close() {
      closed = true;
      const running = [...turns.values()].flatMap((turn) => {
        turn.stop.abort();
        return [...turn.running];
      });
      turns.clear();
      await Promise.all(running);
      answers.clear();
      await (await endpoint?.catch(() => undefined))?.close();
    },
  };
}

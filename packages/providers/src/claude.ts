import { claudeContext, claudeTurnUsage, claudeWindows } from './usage.ts';
import { randomUUID } from 'node:crypto';
import { accessSync, constants, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { claudeKeyConfig, claudeKeyTool } from './key-tools.ts';
import { profileEnv, startProcess } from './process.ts';
import {
  ProviderError,
  assertIdentifier,
  clip,
  dict,
  effortLevel,
  list,
  modeNow,
  redact,
  str,
  type Dict,
  type Permission,
  type ProviderEvent,
  type RunProviderInput,
} from './types.ts';
import type { Workspace } from './workspace.ts';

const INIT_TIMEOUT_MS = 60_000;
const INTERRUPT_GRACE_MS = 1500;
const EXIT_GRACE_MS = 5000;
/** How long to wait after a result for a steer message the CLI has not yet acknowledged. */
const STEER_IDLE_MS = 20_000;

// Claude Code can use either shell on Windows. Both must go through Hive's
// permission checks, including when the owner changes mode during a turn.
const SHELL_TOOLS = ['Bash', 'PowerShell'];
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];
const GATED_TOOLS = [...SHELL_TOOLS, ...EDIT_TOOLS, 'WebFetch', 'WebSearch'];
/** Read-only tools answered without a prompt when their target stays inside the workspace. */
const READ_ONLY_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS']);
const PATH_KEYS = ['file_path', 'path', 'notebook_path'];
const SAFE_MODES = new Set(['manual', 'default']);
const QUOTA_TEXT =
  /usage limit|rate limit|hit your limit|limit reached|quota|credit balance|out of (extra )?usage/i;
const AUTH_TEXT = /not logged in|please run \/login|authentication|invalid api key|oauth token/i;

function onPath(name: string): boolean {
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (!dir) continue;
    try {
      accessSync(join(dir, name), constants.X_OK);
      return true;
    } catch {
      // keep looking
    }
  }
  return false;
}

function describeTool(tool: string, toolInput: Dict): string {
  if (SHELL_TOOLS.includes(tool)) {
    const lines = [`Claude wants to run a ${tool} command:`, str(toolInput['command']) ?? '(no command)'];
    const why = str(toolInput['description']);
    if (why) lines.push(`stated purpose: ${clip(why, 300)}`);
    if (toolInput['run_in_background'] === true) lines.push('runs in the background');
    if (toolInput['dangerouslyDisableSandbox'] === true) lines.push('requests to run outside the sandbox');
    return lines.join('\n');
  }
  const target = PATH_KEYS.map((key) => str(toolInput[key])).find((value) => value !== undefined);
  if (target !== undefined) return `Claude wants to use ${tool} on ${target}`;
  return `Claude wants to use ${tool}: ${clip(JSON.stringify(toolInput), 1000)}`;
}

/**
 * `active`: the CLI confirmed its command sandbox. `missing`: this computer cannot run one, so
 * none was requested. `unconfirmed`: one was requested and the CLI did not report it on.
 */
export type ClaudeSandbox = 'active' | 'missing' | 'unconfirmed';

/**
 * Whether a mode approves this call without asking. Called only after the workspace boundary
 * and read-only checks, which hold in every mode. Full access allows every gated tool,
 * commands outside the sandbox included.
 */
export function approvedInMode(mode: Permission, tool: string, input: Dict, sandbox: ClaudeSandbox) {
  if (mode === 'full') return GATED_TOOLS.includes(tool);
  if (mode === 'auto') return automaticClaudeTool(tool, input, sandbox);
  if (mode === 'edits') return EDIT_TOOLS.includes(tool) && PATH_KEYS.some((key) => !!str(input[key]));
  return false;
}

// Called only after the workspace boundary and read-only checks above.
export function automaticClaudeTool(tool: string, input: Dict, sandbox: ClaudeSandbox) {
  if (SHELL_TOOLS.includes(tool)) {
    if (typeof input.command !== 'string' || input.run_in_background) return false;
    // Auto means commands run without asking. Where a sandbox exists the command must stay inside
    // it. Where the computer has none, the owner's choice of Auto still stands and the command
    // runs with their access. A sandbox that was requested and never confirmed keeps asking.
    return sandbox === 'active' ? !input.dangerouslyDisableSandbox : sandbox === 'missing';
  }
  return EDIT_TOOLS.includes(tool) && PATH_KEYS.some((key) => !!str(input[key]));
}

export async function runClaude(
  input: RunProviderInput,
  workspace: Workspace,
  start = startProcess,
  // The OS sandbox fails open when its dependencies are missing, so only request it when they exist.
  sandboxAvailable = process.platform === 'darwin' || (onPath('bwrap') && onPath('socat')),
): Promise<void> {
  if (input.model !== undefined) assertIdentifier('model', input.model, 'claude');
  if (input.sessionId !== undefined) assertIdentifier('sessionId', input.sessionId, 'claude');
  if (input.effort !== undefined && !effortLevel(input.effort))
    throw new ProviderError('input', 'Invalid reasoning level', 'claude');

  // Full access runs commands with the owner's own access, so it asks for no sandbox.
  if (modeNow(input) === 'full') sandboxAvailable = false;
  const settings = {
    permissions: { ask: GATED_TOOLS },
    disableAllHooks: true,
    ...(sandboxAvailable
      ? { sandbox: { enabled: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false } }
      : {}),
  };
  const keys = input.readOnly ? undefined : input.keys;
  // mkdtemp creates a folder only this user can open.
  const keyFolder = keys && mkdtempSync(join(tmpdir(), 'hive-keys-'));
  const keyFile = keyFolder && join(keyFolder, 'mcp.json');
  const forgetKeys = () => {
    if (keyFolder) rmSync(keyFolder, { recursive: true, force: true, maxRetries: 2 });
  };
  if (keys && keyFile) {
    try {
      writeFileSync(keyFile, JSON.stringify(claudeKeyConfig(keys)), { mode: 0o600, flag: 'wx' });
    } catch (error) {
      forgetKeys();
      throw error;
    }
  }
  const args = [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--replay-user-messages',
    '--permission-mode',
    'manual',
    '--permission-prompts',
    'host',
    '--permission-prompt-tool',
    'stdio',
    // No user, project or local settings: their allow rules and hooks could approve or run commands unseen.
    '--setting-sources',
    '',
    '--strict-mcp-config',
    ...(keyFile ? ['--mcp-config', keyFile] : []),
    '--disallowedTools',
    'Agent,Task',
    ...(input.readOnly ? ['--tools', 'Read,Glob,Grep'] : []),
    '--settings',
    JSON.stringify(settings),
    ...(input.model !== undefined ? ['--model', input.model] : []),
    // The CLI falls back to the model's default for a level the model lacks. The settings
    // request below reports what it applied, so the label never repeats a level that was refused.
    ...(input.effort !== undefined ? ['--effort', input.effort] : []),
    ...(input.sessionId !== undefined ? ['--resume', input.sessionId] : []),
  ];

  const approvedToolUses = new Set<string>();
  const gatedToolUses = new Map<string, string>();
  const streamedMessages = new Set<string>();
  const pendingSteers = new Set<string>();
  const closedRequests = new Set<string>();
  const decisions = new Map<string, AbortController>();
  const nestedTools = new Map<string, string>();
  const agentCalls = new Map<string, { background: boolean }>();
  const tasks = new Map<string, string>();
  const lastReply = new Map<string, string>();
  let sandbox: ClaudeSandbox = sandboxAvailable ? 'unconfirmed' : 'missing';
  let gateCheck = true;
  let sessionEmitted = false;
  let emittedText = false;
  let quotaHint = false;
  let assistantError: string | undefined;
  let quotaDetail: string | undefined;
  const quotaError = () => assistantError === 'rate_limit' || assistantError === 'billing_error';
  let idleTimer: NodeJS.Timeout | undefined;
  let resultSeen = false;
  let initResolve: (value: Dict) => void = () => undefined;
  let initReject: (error: Error) => void = () => undefined;
  let settled = false;
  let settle: (error?: Error) => void = () => undefined;

  const finished = new Promise<void>((resolve, reject) => {
    settle = (error) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (error) reject(error);
      else resolve();
    };
  });
  finished.catch(() => undefined);
  const initialized = new Promise<Dict>((resolve, reject) => {
    initResolve = resolve;
    initReject = reject;
  });
  initialized.catch(() => undefined);

  const turnUsage = claudeTurnUsage();
  const publish = (event?: ProviderEvent): void => {
    if (settled || !event) return;
    try {
      input.emit(event);
    } catch {
      // a consumer fault must not corrupt protocol handling
    }
  };

  const emit = (type: 'text' | 'status' | 'session', text: string): void => {
    if (!text) return;
    if (type === 'status') return publish({ type, text });
    publish({
      type,
      text,
      ...(type === 'text' && sessionModel ? { model: sessionModel } : {}),
      ...(sessionEffort ? { effort: sessionEffort } : {}),
    });
  };

  let proc: ReturnType<typeof start>;
  try {
    proc = start('claude', args, {
      cwd: workspace.root,
      // API-key billing is a distinct opt-in path, and nested-session markers must not leak in.
      env: profileEnv('claude', input.profileEnv, input.projectPython),
      onLine: (line) => onLine(line),
    });
  } catch (error) {
    forgetKeys();
    throw error;
  }

  const sendUser = (text: string, parts?: RunProviderInput['parts']): string | undefined => {
    const uuid = randomUUID();
    const ok = proc.send({
      type: 'user',
      uuid,
      session_id: '',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: parts?.map((part) =>
          part.type === 'image'
            ? { type: 'image', source: { type: 'base64', media_type: part.mime, data: part.data } }
            : part,
        ) ?? [{ type: 'text', text }],
      },
    });
    return ok ? uuid : undefined;
  };

  const answer = (requestId: string, response: Dict): void => {
    if (settled || closedRequests.has(requestId)) return;
    closedRequests.add(requestId);
    proc.send({
      type: 'control_response',
      response: { subtype: 'success', request_id: requestId, response },
    });
  };

  const decide = async (request: Dict, cancelled: AbortSignal): Promise<Dict> => {
    const tool = str(request['tool_name']) ?? 'unknown tool';
    const toolInput = dict(request['input']) ?? {};
    const toolUseId = str(request['tool_use_id']);
    if (toolUseId === undefined) gateCheck = false;
    if (input.signal.aborted) return { behavior: 'deny', message: 'Cancelled', interrupt: true };

    const blocked = str(request['blocked_path']);
    const targets = [
      ...PATH_KEYS.map((key) => str(toolInput[key])).filter((value): value is string => value !== undefined),
      ...(blocked !== undefined ? [blocked] : []),
    ];
    const outside = targets.filter((path) => !workspace.contains(path));
    if (outside.length > 0) {
      emit('status', `Denied ${tool} outside the workspace: ${clip(outside.join(', '), 400)}`);
      return { behavior: 'deny', message: 'Paths outside the approved workspace are not available.' };
    }
    if (
      SHELL_TOOLS.includes(tool) &&
      toolInput['dangerouslyDisableSandbox'] === true &&
      sandboxAvailable &&
      modeNow(input) !== 'full'
    ) {
      emit('status', 'Denied a command that asked to leave the sandbox');
      return { behavior: 'deny', message: 'Running outside the sandbox is not available.' };
    }

    let allowed = READ_ONLY_TOOLS.has(tool);
    if (!allowed && input.readOnly) return { behavior: 'deny', message: 'Read-only Hive review' };
    const eligibleForAuto = () =>
      !settled &&
      !cancelled.aborted &&
      !input.signal.aborted &&
      !input.readOnly &&
      approvedInMode(modeNow(input), tool, toolInput, sandbox) &&
      targets.every((path) => workspace.contains(path));
    if (!allowed && modeNow(input) !== 'ask') allowed = eligibleForAuto();
    if (
      !allowed &&
      (request.agent_id || request.parent_tool_use_id || (toolUseId && nestedTools.has(toolUseId)))
    ) {
      const id = (toolUseId && nestedTools.get(toolUseId)) || str(request.parent_tool_use_id);
      publish({ type: 'status', text: '[sub-agent] Approval declined.', agent: id ? { id } : undefined });
      return {
        behavior: 'deny',
        message: 'Subagents cannot request manual approval. Report this to the lead.',
      };
    }
    // Hive asks the owner for the key itself. That answer covers this one call.
    if (!allowed && keys && claudeKeyTool(tool)) allowed = true;
    if (!allowed) {
      try {
        const commandEligible =
          SHELL_TOOLS.includes(tool) &&
          typeof toolInput.command === 'string' &&
          toolInput.command.trim() &&
          !toolInput.dangerouslyDisableSandbox &&
          !blocked
            ? () =>
                !settled &&
                !cancelled.aborted &&
                !input.signal.aborted &&
                targets.every((path) => workspace.contains(path))
            : undefined;
        allowed =
          (await input.approve(
            describeTool(tool, toolInput),
            cancelled,
            eligibleForAuto,
            commandEligible,
          )) === true;
      } catch {
        allowed = false;
      }
    }
    if (!allowed) return { behavior: 'deny', message: 'Declined by the operator.' };
    if (toolUseId !== undefined) approvedToolUses.add(toolUseId);
    // Hive handles turn-scoped grants locally. Never install a standing CLI rule.
    return { behavior: 'allow', updatedInput: toolInput };
  };

  const onControlRequest = (message: Dict): void => {
    const requestId = str(message['request_id']);
    const request = dict(message['request']);
    if (!requestId || !request || decisions.has(requestId) || closedRequests.has(requestId)) return;
    if (str(request['subtype']) === 'can_use_tool') {
      const decision = new AbortController();
      decisions.set(requestId, decision);
      void decide(request, decision.signal)
        .catch((): Dict => ({ behavior: 'deny', message: 'Permission handler failed.' }))
        .then((response) => {
          decisions.delete(requestId);
          answer(requestId, response);
        });
      return;
    }
    if (settled) return;
    proc.send({
      type: 'control_response',
      response: { subtype: 'error', request_id: requestId, error: 'Not supported by this client' },
    });
  };

  const failure = (text: string, fallbackKind: 'failed' | 'quota' = 'failed'): ProviderError => {
    const clean = redact(text);
    const kind =
      fallbackKind === 'quota' || quotaHint || QUOTA_TEXT.test(clean) || quotaError()
        ? 'quota'
        : AUTH_TEXT.test(clean) || assistantError === 'authentication_failed'
          ? 'auth'
          : 'failed';
    return new ProviderError(kind, `Claude: ${clip(clean, 800)}`, 'claude');
  };

  const noteSession = (message: Dict): void => {
    const id = str(message['session_id']);
    if (id && !sessionEmitted) {
      sessionEmitted = true;
      emit('session', id);
    }
  };

  let sessionModel = input.model;
  let latestUsage: unknown;
  let usageModel: string | undefined;
  // The level the CLI applied to this session. It answers once, usually before the first reply.
  let sessionEffort: string | undefined;
  const agentReply = (id: string, text: string, model?: string, report = false) => {
    if (!text.trim()) return;
    const reply = clip(redact(text), 64000);
    if (report && lastReply.get(id) === reply) return;
    lastReply.set(id, reply);
    publish({ type: 'status', text: reply, model, agent: { id, role: 'assistant' } });
  };
  const onAssistant = (message: Dict): void => {
    const body = dict(message['message']);
    const top = message['parent_tool_use_id'] === null || message['parent_tool_use_id'] === undefined;
    if (top) {
      assistantError = str(message['error']) ?? str(body?.['error']);
      quotaDetail = undefined;
      // A session alias can resolve to a versioned model in the lead reply.
      if (!assistantError) {
        usageModel = str(body?.model) || usageModel;
        latestUsage = body?.usage;
        publish(claudeContext(latestUsage, usageModel ?? sessionModel));
      }
    }
    const id = str(body?.['id']);
    const alreadyStreamed = id !== undefined && streamedMessages.has(id);
    const usage = dict(body?.usage);
    const usedTokens =
      usage?.input_tokens ||
      usage?.output_tokens ||
      usage?.cache_creation_input_tokens ||
      usage?.cache_read_input_tokens;
    for (const raw of list(body?.['content'])) {
      const block = dict(raw);
      if (!block) continue;
      if (block.type === 'text' && str(message.parent_tool_use_id)) {
        agentReply(str(message.parent_tool_use_id)!, str(block.text) ?? '', str(body?.model));
      } else if (block['type'] === 'text' && top && !alreadyStreamed) {
        const text = str(block['text']);
        // Claude can wrap a rejection in an assistant message. Keep the diagnostic for the
        // error without counting it as a reply. Real output and tool events still stop retries.
        if (text && quotaError()) {
          quotaDetail ??= text;
          if (!usedTokens) continue;
        }
        if (text) {
          publish({
            type: 'text',
            text: emittedText ? `\n\n${text}` : text,
            model: sessionModel,
            ...(sessionEffort ? { effort: sessionEffort } : {}),
            newBlock: emittedText,
          });
          emittedText = true;
        }
      } else if (block['type'] === 'tool_use') {
        const name = str(block['name']) ?? '?';
        const toolUseId = str(block['id']);
        const parent = str(message.parent_tool_use_id);
        if (!top && toolUseId) nestedTools.set(toolUseId, parent ?? '');
        const toolInput = dict(block['input']) ?? {};
        if (toolUseId && GATED_TOOLS.includes(name)) gatedToolUses.set(toolUseId, name);
        if (toolUseId && (name === 'Agent' || name === 'Task')) {
          agentCalls.set(toolUseId, { background: toolInput.run_in_background === true });
          const description = str(toolInput.prompt) || str(toolInput.description);
          publish({
            type: 'status',
            text: description ? clip(redact(description), 32000) : 'Started',
            agent: {
              id: toolUseId,
              role: description ? 'user' : undefined,
              name: str(toolInput.name) || str(toolInput.subagent_type),
              state: 'running',
            },
            model: str(toolInput.model),
          });
          continue;
        }
        const detail =
          str(toolInput['command']) ?? PATH_KEYS.map((key) => str(toolInput[key])).find(Boolean) ?? '';
        publish({
          type: 'status',
          text: `${top ? '' : '[sub-agent] '}Tool: ${name}${detail ? ` ${clip(detail, 300)}` : ''}`,
          model: str(body?.['model']) || (top ? sessionModel : undefined),
          agent: parent ? { id: parent } : undefined,
        });
      }
    }
  };

  /** A gated tool that produced a result without a recorded decision means the permission gate was bypassed. */
  const onToolResults = (message: Dict): void => {
    for (const raw of list(dict(message['message'])?.['content'])) {
      const block = dict(raw);
      const toolUseId = str(block?.['tool_use_id']);
      if (!block || block['type'] !== 'tool_result' || !toolUseId) continue;
      const tool = gatedToolUses.get(toolUseId);
      const agent = agentCalls.get(toolUseId);
      if (agent && (!agent.background || block.is_error === true)) {
        const result =
          str(block.content) ||
          list(block.content)
            .map(dict)
            .filter((part) => part?.type === 'text')
            .map((part) => str(part?.text))
            .join('\n');
        if (result) agentReply(toolUseId, result, undefined, true);
        const state = block.is_error === true ? 'failed' : 'finished';
        publish({ type: 'status', text: 'Agent ' + state, agent: { id: toolUseId, state } });
        agentCalls.delete(toolUseId);
      }
      nestedTools.delete(toolUseId);
      gatedToolUses.delete(toolUseId);
      if (gateCheck && tool !== undefined && block['is_error'] !== true && !approvedToolUses.has(toolUseId)) {
        settle(
          new ProviderError(
            'policy',
            `Claude ran ${tool} without an approval decision. The run was stopped.`,
            'claude',
          ),
        );
      }
    }
  };

  const onStreamEvent = (message: Dict): void => {
    if (message['parent_tool_use_id'] !== null && message['parent_tool_use_id'] !== undefined) return;
    const event = dict(message['event']);
    const type = str(event?.['type']);
    if (type === 'message_start') {
      const id = str(dict(event?.['message'])?.['id']);
      if (id) streamedMessages.add(id);
    } else if (type === 'content_block_start') {
      if (dict(event?.['content_block'])?.['type'] === 'text' && emittedText)
        publish({ type: 'text', text: '\n\n', newBlock: true });
    } else if (type === 'content_block_delta') {
      const delta = dict(event?.['delta']);
      const text = delta?.['type'] === 'text_delta' ? str(delta['text']) : undefined;
      if (text) {
        emit('text', text);
        emittedText = true;
      }
    }
  };

  const onResult = (message: Dict): void => {
    noteSession(message);
    const reading = turnUsage(message);
    const model = usageModel ?? sessionModel;
    if (reading && model) reading.model = model;
    publish(claudeContext(latestUsage, model, message.modelUsage));
    latestUsage = undefined;
    usageModel = undefined;
    publish(reading);
    resultSeen = true;
    const errors = list(message['errors']).map(String).join('; ');
    const text = str(message['result']) ?? '';
    if (message['is_error'] === true || (str(message['subtype']) ?? 'success') !== 'success') {
      settle(
        failure(errors || text || quotaDetail || `run ended with ${str(message['subtype']) ?? 'an error'}`),
      );
      return;
    }
    if (assistantError !== undefined) {
      settle(failure(text || quotaDetail || `request failed (${assistantError})`));
      return;
    }
    input.onFinalText?.(text);
    if (pendingSteers.size === 0) settle();
    else armIdle();
  };

  const armIdle = (): void => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => settle(), STEER_IDLE_MS);
  };

  function onLine(line: string): void {
    let message: Dict | undefined;
    try {
      message = dict(JSON.parse(line));
    } catch {
      return;
    }
    if (!message || settled) return;
    if (idleTimer) armIdle();
    switch (str(message['type'])) {
      case 'control_request':
        onControlRequest(message);
        return;
      case 'control_cancel_request': {
        const id = str(message['request_id']);
        if (id) {
          closedRequests.add(id);
          decisions.get(id)?.abort();
        }
        return;
      }
      case 'control_response': {
        const response = dict(message['response']);
        const request = str(response?.['request_id']);
        if (request === 'hive-settings') {
          if (str(response?.['subtype']) === 'success')
            sessionEffort = effortLevel(dict(dict(response?.['response'])?.['applied'])?.['effort']);
          return;
        }
        if (request !== 'hive-init') return;
        if (str(response?.['subtype']) === 'success') initResolve(dict(response?.['response']) ?? {});
        else initReject(failure(str(response?.['error']) ?? 'initialization failed'));
        return;
      }
      case 'system': {
        const subtype = str(message['subtype']);
        const task = str(message.task_id);
        const id = str(message.tool_use_id) || (task && tasks.get(task));
        if (id && agentCalls.has(id)) {
          if (task && subtype === 'task_started') tasks.set(task, id);
          if (subtype === 'task_notification') {
            const summary = str(message.summary);
            if (summary && !lastReply.has(id))
              publish({ type: 'status', text: clip(redact(summary), 2000), agent: { id } });
            const state =
              message.status === 'completed'
                ? 'finished'
                : message.status === 'failed'
                  ? 'failed'
                  : 'stopped';
            publish({ type: 'status', text: 'Agent ' + state, agent: { id, state } });
            agentCalls.delete(id);
          }
        }
        if (subtype === 'init') {
          sessionModel = str(message['model']) || input.model;
          noteSession(message);
          const mode = str(message['permissionMode']);
          if (mode !== undefined && !SAFE_MODES.has(mode)) {
            settle(new ProviderError('policy', `Claude started in permission mode "${mode}"`, 'claude'));
          }
        } else if (subtype === 'api_retry') emit('status', 'Claude is retrying the request');
        else if (
          message.parent_tool_use_id == null &&
          subtype === 'status' &&
          message.status === 'compacting'
        )
          publish({ type: 'status', compaction: 'started', text: 'Compacting context…' });
        else if (message.parent_tool_use_id == null && subtype === 'compact_boundary') {
          latestUsage = undefined;
          publish({ type: 'status', compaction: 'completed', text: 'Context compacted' });
        }
        return;
      }
      case 'rate_limit_event': {
        const windows = claudeWindows(message.rate_limit_info);
        if (windows.length) publish({ type: 'usage', windows });
        const status = str(dict(message['rate_limit_info'])?.['status']);
        quotaHint = status === 'rejected';
        // A rejected turn ends with the limit as its error. A status row as well would count as
        // work and keep the request from moving to the next subscription.
        if (status && status !== 'allowed' && !quotaHint)
          emit('status', `Claude usage limit status: ${status}`);
        return;
      }
      case 'stream_event':
        onStreamEvent(message);
        return;
      case 'assistant':
        onAssistant(message);
        return;
      case 'user': {
        const uuid = str(message['uuid']);
        if (uuid && pendingSteers.delete(uuid)) {
          resultSeen = false;
          if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = undefined;
          }
        }
        onToolResults(message);
        return;
      }
      case 'result':
        if (message.parent_tool_use_id != null) return;
        onResult(message);
        return;
      default:
    }
  }

  const cancelled = (): ProviderError => new ProviderError('cancelled', 'Cancelled', 'claude');
  const onAbort = (): void => {
    proc.send({
      type: 'control_request',
      request_id: `hive-interrupt-${randomUUID()}`,
      request: { subtype: 'interrupt' },
    });
    setTimeout(() => settle(cancelled()), INTERRUPT_GRACE_MS).unref();
  };
  input.signal.addEventListener('abort', onAbort, { once: true });

  void proc.exited.then((exit) => {
    if (exit.spawnError) {
      const missing = (exit.spawnError as NodeJS.ErrnoException).code === 'ENOENT';
      const error = new ProviderError(
        'failed',
        missing ? 'Claude Code CLI is not installed or not on PATH' : 'Claude Code CLI could not be started',
        'claude',
      );
      initReject(error);
      settle(error);
      return;
    }
    const tail = proc.stderrTail();
    const error = failure(
      `CLI exited before finishing (code ${exit.code ?? 'none'}, signal ${exit.signal ?? 'none'})${tail ? `: ${tail}` : ''}`,
    );
    initReject(error);
    settle(error);
  });

  const setup = async (): Promise<void> => {
    proc.send({
      type: 'control_request',
      request_id: 'hive-init',
      request: { subtype: 'initialize', hooks: null },
    });
    const timer = setTimeout(
      () => initReject(new ProviderError('protocol', 'Claude did not answer initialization', 'claude')),
      INIT_TIMEOUT_MS,
    );
    let info: Dict;
    try {
      info = await initialized;
    } finally {
      clearTimeout(timer);
    }
    const mode = str(info['current_permission_mode']);
    if (mode === undefined || !SAFE_MODES.has(mode)) {
      throw new ProviderError('policy', 'Claude did not start in a manual permission mode', 'claude');
    }
    if (sandboxAvailable && info['sandbox_enabled'] === true) sandbox = 'active';
    // Say nothing when the sandbox is on, or when this computer has none: the mode already tells
    // the person whether commands ask. Only a sandbox that should have started and did not is news.
    if (sandbox === 'unconfirmed')
      emit('status', 'Claude did not start its command sandbox. Each command needs your approval.');
    // Optional metadata: which reasoning level this session runs at. The turn neither waits for
    // the answer nor fails without one, and an older CLI simply declines.
    proc.send({
      type: 'control_request',
      request_id: 'hive-settings',
      request: { subtype: 'get_settings' },
    });
    input.confirmHardware?.();
    if (sendUser(input.prompt, input.parts) === undefined) {
      throw new ProviderError('protocol', 'Claude closed its input before the prompt was sent', 'claude');
    }
  };

  try {
    if (input.signal.aborted) throw cancelled();
    const ready = setup();
    ready.catch(() => undefined);
    input.onSteer(async (message, parts) => {
      await ready;
      if (settled) throw new ProviderError('failed', 'Claude run is no longer active', 'claude');
      const uuid = sendUser(message, parts);
      if (uuid === undefined) throw new ProviderError('failed', 'Claude run is no longer active', 'claude');
      pendingSteers.add(uuid);
      // A steer that lands after the final result still has to be answered before the run ends.
      if (resultSeen) armIdle();
    });
    await Promise.race([ready, finished]);
    await finished;
    proc.endInput();
    await Promise.race([proc.exited, new Promise((resolve) => setTimeout(resolve, EXIT_GRACE_MS))]);
  } catch (error) {
    if (input.signal.aborted) throw cancelled();
    throw error instanceof ProviderError
      ? error
      : new ProviderError(
          'failed',
          `Claude: ${redact(error instanceof Error ? error.message : String(error))}`,
          'claude',
        );
  } finally {
    settle(new ProviderError('failed', 'Claude run ended', 'claude'));
    input.signal.removeEventListener('abort', onAbort);
    await proc.destroy();
    forgetKeys();
  }
}

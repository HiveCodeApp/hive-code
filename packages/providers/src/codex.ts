import { codexContext, codexTurnUsage, codexWindows } from './usage.ts';
import { codexKeyApproval, codexKeyConfig } from './key-tools.ts';
import { profileEnv, startProcess } from './process.ts';
import {
  ProviderError,
  assertIdentifier,
  modeNow,
  clip,
  dict,
  effortLevel,
  list,
  redact,
  str,
  type Dict,
  type ProviderEvent,
  type ProviderErrorKind,
  type RunProviderInput,
} from './types.ts';
import type { Workspace } from './workspace.ts';
import type { AgentActivity } from '../../contracts/src/index.ts';

const REQUEST_TIMEOUT_MS = 60_000;
const INTERRUPT_GRACE_MS = 1500;

const QUOTA_ERRORS = new Set([
  'usageLimitExceeded',
  'rateLimitExceeded',
  'sessionBudgetExceeded',
  'apiKeySpendLimitExceeded',
  'projectSpendLimitExceeded',
  'organizationSpendLimitExceeded',
]);

/** Notifications this adapter never reads. Suppressed at the source to keep the pipe quiet. */
const OPT_OUT = [
  'item/reasoning/textDelta',
  'item/reasoning/summaryTextDelta',
  'item/reasoning/summaryPartAdded',
  'item/commandExecution/outputDelta',
  'item/fileChange/outputDelta',
  'item/fileChange/patchUpdated',
  'item/plan/delta',
  'turn/diff/updated',
  'skills/changed',
  'app/list/updated',
  'remoteControl/status/changed',
];

type RpcId = string | number;

interface Pending {
  resolve: (value: Dict) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

function errorKind(info: unknown): ProviderErrorKind {
  const name = str(info) ?? Object.keys(dict(info) ?? {})[0];
  if (name !== undefined && QUOTA_ERRORS.has(name)) return 'quota';
  if (name === 'unauthorized') return 'auth';
  return 'failed';
}

function turnError(error: unknown, fallback: string): ProviderError {
  const e = dict(error);
  const message = [str(e?.['message']), str(e?.['additionalDetails'])].filter(Boolean).join(' — ');
  const kind = errorKind(e?.['codexErrorInfo']);
  const text = redact(message || fallback);
  return new ProviderError(
    /usage limit|rate limit|quota/i.test(text) && kind === 'failed' ? 'quota' : kind,
    `Codex: ${text}`,
    'codex',
  );
}

function userInput(text: string, parts?: RunProviderInput['parts']) {
  return (
    parts?.map((part) =>
      part.type === 'image'
        ? { type: 'image', url: 'data:' + part.mime + ';base64,' + part.data }
        : { ...part, text_elements: [] },
    ) ?? [{ type: 'text', text }]
  );
}

export async function runCodex(
  input: RunProviderInput,
  workspace: Workspace,
  start = startProcess,
): Promise<void> {
  if (input.model !== undefined) assertIdentifier('model', input.model, 'codex');
  if (input.sessionId !== undefined) assertIdentifier('sessionId', input.sessionId, 'codex');
  if (input.effort !== undefined && !effortLevel(input.effort))
    throw new ProviderError('input', 'Invalid reasoning level', 'codex');

  const keys = input.readOnly ? undefined : input.keys;
  const mode = modeNow(input);
  const auto = mode === 'auto';
  // Full access: no sandbox and no approvals, for this whole turn.
  const full = mode === 'full';
  // Auto-accept edits writes in the workspace sandbox like Auto. Anything beyond it asks the owner.
  const writes = auto || mode === 'edits';
  // Codex accepts reviewer changes under "untrusted" but still routes every
  // prompt to the user. Use a switchable policy for interactive turns, keeping
  // writes gated when starting in Ask. A live switch never widens the sandbox.
  const switchable = !input.readOnly && !!input.onPermissionChange;
  const approvalPolicy = full ? 'never' : writes || switchable ? 'on-request' : 'untrusted';
  const readOnlySandbox = !full && (input.readOnly || (switchable && !writes));
  let approvalsReviewer = auto ? 'auto_review' : 'user';
  const pending = new Map<RpcId, Pending>();
  const items = new Map<string, Dict>();
  const models = new Map<string, string>();
  const agents = new Map<string, AgentActivity>();
  const childText = new Map<string, string>();
  const lastReply = new Map<string, string>();
  const lastPrompt = new Map<string, string>();
  const streamed = new Set<string>();
  const resolvedRequests = new Set<RpcId>();
  const decisions = new Map<RpcId, AbortController>();
  let nextId = 1;
  let threadId: string | undefined;
  let turnId: string | undefined;
  let emittedText = false;
  let lastError: unknown;
  let settled = false;
  let settle: (error?: Error) => void = () => undefined;

  const finished = new Promise<void>((resolve, reject) => {
    settle = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
  });
  // The caller awaits `finished` later; never leave an early rejection unobserved.
  finished.catch(() => undefined);

  const turnUsage = codexTurnUsage();
  const publish = (event?: ProviderEvent): void => {
    if (settled || !event) return;
    try {
      input.emit(event);
    } catch {
      // a consumer fault must not corrupt protocol handling
    }
  };

  const emit = (type: 'text' | 'status', text: string): void => {
    const model = type === 'text' && threadId && models.get(threadId);
    if (text) publish(model ? { type, text, model } : { type, text });
  };

  // Codex can report the same transition via the child turn, a collaboration
  // result and a subAgentActivity item. Keep one transition per child.
  const agentEvent = (id: string, action: string, status?: string, name?: string, prompt?: string) => {
    if (!id || id === threadId) return;
    const previous = agents.get(id);
    let state: AgentActivity['state'];
    if (status === 'completed') state = 'finished';
    else if (status === 'failed' || status === 'errored') state = 'failed';
    else if (status === 'interrupted' || status === 'shutdown') state = 'stopped';
    else if (status === 'started' || status === 'running' || status === 'pendingInit') state = 'running';
    if (previous?.state === state || (state === 'stopped' && previous?.state === 'finished'))
      state = undefined;
    const label = name || previous?.name;
    if (prompt && lastPrompt.get(id) === prompt) {
      prompt = undefined;
      action = '';
    }
    if (!state && !action && label === previous?.name) return;
    if (prompt) lastPrompt.set(id, prompt);
    agents.set(id, { id, state: state ?? previous?.state, name: label });
    publish({
      type: 'status',
      text: prompt
        ? clip(redact(prompt), 32000)
        : action || (state === 'running' ? 'Started' : state ? 'Agent ' + state : 'Agent identified'),
      model: models.get(id),
      agent: { id, name: label, state, role: prompt ? 'user' : undefined },
    });
  };

  const childReply = (id: string, text: string, item?: string) => {
    if (!text || id === threadId) return;
    const reply = clip(redact(text), 64000);
    if (!item && lastReply.get(id) === reply) return;
    lastReply.set(id, reply);
    publish({ type: 'status', text: reply, model: models.get(id), agent: { id, role: 'assistant', item } });
  };

  const proc = start('codex', ['app-server', '--disable', 'multi_agent', '--disable', 'multi_agent_v2'], {
    cwd: workspace.root,
    // API-key billing is a distinct opt-in path. This adapter only uses the CLI's own sign-in.
    env: profileEnv('codex', input.profileEnv, input.projectPython),
    onLine: (line) => onLine(line),
  });

  const request = (method: string, params: Dict): Promise<Dict> =>
    new Promise<Dict>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new ProviderError('protocol', `Codex did not answer ${method}`, 'codex'));
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      if (!proc.send({ id, method, params })) {
        clearTimeout(timer);
        pending.delete(id);
        reject(new ProviderError('protocol', `Codex connection closed before ${method}`, 'codex'));
      }
    });

  const respond = (id: RpcId, result: Dict): void => {
    if (settled || resolvedRequests.has(id)) return;
    resolvedRequests.add(id);
    proc.send({ id, result });
  };
  const refuse = (id: RpcId, message: string): void => {
    if (!settled) proc.send({ id, error: { code: -32601, message } });
  };

  const ask = async (
    id: RpcId,
    description: string,
    eligibleForAuto?: () => boolean,
    commandEligible?: () => boolean,
  ): Promise<boolean> => {
    if (input.readOnly || settled || input.signal.aborted || resolvedRequests.has(id)) return false;
    const decision = new AbortController();
    decisions.set(id, decision);
    try {
      return (await input.approve(description, decision.signal, eligibleForAuto, commandEligible)) === true;
    } catch {
      return false;
    } finally {
      decisions.delete(id);
    }
  };

  const describeCommand = (params: Dict) => {
    const item = items.get(str(params['itemId']) ?? '');
    const rawCommand = params['command'] ?? item?.['command'];
    const command = Array.isArray(rawCommand) ? rawCommand.map(String).join(' ') : str(rawCommand);
    const cwd = str(params['cwd']) ?? str(item?.['cwd']);
    const network = dict(params['networkApprovalContext']);
    const lines = [
      `Codex wants to run a command${str(params['kind']) === 'writeStdin' ? ' (terminal input)' : ''}:`,
    ];
    lines.push(command || '(command text not provided)');
    if (cwd) lines.push(`cwd: ${cwd}`);
    if (network) lines.push(`network: ${clip(JSON.stringify(network), 300)}`);
    const reason = str(params['reason']);
    if (reason) lines.push(`reason: ${clip(reason, 500)}`);
    return { text: lines.join('\n'), cwd, command };
  };

  const handleCommand = async (id: RpcId, params: Dict) => {
    const { text, cwd, command } = describeCommand(params);
    if (cwd && !workspace.contains(cwd)) {
      emit('status', `Declined a command outside the workspace (cwd ${cwd})`);
      return false;
    }
    // A shell decision cannot authorize terminal input, a network rule or
    // additional sandbox permissions. Use provider fields, never display text.
    const eligible = () =>
      !!command?.trim() &&
      !!threadId &&
      (params.threadId ?? params.conversationId) === threadId &&
      (params.turnId == null || params.turnId === turnId) &&
      (params.kind == null || params.kind === 'command') &&
      params.networkApprovalContext == null &&
      params.additionalPermissions == null &&
      !input.readOnly &&
      !settled &&
      !input.signal.aborted &&
      !resolvedRequests.has(id) &&
      (!cwd || workspace.contains(cwd));
    const fullCommand = () => modeNow(input) === 'full' && eligible();
    return fullCommand() || ask(id, text, fullCommand, eligible);
  };

  const fileChangeTargets = (params: Dict, legacy: boolean): string[] => {
    if (legacy) return Object.keys(dict(params['fileChanges']) ?? {});
    const item = items.get(str(params['itemId']) ?? '');
    return list(item?.['changes'])
      .map((change) => str(dict(change)?.['path']))
      .filter((path): path is string => path !== undefined);
  };

  const handleFileChange = async (id: RpcId, params: Dict, legacy: boolean): Promise<boolean> => {
    const grantRoot = str(params['grantRoot']);
    const targets = fileChangeTargets(params, legacy);
    const outside = [...targets, ...(grantRoot ? [grantRoot] : [])].filter(
      (path) => !workspace.contains(path),
    );
    if (outside.length > 0) {
      emit('status', `Declined file change outside the workspace: ${clip(outside.join(', '), 500)}`);
      return false;
    }
    if (grantRoot) {
      // A session-wide write grant is broader than one reviewed change.
      emit('status', 'Declined a request for a standing write grant');
      return false;
    }
    if (!targets.length) return false;
    const eligibleForAuto = () =>
      !settled &&
      !input.signal.aborted &&
      !input.readOnly &&
      !resolvedRequests.has(id) &&
      targets.every((path) => workspace.contains(path));
    if (modeNow(input) !== 'ask' && eligibleForAuto()) return true;
    const reason = str(params['reason']);
    return ask(
      id,
      [
        'Codex wants to change files:',
        targets.length > 0 ? clip(targets.join('\n')) : '(paths not provided)',
        ...(reason ? [`reason: ${clip(reason, 500)}`] : []),
      ].join('\n'),
      eligibleForAuto,
    );
  };

  const onServerRequest = async (id: RpcId, method: string, params: Dict): Promise<void> => {
    if (decisions.has(id) || resolvedRequests.has(id)) return;
    // Requests from nested agents must never be approved as the user's active turn.
    const source = str(params.threadId) ?? str(params.conversationId);
    if (source && source !== threadId) {
      if (
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      ) {
        publish({ type: 'status', text: '[sub-agent] Approval declined.', agent: { id: source } });
        respond(id, { decision: 'decline' });
        return;
      }
      if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
        publish({ type: 'status', text: '[sub-agent] Approval declined.', agent: { id: source } });
        respond(id, { decision: { denied: { rejection: 'Subagent approval unavailable' } } });
        return;
      }
    }
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        respond(id, { decision: (await handleCommand(id, params)) ? 'accept' : 'decline' });
        return;
      }
      case 'item/fileChange/requestApproval':
        respond(id, { decision: (await handleFileChange(id, params, false)) ? 'accept' : 'decline' });
        return;
      case 'execCommandApproval': {
        const ok = await handleCommand(id, params);
        respond(id, { decision: ok ? 'approved' : { denied: { rejection: 'Declined by the operator' } } });
        return;
      }
      case 'applyPatchApproval': {
        const ok = await handleFileChange(id, params, true);
        respond(id, { decision: ok ? 'approved' : { denied: { rejection: 'Declined by the operator' } } });
        return;
      }
      case 'item/permissions/requestApproval':
        // Extra filesystem or network permissions would widen the sandbox. Grant nothing.
        emit('status', 'Declined a request for additional sandbox permissions');
        respond(id, { permissions: {}, scope: 'turn' });
        return;
      case 'mcpServer/elicitation/request':
        // Hive asks the owner for the key itself. No other server may ask through here.
        respond(
          id,
          keys && source === threadId && codexKeyApproval(params)
            ? { action: 'accept', content: {}, _meta: null }
            : { action: 'decline' },
        );
        return;
      case 'item/tool/requestUserInput':
        emit('status', 'Codex asked an interactive question, which this adapter cannot answer');
        respond(id, { answers: {} });
        return;
      default:
        // Token refresh, attestation and dynamic tools are not offered by this client.
        refuse(id, `${method} is not supported by this client`);
    }
  };

  const describeItem = (item: Dict): string | undefined => {
    switch (str(item['type'])) {
      case 'commandExecution':
        return `Command: ${clip(str(item['command']) ?? '', 300)}`;
      case 'fileChange':
        return `File change: ${clip(
          list(item['changes'])
            .map((change) => str(dict(change)?.['path']) ?? '?')
            .join(', '),
          300,
        )}`;
      case 'mcpToolCall':
        return `MCP tool: ${str(item['server']) ?? '?'}/${str(item['tool']) ?? '?'}`;
      case 'webSearch':
        return `Web search: ${clip(str(item['query']) ?? '', 200)}`;
      default:
        return undefined;
    }
  };

  const refreshed = new Set<string>();
  const limits = (response: Dict, initial = false) => {
    const windows = codexWindows(response).filter((w) => !initial || !refreshed.has(w.label));
    for (const window of windows) refreshed.add(window.label);
    if (windows.length) publish({ type: 'usage', windows });
  };

  const onNotification = (method: string, params: Dict): void => {
    const source = str(params.threadId);
    const ours = threadId !== undefined && source === threadId;
    const child = source && !ours ? { id: source } : undefined;
    switch (method) {
      case 'account/rateLimits/updated':
        limits(params);
        return;
      case 'thread/started': {
        const thread = dict(params.thread);
        const id = str(thread?.id);
        const model = str(thread?.model);
        if (id && model) models.set(id, model);
        if (id && thread?.parentThreadId && threadId && id !== threadId)
          agentEvent(id, '', 'started', str(thread.agentNickname) || str(thread.agentRole));
        return;
      }
      case 'turn/started':
        // Notifications can be in the same stdout chunk as the turn/start reply.
        if (ours) turnId ??= str(dict(params.turn)?.id);
        else if (child && threadId) agentEvent(child.id, '', 'started');
        return;
      case 'thread/tokenUsage/updated':
        if (!turnId && input.sessionId && params.threadId === input.sessionId) {
          turnUsage(params.tokenUsage, true);
        } else if (ours && turnId && params.turnId === turnId) {
          publish(codexContext(params.tokenUsage));
          const reading = turnUsage(params.tokenUsage);
          const model = threadId && models.get(threadId);
          if (reading && model) reading.model = model;
          publish(reading);
        }
        return;
      case 'item/started':
      case 'item/completed': {
        const item = dict(params['item']);
        const id = str(item?.['id']);
        if (!item || !id) return;
        const started = items.get(id);
        if (method === 'item/started') items.set(id, item);
        else items.delete(id);
        const type = str(item['type']);
        if (type === 'contextCompaction') {
          if (ours && turnId && params.turnId === turnId) {
            const done = method === 'item/completed';
            publish({
              type: 'status',
              compaction: done ? 'completed' : 'started',
              text: done ? 'Context compacted' : 'Compacting context…',
            });
          }
          return;
        }
        if (type === 'userMessage' && child && !started) {
          const prompt = list(item.content)
            .map(dict)
            .filter((part) => part?.type === 'text')
            .map((part) => str(part?.text))
            .join('\n');
          if (prompt) agentEvent(child.id, 'Assigned', undefined, undefined, prompt);
          return;
        }
        if (type === 'subAgentActivity') {
          const target = str(item.agentThreadId);
          if (target && !started) {
            const model = str(item.model);
            if (model) models.set(target, model);
            const name = str(item.agentPath)?.split('/').filter(Boolean).at(-1);
            agentEvent(
              target,
              item.kind === 'interacted' ? 'Lead interacted with agent' : '',
              str(item.kind),
              name,
            );
          }
          return;
        }
        if (type === 'collabAgentToolCall') {
          // Spawn targets are often absent until item/completed. Never create
          // a second, anonymous row while waiting for the actual thread ID.
          const states = dict(item.agentsStates) ?? {};
          const targets = new Set([...list(item.receiverThreadIds), ...Object.keys(states)]);
          const tool = str(item.tool);
          for (const target of targets) {
            if (typeof target !== 'string') continue;
            const model = str(item.model) || str(started?.model);
            if (tool === 'spawnAgent' && model && !models.has(target)) models.set(target, model);
            const result = dict(states[target]);
            const status = str(result?.status);
            const initial = !started || !list(started.receiverThreadIds).includes(target);
            const prompt = str(item.prompt) || str(started?.prompt);
            const sending =
              tool === 'spawnAgent' ||
              tool === 'sendInput' ||
              tool === 'sendMessage' ||
              tool === 'followupTask';
            // Some versions deliver only the final response through wait.
            const report = str(result?.message);
            const assigned = sending && initial && prompt;
            if (assigned)
              agentEvent(
                target,
                'Assigned',
                tool === 'spawnAgent' ? 'started' : undefined,
                undefined,
                assigned,
              );
            if (report && status === 'completed') childReply(target, report);
            agentEvent(
              target,
              !assigned && initial && sending ? 'Assigned' : '',
              status ?? (tool === 'spawnAgent' && initial && !assigned ? 'started' : undefined),
            );
          }
          return;
        }
        if (type === 'agentMessage') {
          if (child && method === 'item/completed') {
            const key = child.id + '/' + id;
            const text = str(item.text) || childText.get(key);
            if (text) childReply(child.id, text, id);
            childText.delete(key);
          }
          if (!ours) return;
          if (turnId && params.turnId === turnId) {
            input.onFinalText?.(
              method === 'item/completed' && item.phase !== 'commentary' ? (str(item.text) ?? '') : '',
            );
          }
          if (method === 'item/started') {
            if (emittedText) publish({ type: 'text', text: '\n\n', newBlock: true });
          } else if (!streamed.has(id)) {
            const text = str(item['text']);
            if (text) {
              emit('text', text);
              emittedText = true;
            }
          }
          return;
        }
        // Some commands arrive only as completed items. Keep the command alongside its exit.
        if (method === 'item/started' || (type === 'commandExecution' && !started && str(item.command))) {
          const text = describeItem(item);
          if (text)
            publish({
              type: 'status',
              text: ours ? text : `[sub-agent] ${text}`,
              agent: child,
              model: models.get(str(params.threadId) ?? ''),
              commandId: type === 'commandExecution' ? id : undefined,
            });
        }
        if (method === 'item/completed') {
          if (type === 'commandExecution' && typeof item['exitCode'] === 'number') {
            publish({
              type: 'status',
              text: `Command exited with ${item['exitCode']}`,
              commandId: id,
              agent: child,
            });
          }
        }
        return;
      }
      case 'item/agentMessage/delta': {
        const delta = str(params['delta']);
        const id = str(params['itemId']);
        if (child && delta && id) {
          const key = child.id + '/' + id;
          const text = ((childText.get(key) ?? '') + delta).slice(0, 64000);
          childText.set(key, text);
          childReply(child.id, text, id);
          return;
        }
        if (!ours || !delta) return;
        if (id) streamed.add(id);
        emit('text', delta);
        emittedText = true;
        return;
      }
      case 'turn/completed': {
        const turn = dict(params['turn']);
        if (child && threadId) agentEvent(child.id, '', str(turn?.status));
        if (!ours || (turnId !== undefined && str(turn?.['id']) !== turnId)) return;
        const status = str(turn?.['status']);
        if (status === 'completed') settle();
        else if (status === 'interrupted') {
          settle(
            input.signal.aborted
              ? new ProviderError('cancelled', 'Cancelled', 'codex')
              : new ProviderError('failed', 'Codex: the turn was interrupted', 'codex'),
          );
        } else
          settle(turnError(turn?.['error'] ?? lastError, `turn ended with status ${status ?? 'unknown'}`));
        return;
      }
      case 'error': {
        if (!ours) return;
        const error = dict(params['error']);
        if (params['willRetry'] === true) {
          emit('status', `Retrying after error: ${clip(redact(str(error?.['message']) ?? ''), 300)}`);
        } else lastError = error;
        return;
      }
      case 'serverRequest/resolved': {
        const id = params['requestId'];
        if (typeof id === 'string' || typeof id === 'number') {
          resolvedRequests.add(id);
          decisions.get(id)?.abort();
        }
        return;
      }
      case 'model/rerouted': {
        const id = str(params.threadId);
        const model = str(params.toModel);
        if (id && model) models.set(id, model);
        if (ours) emit('status', 'Codex rerouted this turn to a different model');
        return;
      }
      case 'warning':
      case 'guardianWarning':
      case 'configWarning': {
        const text = str(params['summary']) ?? str(params['message']);
        if (text)
          publish({ type: 'status', text: `Codex warning: ${clip(redact(text), 400)}`, agent: child });
        return;
      }
      default:
    }
  };

  function onLine(line: string): void {
    let message: Dict | undefined;
    try {
      message = dict(JSON.parse(line));
    } catch {
      return;
    }
    if (!message) return;
    const id = message['id'];
    const method = str(message['method']);
    const hasId = typeof id === 'string' || typeof id === 'number';
    if (method !== undefined && hasId) {
      void onServerRequest(id, method, dict(message['params']) ?? {}).catch(() => {
        refuse(id, 'client failed to handle the request');
      });
    } else if (method !== undefined) {
      onNotification(method, dict(message['params']) ?? {});
    } else if (hasId) {
      const waiter = pending.get(id);
      if (!waiter) return;
      pending.delete(id);
      clearTimeout(waiter.timer);
      const error = dict(message['error']);
      if (error) {
        const text = redact(str(error['message']) ?? 'request failed');
        waiter.reject(
          new ProviderError(
            /unauthori[sz]ed|not logged in|sign in/i.test(text) ? 'auth' : 'protocol',
            `Codex: ${clip(text, 600)}`,
            'codex',
          ),
        );
      } else waiter.resolve(dict(message['result']) ?? {});
    }
  }

  const onAbort = (): void => {
    if (threadId !== undefined && turnId !== undefined) {
      void request('turn/interrupt', { threadId, turnId }).catch(() => undefined);
      setTimeout(
        () => settle(new ProviderError('cancelled', 'Cancelled', 'codex')),
        INTERRUPT_GRACE_MS,
      ).unref();
    } else settle(new ProviderError('cancelled', 'Cancelled', 'codex'));
  };
  input.signal.addEventListener('abort', onAbort, { once: true });

  void proc.exited.then((exit) => {
    if (exit.spawnError) {
      const missing = (exit.spawnError as NodeJS.ErrnoException).code === 'ENOENT';
      settle(
        new ProviderError(
          'failed',
          missing ? 'Codex CLI is not installed or not on PATH' : 'Codex CLI could not be started',
          'codex',
        ),
      );
      return;
    }
    const tail = proc.stderrTail();
    settle(
      new ProviderError(
        'failed',
        `Codex app-server exited unexpectedly (code ${exit.code ?? 'none'}, signal ${exit.signal ?? 'none'})${tail ? `: ${clip(tail, 800)}` : ''}`,
        'codex',
      ),
    );
  });

  const setup = async (): Promise<void> => {
    await request('initialize', {
      clientInfo: { name: 'hive', title: 'Hive', version: '0.0.0' },
      capabilities: { experimentalApi: switchable, optOutNotificationMethods: OPT_OUT },
    });
    proc.send({ method: 'initialized' });

    // A fresh isolated Windows profile otherwise silently opens workspace-write
    // as read-only. Leave configured, provisioned and managed sandboxes alone.
    let config: Dict | undefined;
    if (!full && (writes || switchable) && process.platform === 'win32' && input.profileEnv?.CODEX_HOME) {
      const readiness = await request('windowsSandbox/readiness', {}).catch(() => undefined);
      if (readiness?.status === 'notConfigured') {
        const settings = await request('config/read', { cwd: workspace.root }).catch(() => undefined);
        const effective = dict(settings?.config);
        const requirements = await request('configRequirements/read', {}).catch(() => undefined);
        if (effective && !dict(effective.windows)?.sandbox && requirements?.requirements === null)
          config = { 'windows.sandbox': 'unelevated' };
      }
    }
    if (keys) config = { ...config, ...codexKeyConfig(keys) };
    const policy: Dict = {
      cwd: workspace.root,
      approvalPolicy,
      approvalsReviewer,
      // The level goes in as a setting of the thread, so the answer below reports it.
      config: input.effort !== undefined ? { ...config, model_reasoning_effort: input.effort } : config,
      sandbox: full ? 'danger-full-access' : readOnlySandbox ? 'read-only' : 'workspace-write',
      ...(input.model !== undefined ? { model: input.model } : {}),
    };
    const opened =
      input.sessionId !== undefined
        ? await request('thread/resume', { ...policy, threadId: input.sessionId, excludeTurns: true })
        : await request('thread/start', policy);

    // Managed requirements or config can override what was asked for. Fail closed on the effective values.
    const sandbox = dict(opened['sandbox']);
    const sandboxType = str(sandbox?.['type']);
    const roots = list(sandbox?.['writableRoots']).map(String);
    const safeSandbox =
      full ||
      sandboxType === 'readOnly' ||
      (!readOnlySandbox &&
        sandboxType === 'workspaceWrite' &&
        sandbox?.['networkAccess'] !== true &&
        roots.every((root) => workspace.contains(root)));
    if (auto && opened.approvalsReviewer === 'user') {
      approvalsReviewer = 'user';
      emit('status', 'Codex automatic review is unavailable. Escalations need your approval.');
    }
    if (
      opened.approvalPolicy !== approvalPolicy ||
      opened.approvalsReviewer !== approvalsReviewer ||
      !safeSandbox
    ) {
      throw new ProviderError(
        'policy',
        'Codex did not accept the required approval and sandbox policy',
        'codex',
      );
    }
    if (auto && sandboxType === 'readOnly')
      emit('status', 'Codex opened a read-only sandbox. Workspace writes may need approval.');
    const openedCwd = str(opened['cwd']);
    if (openedCwd !== undefined && !workspace.contains(openedCwd)) {
      throw new ProviderError('policy', 'Codex opened the session outside the approved workspace', 'codex');
    }

    const id = str(dict(opened['thread'])?.['id']);
    if (!id) throw new ProviderError('protocol', 'Codex returned no thread id', 'codex');
    threadId = id;
    const model = str(opened.model) || str(dict(opened.thread)?.model) || models.get(id) || input.model;
    if (model) models.set(id, model);
    // Null means the thread has no level of its own and runs at the model's default.
    const effort = effortLevel(opened.reasoningEffort);
    publish(effort ? { type: 'session', text: id, effort } : { type: 'session', text: id });

    // Optional metadata must neither block nor fail a turn. A slower initial
    // read cannot overwrite rolling notifications that have already arrived.
    void request('account/rateLimits/read', { threadId: id, excludeResetCreditDetails: true })
      .then((response) => limits(response, true))
      .catch(() => {});
    input.confirmHardware?.();
    const started = await request('turn/start', {
      threadId: id,
      input: userInput(input.prompt, input.parts),
      cwd: workspace.root,
      approvalPolicy,
      approvalsReviewer,
      sandboxPolicy: full
        ? { type: 'dangerFullAccess' }
        : readOnlySandbox
          ? { type: 'readOnly', networkAccess: false }
          : {
              type: 'workspaceWrite',
              writableRoots: [],
              networkAccess: false,
              excludeSlashTmp: true,
              excludeTmpdirEnvVar: true,
            },
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.effort !== undefined ? { effort: input.effort } : {}),
    });
    turnId = str(dict(started['turn'])?.['id']);
    if (!turnId) throw new ProviderError('protocol', 'Codex returned no turn id', 'codex');
    if (input.signal.aborted) onAbort();
  };

  try {
    if (input.signal.aborted) throw new ProviderError('cancelled', 'Cancelled', 'codex');
    const ready = setup();
    ready.catch(() => undefined);
    // The running turn has its own reviewer. Updating the thread alone only
    // changes later turns. Hive rechecks pending commands after confirmation.
    if (switchable)
      input.onPermissionChange?.(async (next) => {
        await ready;
        if (settled || input.signal.aborted || !threadId || !turnId) throw Error('Turn ended');
        // A turn without a sandbox can't get one back. The new mode starts with the next turn.
        if (full && next !== 'full') throw Error('Full access lasts for this turn');
        const result = await request('turn/settings/update', {
          threadId,
          turnId,
          approvalsReviewer: next === 'auto' || next === 'full' ? 'auto_review' : 'user',
        });
        if (result.status !== 'applied') throw Error('Reviewer change unavailable');
      });
    input.onSteer(async (message, parts) => {
      await ready;
      if (settled || threadId === undefined || turnId === undefined) {
        throw new ProviderError('failed', 'Codex turn is no longer active', 'codex');
      }
      await request('turn/steer', {
        threadId,
        expectedTurnId: turnId,
        input: userInput(message, parts),
      });
    });
    await Promise.race([ready, finished]);
    await finished;
  } catch (error) {
    if (input.signal.aborted) throw new ProviderError('cancelled', 'Cancelled', 'codex');
    throw error instanceof ProviderError
      ? error
      : new ProviderError(
          'failed',
          `Codex: ${redact(error instanceof Error ? error.message : String(error))}`,
          'codex',
        );
  } finally {
    settle(new ProviderError('failed', 'Codex run ended', 'codex'));
    input.signal.removeEventListener('abort', onAbort);
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new ProviderError('protocol', 'Codex connection closed', 'codex'));
    }
    pending.clear();
    await proc.destroy();
  }
}

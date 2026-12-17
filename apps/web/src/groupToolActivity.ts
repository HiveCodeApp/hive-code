import type { AgentActivity, Message } from '../../../packages/contracts/src/index.ts';

// Both providers persist tool activity as system text, including in older threads.
function toolKind(text: string) {
  if (text === 'Approval declined.') return 'declined';
  if (/^(Command: |Tool: (Bash|PowerShell)( |$))/.test(text)) return 'command';
  if (/^(File change: |Tool: (Edit|Write|NotebookEdit|MultiEdit)( |$))/.test(text)) return 'edit';
  if (/^(Web search: |Tool: WebSearch( |$))/.test(text)) return 'web';
  if (/^(Native sub-agent call: |Tool: (Agent|Task)( |$))/.test(text)) return 'agent';
  if (/^Tool: Read( |$)/.test(text)) return 'read';
  if (/^Tool: (Grep|Glob|LS)( |$)/.test(text)) return 'search';
  if (/^(MCP tool: |Tool: mcp__)/.test(text)) return 'mcp';
  if (/^Tool: \S/.test(text)) return 'tool';
}

// Workspace setup is a phase of the turn, including in saved conversations.
export function workspacePreparation(message: Message) {
  return !message.agent && message.role === 'system' && message.text === 'Preparing isolated workspace.';
}

export function turnActivity(last?: Message) {
  if (last?.role === 'assistant' || last?.agent?.role) return 'Working';
  if (last?.role === 'system') {
    const text = last.text.replace(/^\[sub-agent\] /, '');
    const kind = toolKind(text);
    if (kind === 'command') return 'Command';
    if (/^(MCP tool: hive\/|Tool: mcp__hive__)/i.test(text)) return 'Hive';
    if (kind || last.agent || text.startsWith('Command exited with ')) return 'Working';
  }
  return 'Thinking';
}

export type ToolGroup = {
  id: string;
  kind: NonNullable<ReturnType<typeof toolKind>>;
  provider: 'claude' | 'codex';
  model?: string;
  worker?: {
    name: string;
    state: NonNullable<AgentActivity['state']> | 'ended' | 'history';
    start: number;
    end?: number;
  };
  calls: number;
  commands: number;
  exits: number;
  failed: number;
  denied: number;
  events: { message: Message; receipt: boolean }[];
};

export function groupToolActivity(messages: Message[], activeTurn?: string) {
  const rows: (Message | ToolGroup)[] = [];
  const pending = new Map<string, ToolGroup>();
  const workers = new Map<string, ToolGroup>();
  // Only a new spawn separates lead commands. Later child events update in place.
  let lead: ToolGroup | undefined;
  let recent: ToolGroup | undefined;
  let user = '';
  let sequence = 0;
  function create(message: Message, kind: ToolGroup['kind'], provider: ToolGroup['provider']) {
    const group: ToolGroup = {
      id: message.id,
      kind,
      provider,
      calls: 0,
      commands: 0,
      exits: 0,
      failed: 0,
      denied: 0,
      events: [],
    };
    rows.push(group);
    return group;
  }
  for (const message of messages) {
    if (message.role === 'user') user = message.id;
    if (message.role !== 'system') {
      recent = lead = undefined;
      rows.push(message);
      continue;
    }
    if (workspacePreparation(message)) continue;
    const { text, agent } = message;
    const body = agent?.role ? '' : text.replace(/^\[sub-agent\] /, '');
    const kind = toolKind(body);
    const exit = /^Command exited with (-?\d+)$/.exec(body);
    const approved = /^Codex warning: Automatic approval review approved\b/.test(body);
    const decision = body === 'Approved once.' || body === 'Denied.';
    const provider = message.provider === 'claude' || body.startsWith('Tool: ') ? 'claude' : 'codex';
    const owner = message.commandId && exit ? pending.get(message.commandId) : undefined;
    let group: ToolGroup;
    if (owner) {
      group = owner;
      pending.delete(message.commandId!);
    } else if (agent || kind === 'agent' || (text !== body && kind)) {
      // Historic messages only identify the provider. Keep those together per
      // user request without inventing an identity or a completion time.
      const key = agent ? agent.turn + '/' + agent.id : 'legacy/' + user + '/' + provider;
      let worker = workers.get(key);
      if (!worker) {
        if (agent && (agent.state === 'running' || agent.role === 'user')) lead = undefined;
        worker = create(message, 'agent', provider);
        worker.worker = {
          name: agent ? 'Subagent ' + ++sequence : 'Subagent activity',
          start: message.at,
          state: !agent ? 'history' : agent.turn === activeTurn ? 'running' : 'ended',
        };
        workers.set(key, worker);
      }
      group = worker;
      const info = group.worker!;
      if (agent?.name) info.name = agent.name;
      if (agent?.state === 'running') {
        info.state = agent.turn === activeTurn ? 'running' : 'ended';
        info.end = undefined;
      } else if (agent?.state && info.end === undefined) {
        info.state = agent.state;
        info.end = message.at;
      }
      if (message.model && kind !== 'agent') group.model = message.model;
    } else if (decision && lead) {
      group = lead;
    } else if (exit && !message.commandId && recent && recent.exits < recent.commands) {
      group = recent;
    } else if (approved || body === 'Command exited with 0') {
      group = recent?.provider === 'codex' ? recent : (lead ??= create(message, 'command', 'codex'));
    } else if (kind) {
      if (!lead || lead.provider !== provider || (lead.calls && lead.model !== message.model)) {
        lead = create(message, kind, provider);
      }
      group = lead;
      if (!group.calls) {
        group.kind = kind;
        group.model = message.model;
      } else if (group.kind !== kind) group.kind = 'tool';
    } else {
      recent = lead = undefined;
      rows.push(message);
      continue;
    }
    if (exit) {
      if (group.exits < group.commands) group.exits++;
      if (Number(exit[1]) !== 0) group.failed++;
    } else if (body === 'Denied.' || kind === 'declined') group.denied++;
    else if (kind && kind !== 'agent') {
      group.calls++;
      if (kind === 'command') {
        group.commands++;
        if (message.commandId) pending.set(message.commandId, group);
      }
    }
    group.events.push({ message, receipt: !!exit || approved || decision || kind === 'declined' });
    if (!owner) recent = group;
  }
  return rows;
}

// Only join adjacent spawns. A lead message or tool call between them is a
// separate point in the conversation, even when the turn ID hasn't changed.
export function groupAgentSpawns(rows: (Message | ToolGroup)[]) {
  const timeline: (Message | ToolGroup | ToolGroup[])[] = [];
  for (const row of rows) {
    if (!('events' in row) || !row.worker || row.worker.state === 'history') {
      timeline.push(row);
      continue;
    }
    const turn = row.events[0].message.agent?.turn;
    const last = timeline.at(-1);
    if (Array.isArray(last) && last[0].events[0].message.agent?.turn === turn) last.push(row);
    else timeline.push([row]);
  }
  return timeline;
}

// Replay the exchange using the same message and tool rendering as the lead.
// Strip ownership on the projected copy so calls do not create nested rows.
export function agentConversation(group: ToolGroup) {
  const messages: Message[] = [];
  for (const { message } of group.events) {
    const { agent, ...rest } = message;
    if (agent?.role) {
      messages.push({ ...rest, role: agent.role });
      continue;
    }
    const text = rest.text.replace(/^\[sub-agent\] /, '');
    if (
      toolKind(text) === 'agent' ||
      /^(Started|Agent identified|Agent finished|Agent stopped|Agent failed)$/.test(text)
    )
      continue;
    messages.push({ ...rest, text });
  }
  return groupToolActivity(messages);
}
